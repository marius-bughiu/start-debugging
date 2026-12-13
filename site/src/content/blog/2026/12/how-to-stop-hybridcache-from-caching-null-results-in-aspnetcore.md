---
title: "How to stop HybridCache from caching null results in ASP.NET Core"
description: "HybridCache.GetOrCreateAsync stores a null from the factory like any other value. On .NET 11 the factory can receive a HybridCacheEntryContext and turn off both cache writes for that one result. Measured factory and L2 write counts for that fix, short negative caching, the throw-and-catch and RemoveAsync workarounds, and which package versions give you the atomic version."
pubDate: 2026-12-13
template: how-to
tags:
  - "dotnet"
  - "dotnet-11"
  - "aspnetcore"
  - "hybridcache"
  - "caching"
---

**Short answer:** on .NET 11, use the new `GetOrCreateAsync` overload whose factory takes a `HybridCacheEntryContext`, and when the factory gets `null`, set `context.Flags = HybridCacheEntryFlags.DisableLocalCacheWrite | HybridCacheEntryFlags.DisableDistributedCacheWrite` before returning. The caller still gets `null`, nothing is written to the in-memory (L1) or distributed (L2) cache, and the next call runs the factory again. Non-null results are cached as usual. The overload lives in `Microsoft.Extensions.Caching.Abstractions` 11.0.0, and `Microsoft.Extensions.Caching.Hybrid` 11.0.0 or later implements it atomically, on both `net11.0` and `net10.0`. On older packages, throw a private exception from the factory and catch it at the call site: HybridCache does not cache exceptions. Everything below was run on .NET 11.0.0 (SDK 11.0.100) and .NET 10.0.10 with `Microsoft.Extensions.Caching.Hybrid` 11.1.0, and cross-checked against 11.0.0 and 10.11.1.

The question comes from the Stack Overflow thread [How can I prevent a HybridCache from caching null values?](https://stackoverflow.com/questions/79758783), which has no answer. At the time it was asked (September 2025) there was no supported way: `HybridCacheEntryOptions` had to be chosen before the factory ran, so you could not decide "do not store this" based on the result. That gap was closed by the API proposal [dotnet/runtime#121530](https://github.com/dotnet/runtime/issues/121530), shipped in .NET 11.

## Why HybridCache keeps the null

`HybridCache` treats whatever the factory returns as the value. `null` is a perfectly valid `T` when `T` is `Foo?`, and HybridCache has no opinion about it. It serializes the null, writes it to L1, writes it to L2 if you registered an `IDistributedCache`, and serves it until the entry expires (five minutes by default, `DefaultExpirationMinutes = 5` in `DefaultHybridCache`). For a lookup like "find the order by id", that is often exactly what you do not want: the row may appear a second later, and every node in the farm keeps answering "not found" until expiry.

Here is the minimal setup used for every measurement in this post: a fake repository that counts lookups and can "publish" a row later, and an `IDistributedCache` decorator that counts L2 writes so the effect on Redis (or whatever L2 you use) is visible.

```csharp
// .NET 11.0.0, Microsoft.Extensions.Caching.Hybrid 11.1.0
using System.Collections.Concurrent;
using Microsoft.Extensions.Caching.Distributed;
using Microsoft.Extensions.Caching.Hybrid;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;

static (HybridCache Cache, CountingDistributedCache L2) Build()
{
    var l2 = new CountingDistributedCache(
        new MemoryDistributedCache(Options.Create(new MemoryDistributedCacheOptions())));
    var services = new ServiceCollection();
    services.AddSingleton<IDistributedCache>(l2);
    services.AddHybridCache();
    return (services.BuildServiceProvider().GetRequiredService<HybridCache>(), l2);
}

public sealed record Foo(int Id, string Name);

public sealed class FakeRepo
{
    private readonly ConcurrentDictionary<int, Foo> _rows = new();
    private int _calls;
    public int Calls => _calls;
    public TimeSpan Delay { get; init; } = TimeSpan.Zero;
    public void Publish(int id) => _rows[id] = new Foo(id, $"foo-{id}");

    public async Task<Foo?> FindAsync(int id, CancellationToken ct)
    {
        Interlocked.Increment(ref _calls);
        if (Delay > TimeSpan.Zero) await Task.Delay(Delay, ct);
        return _rows.TryGetValue(id, out var foo) ? foo : null;
    }
}

// CountingDistributedCache wraps IDistributedCache and increments a counter
// in Set/SetAsync and Remove/RemoveAsync; full code is at the end of the post.
```

The baseline is the code from the question: a plain `GetOrCreateAsync`, with the row published right after the first lookup.

```csharp
// .NET 11.0.0, Microsoft.Extensions.Caching.Hybrid 11.1.0
var (cache, l2) = Build();
var repo = new FakeRepo();
for (int i = 0; i < 3; i++)
{
    var foo = await cache.GetOrCreateAsync("foo:1", async ct => await repo.FindAsync(1, ct));
    Console.WriteLine($"call {i + 1}: {(foo is null ? "null" : foo.Name)}, factory runs = {repo.Calls}");
    if (i == 0) repo.Publish(1);
}
Console.WriteLine($"L2 writes = {l2.Sets}");
```

```text
call 1: null, factory runs = 1
call 2: null, factory runs = 1
call 3: null, factory runs = 1
L2 writes = 1
```

The row exists from call 2 onward, but the cache keeps returning the stored `null`, and that `null` was also written to L2, so other instances sharing the distributed cache see it too.

## The .NET 11 fix: HybridCacheEntryContext

.NET 11 added a second family of `GetOrCreateAsync` overloads. The factory receives a `HybridCacheEntryContext` alongside the `CancellationToken`. The context exposes `Expiration`, `LocalCacheExpiration`, `LocalSize` and `Flags` as settable properties, seeded from the options of the call, and whatever the factory sets there is applied when the result is written. To skip the write for a null result:

1. Reference `Microsoft.Extensions.Caching.Hybrid` 11.0.0 or later (11.1.0 is current as of December 2026).
2. Switch the call to the overload whose factory takes `(HybridCacheEntryContext ctx, CancellationToken ct)`.
3. When the result is `null`, add `DisableLocalCacheWrite | DisableDistributedCacheWrite` to `ctx.Flags`, then return the result.

```csharp
// .NET 11.0.0, Microsoft.Extensions.Caching.Hybrid 11.1.0
const HybridCacheEntryFlags DontStore =
    HybridCacheEntryFlags.DisableLocalCacheWrite | HybridCacheEntryFlags.DisableDistributedCacheWrite;

public async Task<Foo?> GetFooAsync(int id, CancellationToken ct) =>
    await cache.GetOrCreateAsync<Foo?>($"foo:{id}", async (ctx, token) =>
    {
        var result = await repo.FindAsync(id, token);
        if (result is null)
        {
            // Keep any flags the call already had (the context is seeded with them).
            ctx.Flags = (ctx.Flags ?? HybridCacheEntryFlags.None) | DontStore;
        }
        return result;
    }, cancellationToken: ct);
```

Running it four times, with the row published after the second call:

```text
call 1: null, factory runs = 1, L2 writes = 0
call 2: null, factory runs = 2, L2 writes = 0
call 3: foo-1, factory runs = 3, L2 writes = 1
call 4: foo-1, factory runs = 3, L2 writes = 1
```

Both nulls went straight back to the caller without touching either cache level. The first non-null result was written once and served from the cache afterwards. This is the exact behaviour the Stack Overflow question asks for, and it matches what a .NET team member suggested in [dotnet/extensions#7664](https://github.com/dotnet/extensions/issues/7664), the duplicate request filed on the extensions repo.

Two details about the overload:

- **The context starts with the call's options.** With `Flags = DisableCompression` and a 1-minute `Expiration` on the call, the factory sees `ctx.Flags == DisableCompression` and `ctx.Expiration == 00:01:00`. A plain `ctx.Flags = DontStore` therefore drops `DisableCompression`. Combine instead, and use `?? HybridCacheEntryFlags.None` first: `Flags` is a nullable enum, so `ctx.Flags |= DontStore` on a `null` value stays `null`, which means "use the defaults" and silently caches the null.
- **Only write-side flags count.** By the time the factory runs, the L1 and L2 reads have already happened, so `DisableLocalCacheRead`, `DisableDistributedCacheRead` and `DisableUnderlyingData` set on the context are ignored. The flags that take effect are `DisableLocalCacheWrite`, `DisableDistributedCacheWrite` and `DisableCompression`, as documented in the API proposal. Setting just one of the two write flags is valid too: `DisableDistributedCacheWrite` alone keeps the null on this node only.

### What concurrent callers see

HybridCache's stampede protection still applies. When 50 requests ask for the same missing key at once, one factory runs and the others wait for it. With a 200 ms factory that returns `null` and sets `DontStore`:

```text
50 callers: nulls = 50, factory runs = 1
next call afterwards: factory runs = 2
```

All 50 waiters received the leader's `null`, so a burst of lookups for a missing row still costs one database query, not 50. The result was not stored, so the next call after the burst ran the factory again. This is the right trade-off for most "not found yet" cases: you are protected against a thundering herd within one in-flight request, and you do not pin the null for minutes.

## Negative caching: keep the null, but briefly

Never caching a null can hurt when a missing key is hammered continuously, for example a crawler requesting ids that will never exist. The same context lets you cache the negative result with a much shorter lifetime than real values, which is the use case the API proposal was written for ("If the dependent service returns 404, cache the negative result for 5s").

```csharp
// .NET 11.0.0, Microsoft.Extensions.Caching.Hybrid 11.1.0
var options = new HybridCacheEntryOptions
{
    Expiration = TimeSpan.FromMinutes(30),
    LocalCacheExpiration = TimeSpan.FromMinutes(30),
};

var foo = await cache.GetOrCreateAsync<Foo?>("foo:1", async (ctx, ct) =>
{
    var result = await repo.FindAsync(1, ct);
    if (result is null)
    {
        // The demo uses 300 ms; a few seconds is typical in production.
        ctx.Expiration = TimeSpan.FromMilliseconds(300);
        ctx.LocalCacheExpiration = TimeSpan.FromMilliseconds(300);
    }
    return result;
}, options);
```

```text
two calls inside 300 ms: factory runs = 1
after 400 ms: foo-1, factory runs = 2, L2 writes = 2
```

The null was served from cache for its short window, then the factory ran again, found the row, and stored it with the 30-minute options of the call. Note the second L2 write: the short-lived null *was* written to the distributed cache, with its own short expiration, so all nodes share it. Set both `Expiration` (L2) and `LocalCacheExpiration` (L1). If you shorten only one, the other level keeps its own lifetime, and you get stale nulls on one level that are hard to reason about.

## Which packages give you the atomic version

This is where the version numbers matter. The new overload is declared on the abstract `HybridCache` class in `Microsoft.Extensions.Caching.Abstractions` 11.0.0 ([dotnet/runtime#129048](https://github.com/dotnet/runtime/pull/129048)), and it is `virtual` with a default implementation. The real implementation in `Microsoft.Extensions.Caching.Hybrid` overrides it ([dotnet/extensions#7568](https://github.com/dotnet/extensions/pull/7568), merged 2026-11-09, first shipped in 11.0.0 on 2026-11-10).

The default implementation in the base class is a fallback for `HybridCache` subclasses that have not caught up. Reading [its source at the v11.0.0 tag](https://github.com/dotnet/runtime/blob/v11.0.0/src/libraries/Microsoft.Extensions.Caching.Abstractions/src/Hybrid/HybridCache.cs): it calls the old overload with both write flags forced on, then, if your factory did not disable both writes, calls `SetAsync` itself afterwards with the options your factory produced. The comment in the source says it plainly: "This introduces some race conditions". Between the inner call finishing and the `SetAsync`, a new caller misses the cache and runs the factory again.

What the repro showed for each combination:

| App TFM | `Microsoft.Extensions.Caching.Hybrid` | Context overload available? | Implementation used |
| --- | --- | --- | --- |
| `net11.0` | 11.0.0, 11.1.0 | Yes | Native override (atomic) |
| `net10.0` | 11.0.0, 11.1.0 | Yes (Abstractions 11.x package) | Native override (atomic) |
| `net11.0` | 10.11.1 | Yes, it compiles | Base-class fallback (non-atomic) |
| `net8.0`, `net9.0` | 11.x | No | n/a: those targets still depend on Abstractions 10.0.x |

The third row is the surprise. On a `net11.0` app, `Microsoft.Extensions.Caching.Abstractions.dll` ships in the `Microsoft.NETCore.App` 11.0.0 shared framework (it is not in the 10.0.10 one), so the overload compiles even when the project still references `Microsoft.Extensions.Caching.Hybrid` 10.11.1. Every scenario in this post produced the same counts in that configuration, because a single-threaded test does not hit the race window, but you are on the fallback path. Upgrade the Hybrid package to 11.x when you adopt the overload.

The last row comes from the PR description, which says the .NET 8 and 9 targets "retain 10.0 runtime dependencies, so the new context-aware API and `LocalSize` option are excluded". If you are on .NET 8 or 9, use one of the workarounds below.

The same applies to third-party `HybridCache` implementations, such as an adapter over another caching library: unless it overrides the context-aware overload, you get the base-class fallback.

## Workarounds when you cannot use the overload

### Throw from the factory, catch at the call site

HybridCache does not cache exceptions. If the factory throws, nothing is written, and the exception propagates to the caller. Use a private exception type so you only swallow your own signal:

```csharp
// .NET 8/9/10, Microsoft.Extensions.Caching.Hybrid 10.x (also works on 11.x)
public sealed class NotFoundException : Exception;

public async Task<Foo?> GetFooAsync(int id, CancellationToken ct)
{
    try
    {
        return await cache.GetOrCreateAsync($"foo:{id}",
            async token => await repo.FindAsync(id, token) ?? throw new NotFoundException(),
            cancellationToken: ct);
    }
    catch (NotFoundException)
    {
        return null;
    }
}
```

```text
50 concurrent callers: nulls = 50, factory runs = 1
next call: factory runs = 2, L2 writes = 0
```

Behaviourally this is identical to the .NET 11 overload: one factory run per burst (the waiters receive the same exception and each catch it), nothing written to L1 or L2, and a fresh lookup on the next call. The cost is an exception per miss, which is fine for an occasional "not found" and wasteful for a key that misses thousands of times a second. In that case prefer short negative caching (which needs the .NET 11 overload) or a wrapper type, below.

### Wrap the value instead of returning null

If you control the cached type, cache a small wrapper such as `record CachedFoo(Foo? Value)` and decide on the caller side whether a wrapped null is acceptable. This does not stop the null from being stored, so on its own it does not solve the question, but combined with per-call options (a short `Expiration` for keys you already expect to be missing) it is the pre-.NET 11 way to do negative caching without exceptions.

### Remove the entry after a null

The other common suggestion is to call `RemoveAsync` when the result is null:

```csharp
// .NET 8/9/10, Microsoft.Extensions.Caching.Hybrid 10.x
var foo = await cache.GetOrCreateAsync($"foo:{id}", async token => await repo.FindAsync(id, token));
if (foo is null)
{
    await cache.RemoveAsync($"foo:{id}");
}
```

```text
two calls: factory runs = 2, L2 writes = 2, L2 removes = 2
```

It works, but every miss costs an L2 write *and* an L2 delete, and between the two any other caller (on this node or another) can read the null. It is the weakest of the options; use it only when the call site cannot be changed to catch an exception.

## Gotchas

- **Empty collections are not null.** If the factory returns `List<Order>` and "nothing found" is an empty list, apply the same check to `result.Count == 0`. The context approach works for any condition you can evaluate on the result, not just nulls.
- **Cancellation is not the same as "not found".** If the factory's token is cancelled, the call throws `OperationCanceledException` and nothing is cached. Do not catch it as a not-found signal.
- **The factory's write flags replace the caller's.** In `DefaultHybridCache` the write-side flags from the context "fully replace the user-supplied write-side flags" (from the source comment on `ApplyFactoryContext`). Verified on 11.1.0: a call with `DisableLocalCacheWrite | DisableDistributedCacheWrite` in its options, whose factory set `ctx.Flags = HybridCacheEntryFlags.None`, was cached, and the second call did not run the factory. Only "hard" flags the cache imposes itself, such as no L2 being registered, survive. Another reason to combine flags rather than assign.
- **Tags are not settable from the context.** If you need different tags for a null result, that is a separate open proposal, [dotnet/runtime#129842](https://github.com/dotnet/runtime/issues/129842).

## Related

- For the broader setup, see [how to use HybridCache in ASP.NET Core 11 with Redis as the L2 cache](/2026/06/how-to-use-hybridcache-in-aspnetcore-11-with-redis-as-the-l2-cache/).
- If you are still choosing a cache API, the comparison of [HybridCache vs IMemoryCache vs IDistributedCache in .NET 11](/2026/06/hybridcache-vs-imemorycache-vs-idistributedcache-in-dotnet-11/) covers stampede protection and serialization.
- Short expirations interact with how L1 evicts entries, explained in [what happens to an expired MemoryCache entry and when it is removed](/2026/10/what-happens-to-an-expired-memorycache-entry-and-when-is-it-removed/).
- Sharing one Redis across tenants changes how far a cached null travels: see [Redis key prefix vs separate database vs separate instance for multi-tenant caching](/2026/10/redis-key-prefix-vs-separate-database-vs-separate-instance-for-multi-tenant-caching-in-aspnetcore/).

## Sources

- [API proposal: HybridCache: Setting expiration based on value in cache entry factory (dotnet/runtime#121530)](https://github.com/dotnet/runtime/issues/121530)
- [Add HybridCache.GetOrCreateAsync overloads for dynamic setting of options (dotnet/runtime#129048)](https://github.com/dotnet/runtime/pull/129048)
- [The same change in DefaultHybridCache (dotnet/extensions#7568)](https://github.com/dotnet/extensions/pull/7568)
- [HybridCache source at v11.0.0](https://github.com/dotnet/runtime/blob/v11.0.0/src/libraries/Microsoft.Extensions.Caching.Abstractions/src/Hybrid/HybridCache.cs)
- [Request to not cache null and the suggested fix (dotnet/extensions#7664)](https://github.com/dotnet/extensions/issues/7664)
- [HybridCache library in ASP.NET Core (Microsoft Learn)](https://learn.microsoft.com/en-us/aspnet/core/performance/caching/hybrid)

### Full counting decorator

```csharp
// .NET 11.0.0 / .NET 10.0.10
public sealed class CountingDistributedCache(IDistributedCache inner) : IDistributedCache
{
    private int _sets, _removes;
    public int Sets => _sets;
    public int Removes => _removes;
    public byte[]? Get(string key) => inner.Get(key);
    public Task<byte[]?> GetAsync(string key, CancellationToken token = default) => inner.GetAsync(key, token);
    public void Refresh(string key) => inner.Refresh(key);
    public Task RefreshAsync(string key, CancellationToken token = default) => inner.RefreshAsync(key, token);
    public void Remove(string key) { Interlocked.Increment(ref _removes); inner.Remove(key); }
    public Task RemoveAsync(string key, CancellationToken token = default)
    { Interlocked.Increment(ref _removes); return inner.RemoveAsync(key, token); }
    public void Set(string key, byte[] value, DistributedCacheEntryOptions options)
    { Interlocked.Increment(ref _sets); inner.Set(key, value, options); }
    public Task SetAsync(string key, byte[] value, DistributedCacheEntryOptions options, CancellationToken token = default)
    { Interlocked.Increment(ref _sets); return inner.SetAsync(key, value, options, token); }
}
```
