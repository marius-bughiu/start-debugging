---
title: "When does EF Core open and close the database connection, and how does AddDbContextPool relate to connection pooling?"
description: "EF Core 11 opens the connection right before each operation and closes it right after, keeps it open for a streaming query or an explicit transaction, and never closes one you opened yourself until the context is disposed. AddDbContextPool pools DbContext instances, not connections: a logging interceptor and a TEMP-table probe on SQLite show the two pools working independently."
pubDate: 2026-12-19
template: how-to
tags:
  - "ef-core"
  - "ef-core-11"
  - "dotnet"
  - "dotnet-11"
  - "csharp"
  - "performance"
---

Short answer: in EF Core 11, a `DbContext` opens its connection right before an operation and closes it as soon as that operation is done. `ToListAsync`, `CountAsync` and `SaveChangesAsync` each open and close once. The connection stays open longer only in three cases: while a streaming query is still being enumerated, while an explicit transaction from `BeginTransactionAsync` is alive, and when you opened it yourself with `Database.OpenConnectionAsync()`. `AddDbContextPool` has nothing to do with any of that: it pools `DbContext` objects, while the physical connections are pooled one layer down by the ADO.NET provider (SqlClient, Npgsql, Microsoft.Data.Sqlite). A "max pool size reached" error is therefore always about connections held too long or too many at once, never about the context pool.

The rest of this post shows that with a runnable repro: a `DbConnectionInterceptor` that logs every open, close and dispose, plus a probe that tells a brand-new physical connection apart from one handed back by the ADO.NET pool. Everything below ran on .NET 11 (SDK 11.0.100, osx-arm64) with `Microsoft.EntityFrameworkCore.Sqlite` 11.0.1.

## Two pools, two different objects

The question usually comes from someone who registered `services.AddDbContextPool<MyDbContext>()`, hit "max pool size reached" under load, and assumed the two "pools" are the same thing. They are not, and the [EF Core performance docs](https://learn.microsoft.com/en-us/ef/core/performance/advanced-performance-topics#dbcontext-pooling) say so in one sentence: context pooling is orthogonal to database connection pooling, which is managed at a lower level in the database driver.

Here is what each layer owns:

| Layer | What it pools | Who manages it | Default size |
|---|---|---|---|
| `AddDbContextPool` | `DbContext` instances and their internal services | EF Core | 1024 contexts |
| ADO.NET connection pool | Physical connections (sockets, SQLite handles) | The provider, keyed by connection string | SqlClient 100, Npgsql 100, Microsoft.Data.Sqlite has no size setting |

A `DbContext` holds a `DbConnection` object. Calling `DbConnection.Open()` asks the provider's pool for a physical connection; calling `Close()` or `Dispose()` hands it back. EF Core decides *when* to call `Open` and `Close`. The provider decides whether that means a real network handshake or a cheap pool checkout.

## The repro: logging opens, closes and physical reuse

The interceptor below hooks `ConnectionOpened`, `ConnectionClosed` and `ConnectionDisposing`. The interesting part is how it detects physical reuse. A SQLite `TEMP` table lives exactly as long as the physical connection that created it, so on every open the interceptor checks for a marker table: if it is missing, this is a fresh physical connection and it creates one; if it is there, the provider handed back a pooled connection. (Comparing `sqlite3*` handle addresses does not work for this; with pooling off, the native allocator happily reuses the same address for a new handle.)

```csharp
// .NET 11, EF Core 11.0.1, Microsoft.Data.Sqlite 11.0.1
using System.Data.Common;
using System.Runtime.CompilerServices;
using Microsoft.EntityFrameworkCore.Diagnostics;

sealed class ConnectionLogger : DbConnectionInterceptor
{
    public int Opens, Closes, Physical, Disposes;

    public override Task ConnectionOpenedAsync(DbConnection connection,
        ConnectionEndEventData eventData, CancellationToken ct = default)
    {
        Opens++;
        // A TEMP table lives exactly as long as the physical SQLite connection.
        using var cmd = connection.CreateCommand();
        cmd.CommandText = "SELECT count(*) FROM temp.sqlite_master WHERE name = 'marker'";
        var fresh = Convert.ToInt64(cmd.ExecuteScalar()) == 0;
        if (fresh)
        {
            Physical++;
            cmd.CommandText = "CREATE TEMP TABLE marker(x)";
            cmd.ExecuteNonQuery();
        }
        Console.WriteLine($"   OPEN   DbConnection #{Id.Of(connection)} physical: {(fresh ? "NEW" : "reused from pool")}");
        return Task.CompletedTask;
    }

    public override Task ConnectionClosedAsync(DbConnection connection, ConnectionEndEventData eventData)
    {
        Closes++;
        Console.WriteLine($"   CLOSE  DbConnection #{Id.Of(connection)}");
        return Task.CompletedTask;
    }

    public override InterceptionResult ConnectionDisposing(DbConnection connection,
        ConnectionEventData eventData, InterceptionResult result)
    {
        Disposes++;
        Console.WriteLine($"   DISPOSE DbConnection #{Id.Of(connection)} (state {connection.State})");
        return result;
    }
    // The sync overrides (ConnectionOpened, ConnectionClosed) and
    // ConnectionDisposingAsync forward to the same logic.
}

static class Id
{
    // Stable small number per DbConnection object, to see when the same object is reused.
    static readonly ConditionalWeakTable<object, object> Ids = new();
    static int _next;
    public static int Of(object o) => (int)Ids.GetValue(o, _ => Interlocked.Increment(ref _next));
}
```

The model is a single `Product` entity in a `ShopContext`, seeded with three rows in a SQLite file. If interceptors are new to you, [what an EF Core interceptor is and when you need one](/2026/09/what-is-an-ef-core-interceptor-and-when-do-i-need-one/) covers the registration and the sync/async pairing.

## A query opens and closes once

```csharp
using (var db = new ShopContext(Opts(cs)))
{
    var all = await db.Products.ToListAsync();
    Console.WriteLine($"   after ToListAsync: {db.Database.GetDbConnection().State}");
}
```

```text
== 1. ToListAsync
   OPEN   DbConnection #1 physical: NEW
   CLOSE  DbConnection #1
   after ToListAsync: Closed
   DISPOSE DbConnection #1 (state Closed)
```

`ToListAsync` buffers: it reads every row, disposes the data reader, and closes the connection before returning. The connection was open for the duration of one round trip. `SaveChangesAsync` behaves the same way: one open, the batch runs, one close.

```text
== 3. SaveChangesAsync
   OPEN   DbConnection #3 physical: reused from pool
   CLOSE  DbConnection #3
   after SaveChanges: Closed
```

Note the `reused from pool` on the third context. Every one of these contexts creates its own `SqliteConnection` object (#1, #2, #3), but Microsoft.Data.Sqlite has [pooled connections by default since version 6.0](https://learn.microsoft.com/en-us/dotnet/standard/data/sqlite/connection-strings#pooling), so they all receive the same physical connection. Over the whole run, the 14 `Open` calls made against the default connection string produced exactly one physical connection.

## Streaming keeps it open until the enumeration ends

```csharp
await foreach (var p in db.Products.AsAsyncEnumerable())
    Console.WriteLine($"   row {p.Name}: {db.Database.GetDbConnection().State}");
```

```text
== 2. streaming foreach
   OPEN   DbConnection #2 physical: reused from pool
   row P1: Open
   row P2: Open
   row P3: Open
   CLOSE  DbConnection #2
   after loop: Closed
```

A streaming query holds an open data reader, and the reader needs the connection. Whatever you do inside that loop body (an HTTP call, a slow serializer writing to the response, an `await Task.Delay`) happens while a pooled connection is checked out. In an ASP.NET Core endpoint that returns `IAsyncEnumerable<T>` straight from EF Core, the connection is held until the last byte has been written to a client that may be on a slow mobile network. The [EF Core docs on buffering and streaming](https://learn.microsoft.com/en-us/ef/core/performance/efficient-querying#buffering-and-streaming) explain the memory trade-off; the connection-hold-time trade-off is the one that bites under load.

The close only happens when the enumerator is disposed. `await foreach` does that for you, including on `break` and on exceptions. A hand-written `GetAsyncEnumerator()` that is never disposed does not:

```csharp
var e = db.Products.AsAsyncEnumerable().GetAsyncEnumerator();
await e.MoveNextAsync();
Console.WriteLine($"   enumerator not disposed: {db.Database.GetDbConnection().State}");
```

```text
== 6. abandoned enumerator
   OPEN   DbConnection #6 physical: reused from pool
   enumerator not disposed: Open
   disposing context...
   DISPOSE DbConnection #6 (state Closed)
```

The connection survived until the context itself was disposed. Notice that there is no `CLOSE` line: disposing the context closes and disposes the connection directly, which fires `ConnectionDisposing` but not `ConnectionClosed`. If you are counting opens and closes to find a leak, count disposes too, or you will see phantom leaks.

## An explicit transaction holds the connection until commit

```csharp
await using (var tx = await db.Database.BeginTransactionAsync())
{
    await db.Products.CountAsync();
    db.Products.Add(new Product { Name = "P5" });
    await db.SaveChangesAsync();
    Console.WriteLine($"   inside tx: {db.Database.GetDbConnection().State}");
    await tx.CommitAsync();
    Console.WriteLine($"   after Commit: {db.Database.GetDbConnection().State}");
}
```

```text
== 4. BeginTransactionAsync
   OPEN   DbConnection #4 physical: reused from pool
   inside tx: Open
   CLOSE  DbConnection #4
   after Commit: Closed
   after tx dispose: Closed
```

`BeginTransactionAsync` opens the connection, and the query and `SaveChangesAsync` inside it do not open or close anything: one open for the whole block, closed by `CommitAsync`. A transaction is bound to one physical connection, so it has to be this way. The consequence is the same as with streaming: every `await` between `BeginTransactionAsync` and `CommitAsync` that is not database work (calling another service, waiting on a queue) is time a pooled connection is unavailable to every other request.

## Opening it yourself turns off the auto-close

```csharp
await db.Database.OpenConnectionAsync();
await db.Products.CountAsync();
await db.Products.ToListAsync();
db.Products.Add(new Product { Name = "P6" });
await db.SaveChangesAsync();
Console.WriteLine($"   after 3 operations: {db.Database.GetDbConnection().State}");
```

```text
== 5. OpenConnectionAsync manually
   OPEN   DbConnection #5 physical: reused from pool
   after 3 operations: Open
   disposing context...
   DISPOSE DbConnection #5 (state Closed)
```

Three operations, one open, zero closes. The mechanism is visible in [`RelationalConnection.cs`](https://github.com/dotnet/efcore/blob/release/11.0/src/EFCore.Relational/Storage/RelationalConnection.cs): EF Core keeps an `_openedCount` reference count and an `_openedInternally` flag. When EF opens a closed connection for an operation, it marks it as opened internally; its `Close()` only closes when the count drops back to zero *and* the flag is set. `OpenConnectionAsync()` from your code bumps the count without letting EF's own operations bring it back to zero, so the connection stays open until you call `CloseConnectionAsync()` or the context is disposed.

This is the right tool for SQLite in-memory databases (which vanish when the connection closes), for session state such as `SET` commands or temp tables that must survive across queries, and for [setting PostgreSQL session parameters](/2026/10/how-to-set-postgresql-session-parameters-on-every-ef-core-connection-with-npgsql/) when you need them for more than one statement. It is the wrong tool as a "performance optimization" in a web request, because it turns a few milliseconds of connection use into the entire lifetime of the request.

## What you pass in, you own

When you hand EF Core a `DbConnection` instead of a connection string, ownership changes:

```csharp
var external = new SqliteConnection(cs);
external.Open();
using (var db = new ShopContext(new DbContextOptionsBuilder<ShopContext>()
    .UseSqlite(external).AddInterceptors(log).Options))
{
    await db.Products.CountAsync();
    Console.WriteLine($"   after query: {external.State}");
}
Console.WriteLine($"   after context dispose: {external.State}");
```

```text
== 10. you pass in an already-open DbConnection
   after query: Open
   after context dispose: Open
```

No interceptor events at all: EF Core found the connection already open, so it never opened or closed it, and because the context does not own it, disposing the context did not touch it either. Closing and disposing `external` is your job. Pass a closed connection with `contextOwnsConnection: true` (the `UseSqlite(DbConnection, bool)` overload used here; check your provider for the equivalent) and you get the normal behaviour back, including disposal:

```text
== 11. you pass in a closed DbConnection, contextOwnsConnection: true
   OPEN   DbConnection #13 physical: reused from pool
   CLOSE  DbConnection #13
   after query: Closed
   DISPOSE DbConnection #13 (state Closed)
```

## What AddDbContextPool actually reuses

Now the pool. Three sequential "requests", each in its own DI scope, first with Microsoft.Data.Sqlite's default pooling and then with `Pooling=False` on the connection string:

```csharp
var services = new ServiceCollection();
services.AddDbContextPool<ShopContext>(o => o.UseSqlite(connStr).AddInterceptors(log));
using var sp = services.BuildServiceProvider();
for (var i = 1; i <= 3; i++)
{
    using var scope = sp.CreateScope();
    var db = scope.ServiceProvider.GetRequiredService<ShopContext>();
    var conn = db.Database.GetDbConnection();
    Console.WriteLine($"   request {i}: context {db.ContextId.InstanceId.ToString()[..8]} lease {db.ContextId.Lease}, DbConnection #{Id.Of(conn)}");
    await db.Products.CountAsync();
}
```

```text
== 7. AddDbContextPool, Pooling=True (default)
   request 1: context 8d2ce7c1 lease 1, DbConnection #7
   OPEN   DbConnection #7 physical: reused from pool
   CLOSE  DbConnection #7
   request 2: context 8d2ce7c1 lease 2, DbConnection #7
   OPEN   DbConnection #7 physical: reused from pool
   CLOSE  DbConnection #7
   request 3: context 8d2ce7c1 lease 3, DbConnection #7
   OPEN   DbConnection #7 physical: reused from pool
   CLOSE  DbConnection #7
   DISPOSE DbConnection #7 (state Closed)
== 7. AddDbContextPool, Pooling=False
   request 1: context 60aeabfd lease 1, DbConnection #8
   OPEN   DbConnection #8 physical: NEW
   CLOSE  DbConnection #8
   request 2: context 60aeabfd lease 2, DbConnection #8
   OPEN   DbConnection #8 physical: NEW
   CLOSE  DbConnection #8
   request 3: context 60aeabfd lease 3, DbConnection #8
   OPEN   DbConnection #8 physical: NEW
   CLOSE  DbConnection #8
   DISPOSE DbConnection #8 (state Closed)
```

Read the two blocks side by side. In both, the context pool did its job: the same context instance (`ContextId.InstanceId` unchanged, `Lease` incrementing) and even the same `DbConnection` *object* (#7, #8) came back for every request. Yet with `Pooling=False` every request still created a new physical connection, because a pooled `DbContext` closes its connection after each operation like any other context, and with no provider pool behind it a close is a real close. Context pooling did not save a single physical connection. Provider pooling did all of it.

The control case, plain `AddDbContext`, is the mirror image: a new context and a new `DbConnection` object per request (#9, #10, #11), each disposed when the scope ends, and still `reused from pool` physically every time.

```text
== 8. AddDbContext (no context pooling), Pooling=True
   request 1: context e919f5ab, DbConnection #9
   OPEN   DbConnection #9 physical: reused from pool
   CLOSE  DbConnection #9
   DISPOSE DbConnection #9 (state Closed)
   request 2: context 40e473f4, DbConnection #10
   ...
```

So what does context pooling save? Building the context's internal service graph and the `DbConnection` object allocation. The [pool vs factory comparison](/2026/10/adddbcontextpool-vs-adddbcontextfactory-for-running-ef-core-queries-in-parallel/) measured that at roughly 44 KB of allocations per context on EF Core 11. It does not save database round trips, and it does not hold connections between requests.

One more detail matters if you open connections manually in a pooled context. When the scope ends, the pool calls `ResetState` on the connection, which closes an owned connection even if you never called `CloseConnectionAsync()`:

```text
== 9. pooled context returned with a manually opened connection
   OPEN   DbConnection #12 physical: reused from pool
   opened manually, ending scope without CloseConnection...
   next lease 2: Closed
```

The next lease got a closed connection, so a forgotten close in one request cannot leak an open connection, or its session state, into the next. As with disposal, this goes through `CloseDbConnection()` directly, so no `ConnectionClosed` event fires. Your own fields on the `DbContext` subclass are a different story; those are not reset.

## Why the connection pool still runs dry

If EF Core closes after every operation, how does a web app exhaust a pool of 100? With SqlClient the symptom is `Timeout expired. The timeout period elapsed prior to obtaining a connection from the pool`; with Npgsql it is a timeout while waiting for a pooled connection. In order of how often each turns out to be the cause:

1. **Hold time, not count.** Each streaming query, each open transaction and each manual `OpenConnectionAsync()` keeps a connection for as long as your code takes, not as long as the database takes. Find the `await` calls to non-database services inside those windows and move them out.
2. **Fan-out per request.** Ten concurrent requests that each run `Task.WhenAll` over ten queries need a hundred connections at the same moment. Each of those parallel queries needs its own context (one context cannot run them concurrently, as [the "second operation was started" error](/2026/05/fix-second-operation-was-started-on-this-context-instance/) explains), and each context needs its own connection. Bound the parallelism.
3. **Contexts that are never disposed.** A context you `new` up without `using`, or resolve from the root provider, keeps a manually opened connection checked out until something disposes it, and "something" may never come. Contexts from DI scopes are disposed for you when the scope ends.
4. **Slow queries.** A query that takes 2 seconds holds a connection for 2 seconds. [Log the SQL EF Core generates](/2026/07/how-to-log-the-sql-that-ef-core-11-generates/) with timings and fix the slow ones before raising `Max Pool Size`.
5. **Different connection strings.** Pools are keyed by the exact connection string. Building a connection string per tenant or per user (an `Application Name` with a request ID, a different password per user) creates a separate pool per variant, each with its own 100-connection limit and its own idle connections against the server's `max_connections`.

Raising `Max Pool Size` is a valid fix only once you know the hold times are short and the concurrency is real. Otherwise it moves the bottleneck to the database server, which has its own connection limit.

## Running the repro yourself

1. Create a console project targeting `net11.0` and add `Microsoft.EntityFrameworkCore.Sqlite` 11.0.1 and `Microsoft.Extensions.DependencyInjection` 11.0.1.
2. Add the `ConnectionLogger` interceptor above and register it with `.AddInterceptors(log)` on every options builder.
3. Run each scenario in its own `using` block and print `db.Database.GetDbConnection().State` after each step.
4. Run with `dotnet run -c Release` and compare the `OPEN`, `CLOSE` and `DISPOSE` lines against the expectations in this post.

On SQL Server or PostgreSQL, swap the TEMP-table probe for the provider's own counters: SqlClient exposes `active-hard-connections` and `active-soft-connects` event counters, and Npgsql publishes `db.client.connections.usage` and pending-request metrics, readable with `dotnet-counters monitor`. The EF Core-level behaviour (when `Open` and `Close` are called) is provider-independent, because it lives in `RelationalConnection` in `EFCore.Relational`.

## Related

- [AddDbContextPool vs AddDbContextFactory for running EF Core queries in parallel](/2026/10/adddbcontextpool-vs-adddbcontextfactory-for-running-ef-core-queries-in-parallel/)
- [Why EF Core forbids concurrent reads on one DbContext, even with AsNoTracking](/2026/11/why-does-ef-core-forbid-concurrent-reads-on-one-dbcontext-even-with-asnotracking/)
- [What an EF Core interceptor is and when you need one](/2026/09/what-is-an-ef-core-interceptor-and-when-do-i-need-one/)
- [How to log the SQL that EF Core 11 generates](/2026/07/how-to-log-the-sql-that-ef-core-11-generates/)

## Sources

- [EF Core advanced performance topics: DbContext pooling](https://learn.microsoft.com/en-us/ef/core/performance/advanced-performance-topics#dbcontext-pooling)
- [EF Core efficient querying: buffering and streaming](https://learn.microsoft.com/en-us/ef/core/performance/efficient-querying#buffering-and-streaming)
- [EF Core interceptors: connection interception](https://learn.microsoft.com/en-us/ef/core/logging-events-diagnostics/interceptors#connection-interception)
- [EF Core transactions](https://learn.microsoft.com/en-us/ef/core/saving/transactions)
- [`RelationalConnection.cs` on the EF Core release/11.0 branch](https://github.com/dotnet/efcore/blob/release/11.0/src/EFCore.Relational/Storage/RelationalConnection.cs)
- [Microsoft.Data.Sqlite connection strings: Pooling](https://learn.microsoft.com/en-us/dotnet/standard/data/sqlite/connection-strings#pooling)
- [SQL Server connection pooling (ADO.NET)](https://learn.microsoft.com/en-us/sql/connect/ado-net/sql-server-connection-pooling)
- [Stack Overflow: How does Entity Framework Core 9 manage database connections?](https://stackoverflow.com/questions/79660453)
