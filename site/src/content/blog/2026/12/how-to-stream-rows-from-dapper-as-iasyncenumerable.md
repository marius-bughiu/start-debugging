---
title: "How to stream rows from Dapper as IAsyncEnumerable<T> and pair each row with the previous one without loading 100k rows into memory"
description: "Use Dapper's QueryUnbufferedAsync<T> on a DbConnection to get an IAsyncEnumerable<T>, pair rows with a small async iterator or Ix.Async Scan, and finish with LastAsync instead of ToListAsync. Measured on .NET 11.0.0 with Dapper 2.1.100 and Microsoft.Data.Sqlite 11.0.1 over 100,000 rows, plus the buffered: false trap on SQLite."
pubDate: 2026-12-20
tags:
  - "dotnet-11"
  - "csharp"
  - "dapper"
  - "iasyncenumerable"
  - "performance"
---

Call `connection.QueryUnbufferedAsync<T>(sql, param)` (Dapper 2.0.138+, .NET 5+, on a `DbConnection`). It returns an `IAsyncEnumerable<T>` that reads one row per `ReadAsync`, so a running pairing (each row with the one before it) written as a small `async` iterator, or `AsyncEnumerableEx.Scan` from System.Interactive.Async, keeps only the current and previous row alive. Finish the pipeline with `LastAsync()` or `await foreach`, not `ToListAsync()`: in the test below on .NET 11.0.0, streaming 100,000 rows and keeping only the last pair left 0.2 MB live on the heap, while buffering left 9.5 MB live and 2.7 MB on the Large Object Heap. If all you want is the oldest pair, `ORDER BY ... ASC LIMIT 2` beats all of it.

The question this answers comes from [a recent Stack Overflow thread](https://stackoverflow.com/questions/80022778): a `schedule_items` table with up to 100k rows per user, read newest first through Dapper as an `IAsyncEnumerable<ScheduleItem>`, then folded with `Scan` so each item gets an end time equal to the start of the next one. The asker wanted to know two things: does reading the least recent entry load the whole list, and what does loading it all actually cost? Both have measurable answers.

## What QueryUnbufferedAsync actually does

Dapper has three ways to run a query asynchronously, and they differ in when rows leave the data reader:

- `QueryAsync<T>(sql, param)` is buffered. Dapper reads every row into a `List<T>` before the `Task` completes, then closes the reader. You see row 1 only after row 100,000 has been materialized.
- `QueryAsync<T>(new CommandDefinition(..., flags: CommandFlags.None))` (the old `buffered: false`) hands back a synchronous `IEnumerable<T>` over an open reader. Enumeration calls the synchronous `Read()`, not `ReadAsync()`.
- `QueryUnbufferedAsync<T>(sql, param)` returns an `IAsyncEnumerable<T>`. The [Dapper release notes](https://github.com/DapperLib/Dapper/blob/main/docs/index.md) list it under 2.0.138 (PR #1912, ".NET 5 and later"), with the non-generic `dynamic` overload added in 2.0.143.

The implementation in [`SqlMapper.Async.cs`](https://github.com/DapperLib/Dapper/blob/main/Dapper/SqlMapper.Async.cs) is a plain `async IAsyncEnumerable<T>` iterator. Nothing runs when you call the method. On the first `MoveNextAsync` it opens the connection if it was closed, executes the reader with `CommandBehavior.SequentialAccess | CommandBehavior.SingleResult`, then loops `while (await reader.ReadAsync(cancel))` and `yield return`s one mapped object per row. Its `finally` block cancels the command if the reader was not fully consumed, disposes the reader, and closes the connection only if Dapper opened it.

Two consequences follow straight from that code. The extension is declared on `DbConnection`, not `IDbConnection`, so a repository that stores an `IDbConnection` needs a cast or a concrete type. And because the method is an iterator, every enumeration of the returned sequence runs the SQL again.

## A 100k-row repro with SQLite

The test project targets `net11.0` and references three packages:

```xml
<!-- .NET 11.0.0 (SDK 11.0.100), macOS 27.0.1 arm64 -->
<ItemGroup>
  <PackageReference Include="Dapper" Version="2.1.100" />
  <PackageReference Include="Microsoft.Data.Sqlite" Version="11.0.1" />
  <PackageReference Include="System.Interactive.Async" Version="7.0.1" />
</ItemGroup>
```

The seed step mirrors the question's table: 100,000 rows for one user, five minutes apart, with an index on `(user, timestamp)`:

```csharp
// .NET 11.0.0, C# 14, Dapper 2.1.100, Microsoft.Data.Sqlite 11.0.1
using var c = new SqliteConnection("Data Source=schedule.db");
c.Open();
c.Execute("""CREATE TABLE schedule_items (id INTEGER PRIMARY KEY, "user" INTEGER NOT NULL, "timestamp" TEXT NOT NULL)""");
c.Execute("""CREATE INDEX ix_user_ts ON schedule_items ("user", "timestamp")""");
using var tx = c.BeginTransaction();
var start = new DateTime(2026, 1, 1, 0, 0, 0);
var rows = Enumerable.Range(0, 100_000).Select(i => new { user = 1, ts = start.AddMinutes(i * 5) });
c.Execute("""INSERT INTO schedule_items ("user", "timestamp") VALUES (@user, @ts)""", rows, tx);
tx.Commit();

public sealed class ScheduleItem
{
    public long Id { get; set; }
    public long User { get; set; }
    public DateTime Timestamp { get; set; }
}

// Item started at Item.Timestamp and ended when the next (more recent) item started.
public sealed record ScheduleEntry(ScheduleItem? Item, DateTime? End);
```

The query reads newest first, exactly like the question:

```csharp
const string Sql = """
    SELECT id AS Id, "user" AS User, "timestamp" AS Timestamp
    FROM schedule_items WHERE "user" = @user ORDER BY "timestamp" DESC
    """;
```

## Pairing each row with the previous one, without a buffer

`System.Linq.AsyncEnumerable`, which ships in the .NET 10 and .NET 11 shared framework, has `LastAsync`, `ToListAsync`, `Select`, `Where` and the rest, but no `Scan`. A reflection check on .NET 11.0.0 confirms it: `typeof(System.Linq.AsyncEnumerable).GetMethods().Any(m => m.Name == "Scan")` is `false`. You have two options.

The first is a five-line iterator. Because rows arrive newest first, each item's end time is the start time of the item yielded just before it:

```csharp
// .NET 11.0.0, C# 14
using System.Runtime.CompilerServices;

public static class ScheduleStreaming
{
    public static async IAsyncEnumerable<ScheduleEntry> WithEndTimes(
        this IAsyncEnumerable<ScheduleItem> newestFirst,
        [EnumeratorCancellation] CancellationToken ct = default)
    {
        DateTime? end = null;
        await foreach (var item in newestFirst.WithCancellation(ct).ConfigureAwait(false))
        {
            yield return new ScheduleEntry(item, end);
            end = item.Timestamp;
        }
    }
}
```

The only state it holds is one `DateTime?`. Every `ScheduleItem` and `ScheduleEntry` becomes garbage as soon as the consumer moves past it.

The second is `Scan` from [System.Interactive.Async](https://www.nuget.org/packages/System.Interactive.Async) (Ix.Async), which lives on the `AsyncEnumerableEx` class. Version 7.0.1 compiled cleanly next to the in-box `System.Linq.AsyncEnumerable` in this project. The package to avoid is the older `System.Linq.Async` 6.x: Microsoft's [.NET 10 breaking change note](https://learn.microsoft.com/en-us/dotnet/core/compatibility/core-libraries/10.0/asyncenumerable) says to remove it or move to 7.0.0, because its `AsyncEnumerable` class collides with the framework's.

```csharp
// .NET 11.0.0, System.Interactive.Async 7.0.1
var oldest = await AsyncEnumerableEx.Scan(
        conn.QueryUnbufferedAsync<ScheduleItem>(Sql, new { user = 1 }),
        new ScheduleEntry(null, null),
        (last, item) => new ScheduleEntry(item, last.Item?.Timestamp))
    .LastAsync();
```

`Scan` emits the accumulator after every element and does not emit the seed, so there is no extra leading entry to `Skip(1)` (one of the existing answers suggests `Skip(1)`; that only applies to MoreLINQ's synchronous `Scan`, which does emit the seed).

Consuming either version is one line:

```csharp
// .NET 11.0.0, Dapper 2.1.100
await using var conn = new SqliteConnection("Data Source=schedule.db");
ScheduleEntry oldest = await conn
    .QueryUnbufferedAsync<ScheduleItem>(Sql, new { user = 1 })
    .WithEndTimes()
    .LastAsync();
```

`LastAsync` enumerates everything but keeps only the most recent element in a local. So yes, reading the least recent entry walks all 100,000 rows, but it does not retain them.

## Measured: buffered vs streamed vs ToListAsync

Each approach ran in its own process, three times, after a warm-up query so Dapper's IL generation and SQLite page loads were not counted. Allocation is `GC.GetTotalAllocatedBytes(true)` across the query; "live after" is `GC.GetTotalMemory(forceFullCollection: true)` with the result still referenced; LOH is `GC.GetGCMemoryInfo().GenerationInfo[3].SizeAfterBytes`; peak RSS is the "maximum resident set size" from `/usr/bin/time -l`. Workstation, non-concurrent GC. Numbers were identical across runs except for time, which is shown as the range.

| Approach (100,000 rows) | Time | Allocated | Live after | LOH | Peak RSS |
| --- | --- | --- | --- | --- | --- |
| `QueryAsync<T>` (buffered) + `List<ScheduleEntry>` | 79-93 ms | 23.4 MB | 9.5 MB | 2,702 KB | 104 MB |
| `QueryUnbufferedAsync` + `WithEndTimes` + `LastAsync` | 92-97 ms | 20.6 MB | 0.2 MB | 0 KB | 86 MB |
| `QueryUnbufferedAsync` + Ix `Scan` + `LastAsync` | 90-99 ms | 20.6 MB | 0.2 MB | 0 KB | 86 MB |
| `QueryUnbufferedAsync` + `WithEndTimes` + `ToListAsync` | 86-90 ms | 22.6 MB | 8.8 MB | 1,920 KB | 100 MB |
| `ORDER BY "timestamp" ASC LIMIT 2` | 0 ms | under 0.1 MB | 0.2 MB | 0 KB | 76 MB |

Reading the table:

- Total allocation barely moves. Every approach creates 100,000 `ScheduleItem` objects and 100,000 `ScheduleEntry` records (about 216 bytes per row in total here, including the timestamp strings SQLite hands back). Streaming does not allocate less; it lets the GC reclaim what it allocates. Both streamed runs finished with two Gen0 collections and no Gen1 or Gen2.
- What streaming changes is retention. With `LastAsync`, 0.2 MB is live at the end, and the process peaked 10 MB above the `LIMIT 2` baseline. Buffering peaked 28 MB above it.
- `ToListAsync()` gives the savings right back. A `List<T>` of 100,000 references needs an 800 KB backing array, well over the 85,000-byte [Large Object Heap threshold](https://learn.microsoft.com/en-us/dotnet/standard/garbage-collection/large-object-heap), and growth by doubling leaves several of those behind until a Gen2 collection. The buffered case has two big arrays (Dapper's internal list plus the entries list), hence 2.7 MB of LOH.
- Streaming was about 10% slower in wall time against a local SQLite file, which is the cost of an async state machine step per row. Against a database across a network, the trade usually flips, because the first row is available to your code while the server is still sending the rest. These timings are a single machine and a file database; do not read them as a throughput benchmark.

The last row is the real lesson for the "oldest entry" case: if you need one pair, ask the database for two rows. The index on `(user, timestamp)` makes it an index seek, and nothing scales with the user's history.

```csharp
// .NET 11.0.0, Dapper 2.1.100
var two = (await conn.QueryAsync<ScheduleItem>("""
    SELECT id AS Id, "user" AS User, "timestamp" AS Timestamp
    FROM schedule_items WHERE "user" = @user ORDER BY "timestamp" ASC LIMIT 2
    """, new { user = 1 })).AsList();
var oldest = new ScheduleEntry(two[0], two.Count > 1 ? two[1].Timestamp : null);
```

On SQL Server that is `SELECT TOP (2) ... ORDER BY [timestamp] ASC`; on PostgreSQL, `LIMIT 2` as above.

## What keeps the connection open while you enumerate

A streamed query holds a data reader, and a data reader holds a connection. A `StateChange` handler on a connection passed in closed shows exactly when:

```csharp
// .NET 11.0.0, Dapper 2.1.100, Microsoft.Data.Sqlite 11.0.1
await using var conn = new SqliteConnection("Data Source=schedule.db"); // closed
conn.StateChange += (_, e) => Console.WriteLine($"  StateChange: {e.OriginalState} -> {e.CurrentState}");

var seq = conn.QueryUnbufferedAsync<ScheduleItem>(Sql, new { user = 1 });
Console.WriteLine($"  state after call: {conn.State}");

int n = 0;
await foreach (var item in seq)
{
    if (n == 0) Console.WriteLine($"  state inside loop: {conn.State}");
    if (++n == 3) break;
}
Console.WriteLine($"  state after break: {conn.State}");

Console.WriteLine($"  count 1: {await seq.CountAsync()}");
Console.WriteLine($"  count 2: {await seq.CountAsync()}");
```

Output:

```text
  state after call: Closed
  StateChange: Closed -> Open
  state inside loop: Open
  StateChange: Open -> Closed
  state after break: Closed
  StateChange: Closed -> Open
  StateChange: Open -> Closed
  count 1: 100000
  StateChange: Closed -> Open
  StateChange: Open -> Closed
  count 2: 100000
```

Three rules come out of that:

1. **The connection is open for as long as you are inside the loop.** If the loop body calls an HTTP API or awaits a slow write per row, the database connection (and the pooled slot behind it) is held for the whole run. Dapper's README makes the same point in favour of buffering: reading everything up front minimizes shared locks and database network time. Do the slow per-row work after the fold, or in batches.
2. **Breaking early is safe.** `break`, `FirstAsync`, `Take(n)` and exceptions all dispose the enumerator, which runs Dapper's `finally`: it calls `cmd.Cancel()` on the unfinished reader, disposes it, and closes the connection if Dapper opened it.
3. **Each enumeration is a new query.** `seq` above hit the database twice. Do not call `CountAsync()` and then `await foreach` over the same sequence and expect one round trip.

If you open the connection yourself, Dapper leaves it open after the loop. On SQLite you can even run a second command on the same connection inside the loop (the test above did, and `SELECT count(*)` returned 100,000). SQL Server is different: without `MultipleActiveResultSets=True` in the connection string, SqlClient allows one open reader per connection, as described in [Microsoft's MARS documentation](https://learn.microsoft.com/en-us/sql/connect/ado-net/sql/enable-multiple-active-result-sets). That case was not run for this post; the safe pattern on any provider is a second connection for nested queries.

## The buffered: false trap on Microsoft.Data.Sqlite 11

The older way to stream with Dapper is `QueryAsync` with `CommandFlags.None`. On Microsoft.Data.Sqlite 11.0.1 it fails on the very first row, with the connection closed or already open:

```csharp
// .NET 11.0.0, Dapper 2.1.100, Microsoft.Data.Sqlite 11.0.1
var cmd = new CommandDefinition(Sql, new { user = 1 }, flags: CommandFlags.None);
foreach (var it in await conn.QueryAsync<ScheduleItem>(cmd)) { /* ... */ }
// System.InvalidOperationException: Invalid attempt to call Read when reader is closed.
//    at Microsoft.Data.Sqlite.SqliteDataReader.Read()
//    at Dapper.SqlMapper.ExecuteReaderSync[T](DbDataReader reader, ...)+MoveNext()
```

Dapper's unbuffered `QueryAsync` path declares the command with `using var cmd`, hands the open reader to a lazy `IEnumerable<T>`, and returns, which disposes the command. In Microsoft.Data.Sqlite up to 11.x, disposing a `SqliteCommand` also disposes its open reader. According to the fix's description, SqlClient, Npgsql and System.Data.SQLite keep the reader usable in that situation, which is why this pattern looks fine elsewhere. The behavior is tracked as [dotnet/efcore#39336](https://github.com/dotnet/efcore/issues/39336) and changed by [PR #39337](https://github.com/dotnet/efcore/pull/39337), which is milestoned for 12.0-preview1, so 11.0.x packages still throw.

`QueryUnbufferedAsync` does not have the problem, because the command's `using` scope lives inside the iterator and only ends when enumeration does. That makes it the right API on every provider: async reads, cancellation support, and no early dispose.

## Cancellation and ToBlockingEnumerable

`QueryUnbufferedAsync` has no `CancellationToken` parameter. The Dapper source comments that cancellation is expressed through `WithCancellation` on the iterator: the inner iterator takes an `[EnumeratorCancellation] CancellationToken` and passes it to `TryOpenAsync`, `ExecuteReaderAsync` and every `ReadAsync`. So pass your token at the point of enumeration:

```csharp
// .NET 11.0.0, Dapper 2.1.100
await foreach (var entry in conn.QueryUnbufferedAsync<ScheduleItem>(Sql, new { user })
                   .WithEndTimes()
                   .WithCancellation(ct))
{
    // ...
}
```

Because `WithEndTimes` also has an `[EnumeratorCancellation]` parameter and forwards it with `WithCancellation(ct)`, the token flows down to Dapper's reads. If you write your own iterator and forget that attribute, the token stops at your layer. The [CancellationToken propagation guide](/2026/07/how-to-propagate-a-cancellationtoken-through-async-methods-in-dotnet-11/) covers the same pattern for ordinary async methods.

If a caller needs a synchronous `IEnumerable<T>`, `ToBlockingEnumerable()` (in `System.Threading.Tasks.TaskAsyncEnumerableExtensions` since .NET 7) keeps the streaming behavior but blocks a thread per `MoveNext`. It is fine in a console tool and a bad idea on an ASP.NET Core request thread.

## Choosing the right shape

- One or two rows from the end of the history: push it into SQL with `ORDER BY ... LIMIT`/`TOP`.
- A fold over the whole history (totals, durations, the latest gap, a running pairing): `QueryUnbufferedAsync` plus an iterator or `Scan`, finished with `LastAsync`, `AggregateAsync` or `await foreach`.
- The whole result needed in memory anyway (you will sort it, index it, or send it as one payload): plain buffered `QueryAsync<T>`. It is simpler, it releases the connection sooner, and at 100k rows the 10 MB it retains is rarely the problem.
- Never: `QueryUnbufferedAsync(...).ToListAsync()`. It holds the connection like a stream and the memory like a buffer.

If you are weighing Dapper against EF Core for this kind of read, [EF Core's own IAsyncEnumerable streaming](/2026/04/how-to-use-iasyncenumerable-with-ef-core-11/) behaves the same way with `AsAsyncEnumerable()`, and [the compiled query vs raw SQL vs Dapper comparison](/2026/05/ef-core-compiled-queries-vs-raw-sql-vs-dapper/) covers per-query overhead. For the interface background, [IEnumerable vs IAsyncEnumerable vs IQueryable](/2026/05/ienumerable-vs-iasyncenumerable-vs-iqueryable-in-csharp/) and [what IAsyncEnumerable is and when to use it](/2026/06/what-is-iasyncenumerable-and-when-should-i-use-it/) explain why the state machine per row costs what it costs. And if the real table lives in SQL Server, check that your `@user` parameter type matches the column before tuning anything else: [Dapper's nvarchar implicit conversion](/2026/04/dapper-nvarchar-implicit-conversion-kills-sql-server-indexes/) can turn the index seek into a scan.

## Sources

- [Dapper `SqlMapper.Async.cs`](https://github.com/DapperLib/Dapper/blob/main/Dapper/SqlMapper.Async.cs): `QueryUnbufferedAsync` and the unbuffered `QueryAsync` path.
- [Dapper release notes](https://github.com/DapperLib/Dapper/blob/main/docs/index.md): `QueryUnbufferedAsync<T>` in 2.0.138, non-generic overload in 2.0.143.
- [dotnet/efcore#39336](https://github.com/dotnet/efcore/issues/39336) and [PR #39337](https://github.com/dotnet/efcore/pull/39337): `SqliteDataReader` closed when its command is disposed.
- [System.Linq.AsyncEnumerable in .NET 10](https://learn.microsoft.com/en-us/dotnet/core/compatibility/core-libraries/10.0/asyncenumerable) and the [`AsyncEnumerable` API reference](https://learn.microsoft.com/en-us/dotnet/api/system.linq.asyncenumerable).
- [The Large Object Heap on Windows systems](https://learn.microsoft.com/en-us/dotnet/standard/garbage-collection/large-object-heap).
- [Enable Multiple Active Result Sets (MARS)](https://learn.microsoft.com/en-us/sql/connect/ado-net/sql/enable-multiple-active-result-sets).
- [Stack Overflow: IAsyncEnumerable scan over long list](https://stackoverflow.com/questions/80022778).
