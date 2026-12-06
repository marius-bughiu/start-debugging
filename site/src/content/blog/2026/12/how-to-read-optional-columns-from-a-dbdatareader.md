---
title: "How to read optional columns from a DbDataReader and map missing ones to null"
description: "reader[\"price\"] throws IndexOutOfRangeException when the query did not select price. Build a column-ordinal map once per reader, return -1 for missing names, and read with IsDBNull plus GetFieldValue<T>. Tested on .NET 10 with Microsoft.Data.Sqlite 11.0.0 and Dapper 2.1.100, including a BenchmarkDotNet run against per-row lookups."
pubDate: 2026-12-06
tags:
  - "csharp"
  - "dotnet"
  - "dotnet-10"
  - "ado-net"
  - "sqlite"
  - "dapper"
---

To read a column that might not be in the result set, do not call `reader["price"]` or `reader.GetOrdinal("price")` and hope: on every ADO.NET provider a missing name throws (`IndexOutOfRangeException` on SqlClient and OleDb, `ArgumentOutOfRangeException` on Microsoft.Data.Sqlite 11.0.x). Instead, once per reader, loop `0..FieldCount-1`, put `GetName(i)` into a case-insensitive `Dictionary<string, int>` with `TryAdd`, and resolve each property's ordinal to `-1` when the name is absent. Then read each row with `ordinal < 0 || reader.IsDBNull(ordinal) ? null : reader.GetFieldValue<T>(ordinal)`. Everything below was run on .NET 10.0.10 (SDK 10.0.302) on an Apple M4, with Microsoft.Data.Sqlite 11.0.0, Dapper 2.1.100 and BenchmarkDotNet 0.15.8.

Making the property nullable does not help, which is the part that surprises people. `int? DeliveryTime` only says the property can hold `null`; the exception comes from the reader, before the assignment ever runs.

## Why a missing column throws instead of returning null

A `DbDataReader` is a cursor over one result set whose shape is fixed when the command executes. The name indexer `reader[string]` is defined as `GetValue(GetOrdinal(name))`, and `GetOrdinal` has a documented contract: [IDataRecord.GetOrdinal](https://learn.microsoft.com/dotnet/api/system.data.idatarecord.getordinal) says that if the index of the named field is not found, an `IndexOutOfRangeException` is thrown. [SqlDataReader.GetOrdinal](https://learn.microsoft.com/dotnet/api/microsoft.data.sqlclient.sqldatareader.getordinal) and [OleDbDataReader.GetOrdinal](https://learn.microsoft.com/dotnet/api/system.data.oledb.oledbdatareader.getordinal) both document exactly that.

There is no "column not present" sentinel in ADO.NET. `DBNull.Value` means "the column exists and this row's value is SQL `NULL`", which is a different fact from "the query never selected this column". The reader keeps those two cases apart, so your mapping code has to as well.

This comes up whenever one mapping method serves several queries: a shared `RetrieveParts(string sql)` where some callers select `price` and some do not, a stored procedure whose result shape changed between versions, or a report query built at runtime. The [Stack Overflow question](https://stackoverflow.com/questions/79972616) this post answers is the classic shape of it: one mapper, many `SELECT` lists, `IndexOutOfRangeException` as soon as a column is left out.

## Minimal repro with Microsoft.Data.Sqlite

The repro uses an in-memory SQLite database so it runs anywhere with no server. Create a console app and add the packages:

```bash
dotnet new console -n OptionalColumns -f net10.0
cd OptionalColumns
dotnet add package Microsoft.Data.Sqlite --version 11.0.0
dotnet add package Dapper --version 2.1.100
```

```csharp
// .NET 10, C# 14, Microsoft.Data.Sqlite 11.0.0
using System.Data.Common;
using Microsoft.Data.Sqlite;

using var conn = new SqliteConnection("Data Source=:memory:");
conn.Open();
using (var cmd = conn.CreateCommand())
{
    cmd.CommandText = """
        CREATE TABLE parts(part_id TEXT, name TEXT, delivery_time INTEGER, price REAL);
        INSERT INTO parts VALUES ('p1','Bolt',3,1.25),('p2','Nut',NULL,0.5);
        """;
    cmd.ExecuteNonQuery();
}

using var c = conn.CreateCommand();
c.CommandText = "SELECT part_id, name FROM parts"; // no price
using DbDataReader r = c.ExecuteReader();
r.Read();
var price = r["price"]; // throws
```

Output on Microsoft.Data.Sqlite 11.0.0:

```text
System.ArgumentOutOfRangeException: Specified argument was out of the range of valid values. (Parameter 'name')
Actual value was price.
```

Note the exception type. SQLite's provider throws `ArgumentOutOfRangeException` in the 11.0 line, not the `IndexOutOfRangeException` the interface documents. That was fixed on the EF Core main branch in [dotnet/efcore#39353](https://github.com/dotnet/efcore/pull/39353) (merged 2026-10-22, milestone 12.0-preview1), so Microsoft.Data.Sqlite 12 throws `IndexOutOfRangeException` like SqlClient. It matters if you planned to "just catch it": `catch (IndexOutOfRangeException)` does not catch an `ArgumentOutOfRangeException`, so a try/catch probe that works against SQL Server silently fails against SQLite 11. That is one more reason not to use exceptions for this.

## The fix: a column map built once per reader

The column list is fixed for the lifetime of a result set, so resolve names to ordinals once, before the `while (reader.Read())` loop, and reuse the integers for every row.

```csharp
// .NET 10, C# 14. Works with any DbDataReader (SqlClient, Npgsql, Sqlite, OleDb, ...)
using System.Data.Common;

public sealed class ColumnMap
{
    private readonly Dictionary<string, int> _ordinals;
    private ColumnMap(Dictionary<string, int> ordinals) => _ordinals = ordinals;

    public static ColumnMap For(DbDataReader reader)
    {
        var ordinals = new Dictionary<string, int>(reader.FieldCount, StringComparer.OrdinalIgnoreCase);
        for (int i = 0; i < reader.FieldCount; i++)
            ordinals.TryAdd(reader.GetName(i), i); // first column wins on duplicate names
        return new ColumnMap(ordinals);
    }

    /// <summary>Returns the ordinal, or -1 when the result set has no such column.</summary>
    public int this[string name] => _ordinals.TryGetValue(name, out var i) ? i : -1;
}

public static class DataReaderExtensions
{
    public static T? GetOptional<T>(this DbDataReader r, int ordinal) where T : class
        => ordinal < 0 || r.IsDBNull(ordinal) ? null : r.GetFieldValue<T>(ordinal);

    public static T? GetOptionalStruct<T>(this DbDataReader r, int ordinal) where T : struct
        => ordinal < 0 || r.IsDBNull(ordinal) ? null : r.GetFieldValue<T>(ordinal);
}
```

Two extension methods instead of one is deliberate. With a single unconstrained `T?`, `T?` on a value type is just `T`, so `GetOptional<int>` would return `0` for a missing column instead of `null`. Splitting on `class` and `struct` constraints gives you real `string?` and real `int?`.

The mapper from the question then becomes:

```csharp
// .NET 10, C# 14
public record Part
{
    public string? Id { get; set; }
    public string? Name { get; set; }
    public int? DeliveryTime { get; set; }
    public decimal? Price { get; set; }
}

public static List<Part> ReadParts(DbDataReader r)
{
    var map = ColumnMap.For(r);
    int iId = map["part_id"], iName = map["name"],
        iDel = map["delivery_time"], iPrice = map["price"];

    var parts = new List<Part>();
    while (r.Read())
    {
        parts.Add(new Part
        {
            Id = r.GetOptional<string>(iId),
            Name = r.GetOptional<string>(iName),
            DeliveryTime = r.GetOptionalStruct<int>(iDel),
            Price = r.GetOptionalStruct<decimal>(iPrice),
        });
    }
    return parts;
}
```

Running it against `SELECT part_id, name FROM parts` and then against the full column list:

```text
partial: Part { Id = p1, Name = Bolt, DeliveryTime = , Price =  }
partial: Part { Id = p2, Name = Nut, DeliveryTime = , Price =  }
full:    Part { Id = p1, Name = Bolt, DeliveryTime = 3, Price = 1.25 }
full:    Part { Id = p2, Name = Nut, DeliveryTime = , Price = 0.5 }
```

The missing columns are `null`, the selected `NULL` in row 2 is `null`, and present values come through with the right .NET type.

### Why GetFieldValue<T> and not `as int?`

The accepted Stack Overflow answer reads values with `reader[i] as int?` and `reader[i] as decimal?`. That compiles and never throws, and on SQLite it returns `null` for every row. The repro prints what the provider actually hands back:

```text
field types: System.Int64, System.Double; value types: System.Int64, System.Double
as int?: null; as decimal?: null
GetInt32: 3; GetDecimal: 1.25; GetFieldValue<int?>: 3
```

Microsoft.Data.Sqlite returns `long` for `INTEGER` and `double` for `REAL` from `GetValue` (its [type mapping docs](https://learn.microsoft.com/dotnet/standard/data/sqlite/types) say object-returning APIs only ever produce the four SQLite storage types). A boxed `long` is not an `int?`, so `as` yields `null`, and your `DeliveryTime` is silently empty even when the column exists. The same trap hits SQL Server when a column is `bigint`, or `smallint` read as `int?`, or a computed column whose type differs from what you assumed.

`GetFieldValue<T>` and the typed getters (`GetInt32`, `GetDecimal`) ask the provider to convert, which is why they return `3` and `1.25` here. Use them, guarded by `IsDBNull`. Do not skip the guard: on Microsoft.Data.Sqlite, `GetFieldValue<int?>` on a `NULL` value throws `InvalidOperationException: The data is NULL at ordinal 2. This method can't be called on NULL values. Check using IsDBNull before calling.` Nullable `T` is not a free pass across providers.

(The accepted answer also has a copy-paste slip: the price branch looks up `"part_id"`. A column map with named locals like `iPrice` makes that kind of mistake easier to spot.)

## Duplicate column names break the naive dictionary

The other popular one-liner is:

```csharp
var columns = Enumerable.Range(0, reader.FieldCount).ToDictionary(i => reader.GetName(i));
```

That throws as soon as a join returns two columns with the same name, which is common with `SELECT p.*, s.*`:

```text
names: part_id,name,name
ToDictionary: ArgumentException: An item with the same key has already been added. Key: name
```

`TryAdd` in `ColumnMap.For` avoids the crash and keeps the first column. Do not assume `GetOrdinal` makes the same choice on every provider. Microsoft.Data.Sqlite 11.0.0 builds its own name cache with `cache[GetName(i)] = i`, so for duplicate names its `GetOrdinal("name")` returned `2` in the repro, the last column, not the first. The EF Core main branch has since switched that cache to `TryAdd`, so it also picks the first column. Either way, a duplicate name means the result set is ambiguous, and the real fix is an alias in SQL (`s.name AS supplier_name`).

If you need to tell duplicates apart without changing the SQL, `GetColumnSchema()` (from `System.Data.Common`, available on any reader that implements `IDbColumnSchemaGenerator`, and Microsoft.Data.Sqlite does) exposes the source table:

```csharp
// .NET 10, Microsoft.Data.Sqlite 11.0.0
using var r = Run("SELECT p.part_id, p.name, s.name FROM parts p, suppliers s");
foreach (DbColumn col in r.GetColumnSchema())
    Console.WriteLine($"{col.ColumnOrdinal} {col.ColumnName} table={col.BaseTableName} type={col.DataType}");
```

```text
0 part_id table=parts type=System.String
1 name table=parts type=System.String
2 name table=suppliers type=System.String
```

`GetColumnSchema` allocates a `DbColumn` per column and, depending on the provider, may have to gather extra metadata, so use it once per reader when you need `BaseTableName`, `AllowDBNull` or `DataType`. For a plain name-to-ordinal map, `GetName(i)` is enough and cheaper.

## Case sensitivity and name matching

SqlClient's `GetOrdinal` does a case-sensitive lookup first, then a case-insensitive one, and its documentation warns that the second pass uses culture-sensitive rules (the Turkish dotless `i` example) and is kana-width insensitive. Microsoft.Data.Sqlite does exact match first, then `StringComparison.OrdinalIgnoreCase`, and throws `InvalidOperationException` if the case-insensitive pass finds two different columns. In the repro, `GetOrdinal("PART_ID")` returned `0`.

`ColumnMap` uses `StringComparer.OrdinalIgnoreCase` for everything. That matches the forgiving behaviour most code relies on (`Part_Id` in the SQL, `part_id` in the mapper) without culture surprises. If your schema genuinely has `Name` and `name` as separate columns, switch to `StringComparer.Ordinal`.

## What Dapper does with missing and extra columns

If you are writing this mapper by hand because Dapper "would throw", it does not. Dapper maps by name and leaves properties without a matching column at their default:

```csharp
// .NET 10, Dapper 2.1.100, Microsoft.Data.Sqlite 11.0.0
using Dapper;

var partial = conn.Query<Part>("SELECT part_id AS Id, name AS Name FROM parts");
var extra   = conn.Query<Part>("SELECT part_id AS Id, name AS Name, delivery_time AS DeliveryTime, price AS Price, 42 AS Extra FROM parts");

DefaultTypeMap.MatchNamesWithUnderscores = true;
var snake = conn.Query<Part>("SELECT part_id AS id, name, delivery_time, price FROM parts");
```

```text
dapper partial:     Part { Id = p1, Name = Bolt, DeliveryTime = , Price =  }
dapper full:        Part { Id = p1, Name = Bolt, DeliveryTime = 3, Price = 1.25 }
dapper underscores: Part { Id = p1, Name = Bolt, DeliveryTime = 3, Price = 1.25 }
```

Missing columns become `null`, the unmapped `Extra` column is ignored, and `long`/`double` from SQLite are converted to `int?`/`decimal?`. Dapper resolves the column-to-member mapping once per query shape and caches the generated deserializer, which is the same "resolve ordinals once" idea as `ColumnMap`, done with IL emit. `MatchNamesWithUnderscores` is a static global setting, so set it once at startup, not per query.

The flip side is that Dapper will never tell you a column is missing. If `price` disappearing from a query is a bug rather than a feature, a hand-written map lets you fail loudly for required columns while keeping the rest optional:

```csharp
// .NET 10, C# 14: add to ColumnMap
public int Required(string name)
    => _ordinals.TryGetValue(name, out var i)
        ? i
        : throw new InvalidOperationException($"Result set has no '{name}' column.");
```

That keeps the error message about your contract instead of a bare provider exception. For mapping a [stored procedure's result set in EF Core 11](/2026/08/how-to-call-a-stored-procedure-and-map-its-results-in-ef-core-11/), the trade-off is reversed: `FromSql` insists on every mapped column and throws the error covered in [the required column was not present in the results of a FromSql operation](/2026/07/fix-the-required-column-was-not-present-in-the-results-of-a-fromsql-operation-in-ef-core-11/).

## Benchmark: cached ordinals vs per-row lookups

Two per-row alternatives show up in answers: scan `GetName(i)` for every row, or wrap `GetOrdinal` in try/catch for every row. The benchmark reads 1,000 rows of `SELECT part_id, name, delivery_time FROM parts` (so `price` is missing) from an in-memory SQLite database, sums `delivery_time` and `price`, and compares the three strategies. Source: the `Bench` class below, run with `dotnet run -c Release -- bench`.

```csharp
// .NET 10.0.10, BenchmarkDotNet 0.15.8, Microsoft.Data.Sqlite 11.0.0
[MemoryDiagnoser]
public class Bench
{
    // GlobalSetup creates and fills an in-memory parts table with Rows rows.

    [Benchmark(Baseline = true)]
    public decimal CachedOrdinals()
    {
        using var r = Open();
        var map = ColumnMap.For(r);
        int iDel = map["delivery_time"], iPrice = map["price"];
        decimal sum = 0;
        while (r.Read())
        {
            sum += r.GetOptionalStruct<int>(iDel) ?? 0;
            sum += r.GetOptionalStruct<decimal>(iPrice) ?? 0;
        }
        return sum;
    }

    [Benchmark]
    public decimal PerRowNameScan() { /* loop GetName(i) per row for each column */ }

    [Benchmark]
    public decimal PerRowTryCatch()
    {
        using var r = Open();
        decimal sum = 0;
        while (r.Read())
        {
            sum += r.GetOptionalStruct<int>(r.GetOrdinal("delivery_time")) ?? 0;
            int iPrice;
            try { iPrice = r.GetOrdinal("price"); } catch (ArgumentOutOfRangeException) { iPrice = -1; }
            sum += r.GetOptionalStruct<decimal>(iPrice) ?? 0;
        }
        return sum;
    }
}
```

Results on an Apple M4, macOS 27.0.1, .NET 10.0.10 Arm64 RyuJIT, BenchmarkDotNet 0.15.8 default job:

```text
| Method         | Rows | Mean       | Error    | StdDev   | Ratio | Gen0    | Allocated |
|--------------- |----- |-----------:|---------:|---------:|------:|--------:|----------:|
| CachedOrdinals | 1000 |   118.0 us |  0.48 us |  0.42 us |  1.00 |  0.1221 |    1120 B |
| PerRowNameScan | 1000 |   174.0 us |  0.81 us |  0.71 us |  1.48 |       - |     880 B |
| PerRowTryCatch | 1000 | 2,757.1 us | 24.15 us | 22.59 us | 23.37 | 39.0625 |  337096 B |
```

The try/catch version is 23x slower and allocates about 330 KB per 1,000 rows, roughly 330 bytes per thrown exception, because a .NET exception captures a stack trace and the runtime has to unwind through the `catch` for every row. On a real network database the I/O would hide some of that, but you are still paying an exception per row per missing column for no reason, and it floods any debugger that breaks on first-chance exceptions.

The per-row name scan is only 1.48x slower here, because the result set has only three columns and the scan is a handful of ordinal string comparisons per row. It also allocates slightly less than the cached version, since it skips the dictionary (the 240-byte difference is mostly the `ColumnMap` and its dictionary, paid once per reader, not per row). The cost grows with column count times row count, though, and the cached map is both faster and simpler to read. Most of the 118 us in the baseline is SQLite stepping through rows, not the mapping.

## Gotchas

- **Build the map after `ExecuteReader`, not after `Read()`.** `FieldCount` and `GetName` work before the first `Read()`, so the map can be built even when the result set is empty.
- **Rebuild it after `NextResult()`.** Each result set has its own columns. A map from result set 1 is wrong for result set 2, and with `CommandBehavior.SequentialAccess` you must also read columns in ordinal order.
- **`HasRows` and `FieldCount` are different questions.** A query that returns zero rows still has columns. `FieldCount == 0` means the statement produced no result set at all (an `UPDATE`, for example).
- **Do not cache the map across commands.** It is tied to one reader's shape. If you want caching across calls, key it by the SQL text, which is what Dapper does, and include the column names in the key so schema changes do not reuse a stale map.
- **Async readers work the same way.** `ColumnMap.For` only uses `FieldCount` and `GetName`, which are synchronous on every provider. Inside an `await reader.ReadAsync()` loop, the same ordinals and `GetOptional` helpers apply; add `IsDBNullAsync`/`GetFieldValueAsync` variants if you read large values with `CommandBehavior.SequentialAccess`. If you stream rows out of a method, the [IAsyncEnumerable patterns](/2026/06/what-is-iasyncenumerable-and-when-should-i-use-it/) apply unchanged.
- **`ToString()` on a missing column still throws.** `reader["name"].ToString()` in the original code has the same problem as the numeric columns, and on a present `NULL` it returns `""` instead of `null`, because `DBNull.ToString()` is the empty string.

## Related

- If the nulls come from EF Core rather than raw ADO.NET, [fixing "Nullable object must have a value" in an EF Core 11 projection](/2026/09/fix-nullable-object-must-have-a-value-in-an-ef-core-11-projection/) covers the same SQL `NULL` vs non-nullable member mismatch one layer up.
- [Calling a stored procedure and mapping its results in EF Core 11](/2026/08/how-to-call-a-stored-procedure-and-map-its-results-in-ef-core-11/) shows when to drop to a `DbDataReader` at all.
- [Reading a large CSV in .NET 11 without running out of memory](/2026/04/how-to-read-a-large-csv-in-dotnet-11-without-running-out-of-memory/) uses the same "resolve the header once, index by ordinal per row" approach for files.
- [What an EF Core interceptor is and when you need one](/2026/09/what-is-an-ef-core-interceptor-and-when-do-i-need-one/) is the hook if you need to inspect a `DbDataReader` that EF Core opens for you.

## Sources

- [IDataRecord.GetOrdinal](https://learn.microsoft.com/dotnet/api/system.data.idatarecord.getordinal), [SqlDataReader.GetOrdinal](https://learn.microsoft.com/dotnet/api/microsoft.data.sqlclient.sqldatareader.getordinal) and [OleDbDataReader.GetOrdinal](https://learn.microsoft.com/dotnet/api/system.data.oledb.oledbdatareader.getordinal) on Microsoft Learn.
- [Microsoft.Data.Sqlite data types](https://learn.microsoft.com/dotnet/standard/data/sqlite/types).
- [SqliteDataRecord.cs](https://github.com/dotnet/efcore/blob/main/src/Microsoft.Data.Sqlite.Core/SqliteDataRecord.cs) and [dotnet/efcore#39353](https://github.com/dotnet/efcore/pull/39353), which changes the missing-column exception to `IndexOutOfRangeException`.
- [Dapper README](https://github.com/DapperLib/Dapper) for `Query<T>` mapping and `DefaultTypeMap.MatchNamesWithUnderscores`.
- The original question: [Have null / default value if column name does not exist in query result](https://stackoverflow.com/questions/79972616).
