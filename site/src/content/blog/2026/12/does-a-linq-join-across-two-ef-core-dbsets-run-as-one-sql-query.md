---
title: "Does a LINQ join across two EF Core DbSets run as one SQL query?"
description: "Yes: a join, cross join, LeftJoin, Any subquery or Concat across two DbSets in one LINQ query becomes one SQL statement. Measured on EF Core 11.0.1 with a command interceptor: which query shapes send one command, which send two, and which throw."
pubDate: 2026-12-19
tags:
  - "ef-core"
  - "ef-core-11"
  - "linq"
  - "dotnet-11"
  - "csharp"
---

Yes. When both `DbSet`s belong to the same `DbContext` instance and the whole expression stays `IQueryable` until you call `ToList()`, `First()` or `foreach`, EF Core translates it into a single SQL statement: `join` becomes `INNER JOIN`, `from ... from ... where` becomes `CROSS JOIN ... WHERE`, `LeftJoin` and `GroupJoin`/`DefaultIfEmpty` become `LEFT JOIN`, `Any` becomes `EXISTS`, and `Concat` becomes `UNION ALL`. You get two round-trips only when something in the middle leaves `IQueryable` (a `ToList()`, `AsEnumerable()`, or an `IEnumerable<T>` variable), and you get an exception, not two queries, when you mix two context instances or join against an in-memory list of objects.

Everything below was measured on .NET 11.0.0 (SDK 11.0.100) with `Microsoft.EntityFrameworkCore.Sqlite` 11.0.1, on macOS 27.0.1, Apple M4. Each query shape ran through a `DbCommandInterceptor` that counts every `DbCommand` EF Core sends, so "one query" below means "the interceptor saw exactly one command", not "the docs say so". The question comes from [Stack Overflow](https://stackoverflow.com/questions/79995166), where the answers say "yes, one statement" and "turn on logging and look". This post does the looking, for the shapes people actually write, including the ones that quietly split.

## Why it is one query: the join is part of the expression tree

`db.Foos` is not a collection. It is an `IQueryable<Foo>` whose `Expression` is a root node meaning "the Foos table". When you write a `join` in query syntax, the C# compiler rewrites it to `Queryable.Join(db.Foos, db.Bars, keySelector, keySelector, resultSelector)`. Because `db.Foos` is an `IQueryable<T>`, overload resolution picks `Queryable.Join`, not `Enumerable.Join`, and `Queryable.Join` does not run anything. It wraps both sources, `db.Bars` included, into a bigger expression tree:

```text
Join(
  outer: EntityQueryRoot<Foo>,
  inner: EntityQueryRoot<Bar>,
  outerKey: f => f.BarId,
  innerKey: b => b.Id,
  result: (f, b) => new { Foo = f, Bar = b })
```

When you finally enumerate, EF Core hands that whole tree to its query pipeline, which sees two table roots and a join operator and emits one `SELECT ... FROM Foos INNER JOIN Bars`. The second `DbSet` is never "called" on its own. That is the part the Stack Overflow asker was worried about: unlike `Where` or `OrderBy`, the join brings in a second source, but that source is also just an expression node, not a pending database call.

The same reasoning tells you when it stops being one query: as soon as one side of the operator is an `IEnumerable<T>` instead of an `IQueryable<T>`, the compiler picks the `Enumerable` overload, and from that point the operator runs in your process on whatever has already been fetched.

## The repro: entities with no navigation properties

The asker explicitly wanted the case without navigation properties, so the model has none. `Foo.BarId` is a plain string column, and there is no relationship configured.

```csharp
// .NET 11, C# 15, EF Core 11.0.1, Microsoft.EntityFrameworkCore.Sqlite 11.0.1
using System.Data.Common;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;

public class Foo { public string Id { get; set; } = ""; public string BarId { get; set; } = ""; }
public class Bar { public string Id { get; set; } = ""; public string Name { get; set; } = ""; }

public class AppDb(CommandCounter counter) : DbContext
{
    public DbSet<Foo> Foos => Set<Foo>();
    public DbSet<Bar> Bars => Set<Bar>();
    protected override void OnConfiguring(DbContextOptionsBuilder o) =>
        o.UseSqlite("Data Source=join.db").AddInterceptors(counter);
}

// Counts every reader command EF Core executes and keeps its SQL.
public class CommandCounter : DbCommandInterceptor
{
    public int Count;
    public List<string> Sql = new();
    public void Reset() { Count = 0; Sql.Clear(); }

    public override InterceptionResult<DbDataReader> ReaderExecuting(
        DbCommand c, CommandEventData e, InterceptionResult<DbDataReader> r)
    {
        Count++;
        Sql.Add(c.CommandText);
        return r;
    }
}
```

The seed data is two `Bar` rows (`b1`, `b2`) and three `Foo` rows, one of which points at a `BarId` that does not exist, so inner and left joins return different row counts. Each shape runs inside a small helper that resets the counter, executes the query, and prints the count and the SQL. The full `Program.cs` is the code from this post plus the seed and the helper; the project file is a plain console app targeting `net11.0` with the one SQLite package reference.

## Shapes that send exactly one command

### Query syntax join (the asker's query)

```csharp
// .NET 11, EF Core 11.0.1
var rows = (from f in db.Foos
            join b in db.Bars on f.BarId equals b.Id
            select new { Foo = f, Bar = b }).ToList();
```

```sql
-- commands sent: 1
SELECT "f"."Id", "f"."BarId", "b"."Id", "b"."Name"
FROM "Foos" AS "f"
INNER JOIN "Bars" AS "b" ON "f"."BarId" = "b"."Id"
```

The method-syntax form, `db.Foos.Join(db.Bars, f => f.BarId, b => b.Id, (f, b) => new { f.Id, b.Name })`, produces the same `INNER JOIN`, only with a narrower column list because the projection asks for two columns. Projecting only what you need is the main thing that changes the SQL; query syntax versus method syntax changes nothing.

### Cross join with a filter

```csharp
// .NET 11, EF Core 11.0.1
var rows = (from f in db.Foos
            from b in db.Bars
            where f.BarId == b.Id
            select new { f.Id, b.Name }).ToList();
```

```sql
-- commands sent: 1
SELECT "f"."Id", "b"."Name"
FROM "Foos" AS "f"
CROSS JOIN "Bars" AS "b"
WHERE "f"."BarId" = "b"."Id"
```

EF Core 11 does not rewrite this into an `INNER JOIN`; it emits a literal `CROSS JOIN` with a `WHERE`. Every mainstream optimizer (SQLite, SQL Server, PostgreSQL) treats the two forms the same, so the plan is equivalent, but if you read SQL logs for a living, `join ... on ... equals` produces the shape you expect to see.

### Left joins: `LeftJoin` and the old GroupJoin pattern

.NET 10 added a `LeftJoin` operator to LINQ, and EF Core 10 and later [translate it directly](https://learn.microsoft.com/en-us/ef/core/what-is-new/ef-core-10.0/whatsnew#support-for-the-net-10-leftjoin-and-rightjoin-operators):

```csharp
// .NET 11, EF Core 11.0.1
var rows = db.Foos
    .LeftJoin(db.Bars, f => f.BarId, b => b.Id,
              (f, b) => new { f.Id, Name = b == null ? null : b.Name })
    .ToList();
```

```sql
-- commands sent: 1 (3 rows, including the Foo with a dangling BarId)
SELECT "f"."Id", "b"."Name"
FROM "Foos" AS "f"
LEFT JOIN "Bars" AS "b" ON "f"."BarId" = "b"."Id"
```

The pre-.NET 10 spelling, `join b in db.Bars on f.BarId equals b.Id into bs from b in bs.DefaultIfEmpty()`, produced byte-for-byte the same SQL in this test. Use whichever your target framework has; there is no performance reason to keep the old pattern on .NET 10 or 11.

### A correlated `Any` and a composed `IQueryable` variable

People often split a query into two variables for readability and then wonder whether that costs a round-trip. It does not, as long as the variable is typed `IQueryable<T>`:

```csharp
// .NET 11, EF Core 11.0.1
IQueryable<string> barIds = db.Bars.Where(b => b.Name != "zzz").Select(b => b.Id);
var foos = db.Foos.Where(f => barIds.Contains(f.BarId)).ToList();
```

```sql
-- commands sent: 1
SELECT "f"."Id", "f"."BarId"
FROM "Foos" AS "f"
WHERE "f"."BarId" IN (
    SELECT "b"."Id"
    FROM "Bars" AS "b"
    WHERE "b"."Name" <> 'zzz'
)
```

`barIds` was never executed. It was captured in the second query's expression tree and inlined as a subquery. A correlated `db.Foos.Where(f => db.Bars.Any(b => b.Id == f.BarId))` likewise turned into a single `WHERE EXISTS (SELECT 1 FROM "Bars" ...)`.

### `Concat` across two DbSets

```csharp
// .NET 11, EF Core 11.0.1
var ids = db.Foos.Select(f => f.Id).Concat(db.Bars.Select(b => b.Id)).ToList();
```

```sql
-- commands sent: 1
SELECT "f"."Id"
FROM "Foos" AS "f"
UNION ALL
SELECT "b"."Id"
FROM "Bars" AS "b"
```

Set operations across tables are fine as long as both sides project to the same shape. `Union` gives `UNION`, `Concat` gives `UNION ALL`.

## Shapes that send two commands

### A `ToList()` in the middle

```csharp
// .NET 11, EF Core 11.0.1
List<string> barIds = db.Bars.Select(b => b.Id).ToList();     // command 1
var foos = db.Foos.Where(f => barIds.Contains(f.BarId)).ToList(); // command 2
```

```sql
-- commands sent: 2
SELECT "b"."Id"
FROM "Bars" AS "b"

SELECT "f"."Id", "f"."BarId"
FROM "Foos" AS "f"
WHERE "f"."BarId" IN (@barIds1, @barIds2)
```

The only difference from the composed version above is `ToList()` and the variable's type. The first query materializes, and the second one receives the IDs as a parameterized collection. Note the `@barIds1, @barIds2` shape: since EF Core 10 the [default translation for parameterized collections](https://learn.microsoft.com/en-us/ef/core/what-is-new/ef-core-10.0/whatsnew#improved-translation-for-parameterized-collection) is one scalar parameter per element, which means a list with 40,000 IDs becomes 40,000 parameters. In this test that is exactly what happened: with 40,000 IDs in the list, EF Core 11.0.1 emitted `IN (@ids1, @ids2, ...)` with one parameter per ID and SQLite rejected the command with `SQLite Error 1: 'too many SQL variables'` (SQLite's default limit is 32,766). SQL Server's documented [limit is 2,100 parameters per request](https://learn.microsoft.com/en-us/sql/sql-server/maximum-capacity-specifications-for-sql-server), so there the ceiling is much lower. A "harmless" refactor from one `IQueryable` to a materialized list can therefore turn a working query into a runtime failure once the data grows. Keeping it as one `IQueryable` avoids both the round-trip and the parameter explosion; if you must pass a big list, `UseParameterizedCollectionMode` lets you pick the JSON-array translation instead.

### `AsEnumerable()` before the join

```csharp
// .NET 11, EF Core 11.0.1
var rows = db.Foos.AsEnumerable()
    .Join(db.Bars, f => f.BarId, b => b.Id, (f, b) => new { f.Id, b.Name })
    .ToList();
```

```sql
-- commands sent: 2
SELECT "f"."Id", "f"."BarId"
FROM "Foos" AS "f"

SELECT "b"."Id", "b"."Name"
FROM "Bars" AS "b"
```

This is the dangerous one, because it compiles, it returns the right rows, and nothing warns you. `AsEnumerable()` turns the outer source into an `IEnumerable<Foo>`, so the compiler binds `Enumerable.Join`. `db.Bars` is still an `IQueryable<Bar>`, but `Enumerable.Join` only sees it as an `IEnumerable<Bar>` and enumerates it, which runs `SELECT * FROM Bars` with no filter. Both tables come over the wire in full and the hash join happens in your process. The same thing happens if a repository method returns `IEnumerable<Foo>` instead of `IQueryable<Foo>` and the caller joins on the result: the signature, not the call site, decides where the join runs.

Fetching both tables explicitly with two `ToList()` calls and joining the lists in memory gives exactly the same two commands. Sometimes that is what you want (small lookup tables, cached reference data), but it should be a decision, not an accident.

## Shapes that throw instead of splitting

### Two DbContext instances in one query

```csharp
// .NET 11, EF Core 11.0.1
using var other = new AppDb(counter);
var rows = db.Foos.Join(other.Bars, f => f.BarId, b => b.Id,
                        (f, b) => new { f.Id, b.Name }).ToList();
```

```text
InvalidOperationException: Cannot use multiple context instances within a single
query execution. Ensure the query uses a single context instance.
commands sent: 0
```

EF Core does not fall back to two queries here, even though both contexts point at the same database file. If you need to combine data from two contexts (for example two databases), materialize each side yourself and join in memory, or use a database-level feature such as a linked server or a view.

### Joining against a local list of objects

```csharp
// .NET 11, EF Core 11.0.1
var local = new List<Bar> { new() { Id = "b1", Name = "x" } };
var rows = db.Foos.Join(local, f => f.BarId, b => b.Id,
                        (f, b) => new { f.Id, b.Name }).ToList();
```

```text
InvalidOperationException: The LINQ expression 'DbSet<Foo>()
    .Join(
        inner: @p, ...' could not be translated. Either rewrite the query in a form
that can be translated, or switch to client evaluation explicitly by inserting a
call to 'AsEnumerable', 'AsAsyncEnumerable', 'ToList', or 'ToListAsync'.
```

EF Core can send a list of primitives (strings, ints, GUIDs) as a parameterized collection, which is what made the `Contains` query above work. It cannot send a list of entity objects. Project the local list down to its keys and use `Contains`, or see the full set of rewrites in [the "LINQ expression could not be translated" guide](/2026/07/fix-the-linq-expression-could-not-be-translated-in-ef-core-11/).

## The tuple return type in the original question does not compile

The asker's method signature returns `IQueryable<(Foo foo, Bar bar)>` but selects an anonymous type, which is a type mismatch. The natural fix, `select (f, b)`, fails too:

```text
error CS8143: An expression tree may not contain a tuple literal.
```

C# still does not allow tuple literals inside expression trees, and `Queryable` lambdas are expression trees. Two workarounds compile and still produce one query. Calling `ValueTuple.Create(f, b)` in the final projection works, because EF Core evaluates the final `Select` on the client after reading the row:

```csharp
// .NET 11, EF Core 11.0.1
public IQueryable<(Foo foo, Bar bar)> FooBarQuery() =>
    db.Foos.Join(db.Bars, f => f.BarId, b => b.Id, (f, b) => ValueTuple.Create(f, b));
```

```sql
-- commands sent: 1
SELECT "f"."Id", "f"."BarId", "b"."Id", "b"."Name"
FROM "Foos" AS "f"
INNER JOIN "Bars" AS "b" ON "f"."BarId" = "b"."Id"
```

The catch is that a caller who composes further on that tuple fails. `.Where(t => t.Item1.Id == "f1")` on the query above threw "The LINQ expression ... could not be translated", because EF Core cannot see through `ValueTuple.Create` to the columns behind `Item1`. A positional record has the same problem: `new FooBar(f, b)` with `public record FooBar(Foo Foo, Bar Bar)` followed by `.Where(t => t.Foo.Id == "f1")` threw the same exception. What does compose is a class populated with an object initializer, because EF Core can map each assigned member back to its source:

```csharp
// .NET 11, EF Core 11.0.1
public class FooBar { public Foo Foo { get; set; } = null!; public Bar Bar { get; set; } = null!; }

public IQueryable<FooBar> FooBarQuery() =>
    db.Foos.Join(db.Bars, f => f.BarId, b => b.Id, (f, b) => new FooBar { Foo = f, Bar = b });

// Caller composes further; still one command:
var one = FooBarQuery().Where(t => t.Foo.Id == "f1").ToList();
```

```sql
-- commands sent: 1
SELECT "f"."Id", "f"."BarId", "b"."Id", "b"."Name"
FROM "Foos" AS "f"
INNER JOIN "Bars" AS "b" ON "f"."BarId" = "b"."Id"
WHERE "f"."Id" = 'f1'
```

So for a method that hands out an `IQueryable`, return a member-initialized class (or an anonymous type, if it stays local), and keep tuples and constructor calls for the final projection right before `ToList()`. For the tuple-returning operators coming to LINQ itself, see [the .NET 11 `FullJoin` and tuple-returning joins post](/2026/06/linq-fulljoin-tuple-returning-joins-dotnet-11-preview-5/).

## How to check any query yourself

You do not need an interceptor for day-to-day checks. Two built-in tools answer "how many statements and what SQL":

```csharp
// .NET 11, EF Core 11.0.1
// 1. Print the SQL for a query without executing it.
var q = from f in db.Foos join b in db.Bars on f.BarId equals b.Id select new { Foo = f, Bar = b };
Console.WriteLine(q.ToQueryString());

// 2. Log every command actually executed.
optionsBuilder.LogTo(Console.WriteLine, [RelationalEventId.CommandExecuted]);
```

`ToQueryString()` is good for "what SQL will this shape produce", but it only shows one statement and cannot tell you about the round-trips your code makes around it. Logging `CommandExecuted` (or the `CommandCounter` interceptor above in a test) counts what really happens, which is what catches the `AsEnumerable()` and `IEnumerable<T>`-returning-repository cases. The [EF Core SQL logging guide](/2026/07/how-to-log-the-sql-that-ef-core-11-generates/) covers the logging options in detail, and the same interceptor approach scales up to [catching N+1 queries in tests](/2026/05/how-to-detect-n-plus-1-queries-in-ef-core-11/).

## Where EF Core does send several statements on purpose

The one-LINQ-query-one-SQL-statement rule has a documented exception: [split queries](https://learn.microsoft.com/en-us/ef/core/querying/single-split-queries). With `AsSplitQuery()` (or `UseQuerySplittingBehavior(QuerySplittingBehavior.SplitQuery)` globally), a query that `Include`s collection navigations runs one statement per collection to avoid a cartesian explosion. That only applies to collection includes and collection projections; a plain `join` between two `DbSet`s with no navigations has nothing to split and stays one statement. The tradeoffs are covered in [using query splitting to avoid a cartesian explosion](/2026/06/how-to-use-query-splitting-to-avoid-a-cartesian-explosion-in-ef-core-11/).

## Summary of the measured shapes

| Query shape (EF Core 11.0.1, SQLite) | Commands | SQL |
| --- | --- | --- |
| `join ... on ... equals` (query or method syntax) | 1 | `INNER JOIN` |
| `from f ... from b ... where` | 1 | `CROSS JOIN ... WHERE` |
| `LeftJoin` / `GroupJoin` + `DefaultIfEmpty` | 1 | `LEFT JOIN` |
| `Where(f => db.Bars.Any(...))` | 1 | `WHERE EXISTS (...)` |
| `IQueryable` variable + `Contains` | 1 | `IN (SELECT ...)` |
| `Concat` across DbSets | 1 | `UNION ALL` |
| `ValueTuple.Create(f, b)` in final projection | 1 | `INNER JOIN` |
| `new FooBar { Foo = f, Bar = b }` then `.Where(...)` | 1 | `INNER JOIN ... WHERE` |
| `ValueTuple.Create` or positional record, then `.Where(...)` | 0 | throws "could not be translated" |
| `ToList()` of 40,000 IDs, then `Contains` (SQLite) | 1, fails | `too many SQL variables` |
| `ToList()` first, then `Contains` | 2 | second query uses `IN (@p1, @p2, ...)` |
| `AsEnumerable()` before `Join` | 2 | two full-table `SELECT`s, client join |
| Two `ToList()` calls joined in memory | 2 | two full-table `SELECT`s |
| Two `DbContext` instances | 0 | throws `InvalidOperationException` |
| `Join` with a local `List<Bar>` | 0 | throws "could not be translated" |

So the answer to "does each `DbSet` call the database separately" is no: a `DbSet` reference inside a LINQ query is a table reference, not a call. What decides the number of round-trips is where your query stops being `IQueryable`, and that is worth checking with a command counter whenever a repository or helper method sits between the two sets.

Sources: [Stack Overflow question 79995166](https://stackoverflow.com/questions/79995166), [EF Core: how queries work](https://learn.microsoft.com/en-us/ef/core/querying/how-query-works), [EF Core 10 what's new: parameterized collections and LeftJoin](https://learn.microsoft.com/en-us/ef/core/what-is-new/ef-core-10.0/whatsnew), [EF Core single vs split queries](https://learn.microsoft.com/en-us/ef/core/querying/single-split-queries), [EF Core interceptors](https://learn.microsoft.com/en-us/ef/core/logging-events-diagnostics/interceptors), [CS8143 compiler error](https://learn.microsoft.com/en-us/dotnet/csharp/language-reference/compiler-messages/expression-tree-restrictions).
