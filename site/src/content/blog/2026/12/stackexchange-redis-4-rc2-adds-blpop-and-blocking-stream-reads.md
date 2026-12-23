---
title: "StackExchange.Redis 4.0 RC2 Finally Adds BLPOP and Blocking Stream Reads"
description: "StackExchange.Redis 4.0.0-rc2 adds Blocking* methods for BLPOP, BLMOVE, BZPOPMIN and XREAD BLOCK, each on a dedicated leased connection. The default cap is 5 per server, the API is gated behind SER104, and the docs sample does not compile as written."
pubDate: 2026-12-23
tags:
  - "redis"
  - "stackexchange-redis"
  - "dotnet"
  - "csharp"
---

[StackExchange.Redis 4.0.0-rc2](https://github.com/seredis/StackExchange.Redis/releases/tag/4.0.0-rc2) landed on December 21, 2026 with a feature the library had deliberately left out until now: blocking commands. `BLPOP`, `BRPOP`, `BLMPOP`, `BLMOVE`, `BZPOPMIN`/`BZPOPMAX`, `BZMPOP` and `XREAD`/`XREADGROUP ... BLOCK` all have first-class async methods. If you have a worker that polls a Redis list or stream on a `Task.Delay` loop, this can replace it.

## Why the multiplexer could not do this before

StackExchange.Redis sends every caller's commands down one shared connection per server. That is what makes it fast, and it is also why a `BLPOP` waiting 30 seconds there would make every other caller wait 30 seconds too.

RC2 keeps the shared connection out of it. Each `Blocking*` call borrows a dedicated connection from a small per-server pool and returns it when the call ends. The methods live on 4.0's new command groups, such as `db.Lists` and `db.Streams`, which hang off the `IDatabase` you already have.

## A queue worker without the polling loop

```bash
dotnet add package StackExchange.Redis --version 4.0.0-rc2
```

```csharp
#pragma warning disable SER104 // blocking commands are experimental in 4.0.0-rc2

await using var muxer = await ConnectionMultiplexer.ConnectAsync("localhost:6379,maxLeased=10");
IDatabase db = muxer.GetDatabase();

while (!stoppingToken.IsCancellationRequested)
{
    ListPopResult result = await db.Lists.BlockingLeftPopAsync(
        ["jobs:high", "jobs:low"],
        TimeSpan.FromSeconds(30),
        cancellationToken: stoppingToken);

    if (result.IsNull) continue; // nothing arrived within the block time

    await HandleAsync(result.Key, result.Values[0]);
}
```

Keys are tried in order, so `jobs:high` wins when both lists have work. A server-side timeout is a null result, not an exception. Cancelling throws `OperationCanceledException`, and the client releases the server with `CLIENT UNBLOCK` where that is supported.

This loop was run for this post with a 1 second block time on .NET 10, against an embedded Garnet 2.2.14 server, not Redis itself. In a separate check, a plain `StringGetAsync` on the same multiplexer returned in 3 ms while a pop was still waiting.

## Three things that will trip you up

**It does not compile until you opt in.** Without the pragma you get `error SER104`, because the API is marked experimental. The [SER104 page](https://seredis.dev/exp/SER104) says the names are not settled.

**Name the cancellation token.** The page's own sample passes it as the third positional argument, but in rc2 that slot is `CommandFlags`. The result is `error CS1503`.

**The pool holds 5 connections per server by default.** Every waiting call occupies one, so a sixth concurrent consumer queues for a slot. If none frees up within `AsyncTimeout`, it fails. With `maxLeased=1,asyncTimeout=1000` and two consumers, the second one threw (message trimmed):

```text
RedisTimeoutException: Timed out after 1000ms waiting to lease a connection to 127.0.0.1:16399:
1 of 1 leased connections are in use (ConfigurationOptions.MaxLeasedConnections, configuration `maxLeased=1`).
```

Size `maxLeased` to your concurrent consumers. For large consumer counts, the [multiplexer docs](https://seredis.dev/PipelinesMultiplexers) still recommend pub/sub notifications plus a normal pop, since a socket each does not scale.

## Pick BLMOVE when losing a job matters

`BLPOP` removes the item before your code sees it, so a crash mid-job loses it. The library never retries blocking commands, for the same reason: the first attempt may already have popped something. `BlockingMoveAsync` parks the item in a second list instead:

```csharp
RedisValue job = await db.Lists.BlockingMoveAsync(
    "jobs", "processing",
    ListSide.Left, ListSide.Right,
    TimeSpan.FromSeconds(30),
    cancellationToken: stoppingToken);
```

Remove it from `processing` when done, and sweep abandoned entries yourself.

This is a release candidate, and 3.6.0 remains the stable version. The maintainers say moving from 3.x needs no code changes, but read [Upgrading to 4.0](https://seredis.dev/Upgrading) if your Redis ACLs list individual commands, because some are now sent under their modern names. On managed Redis, the [smart client handoffs added in 3.3](/2026/09/stackexchange-redis-3-3-smart-client-handoffs/) are worth a look first.
