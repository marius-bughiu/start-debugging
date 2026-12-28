---
title: "How to map and query JSON columns in EF Core 11"
description: "Map a nested type to a single JSON column with ComplexProperty(...).ToJson(), let EF Core 11 store it in the native SQL Server 2025 json type, then query into it with LINQ that translates to JSON_VALUE, JSON_CONTAINS, and JSON_PATH_EXISTS."
pubDate: 2026-06-23
template: how-to
tags:
  - "how-to"
  - "ef-core"
  - "ef-core-11"
  - "json"
  - "sql-server"
  - "dotnet-11"
---

Map `Blog.Details` with `ComplexProperty(b => b.Details, d => d.ToJson())`. EF Core stores `Viewers` and `Description` together in `Details` and maps the `string[]` in `Tags` to a separate JSON array. Use `b.Details.Viewers > 3` for a numeric filter, `b.Tags.Contains("ef-core")` for array membership and `EF.Functions.JsonPathExists` to check for a key.

The samples use `Microsoft.EntityFrameworkCore.SqlServer` 11.0.0 in a .NET 11 console project with C# 14, nullable reference types and implicit usings enabled. The four `SELECT` statements and the table definition were generated offline. No SQL was executed or benchmarked.

## Two ways to map a column to JSON, and why one is now preferred

EF Core has been able to put a nested .NET object into a single JSON column for a while, but historically the only way was *owned entity types*: `OwnsOne(...).ToJson()`. That still works. The problem is that owned types are entity types underneath, so they carry identity and reference semantics, which leaks into your code in surprising ways.

Starting with EF Core 10 and stabilized further in 11, the recommended modeling tool is the *complex type*. A complex type has no key, no identity, and value semantics, which is exactly what a JSON document inside a row is. Mark the type with `[ComplexType]` (or configure it fluently) and call `ToJson()`:

```csharp
// Blog.cs
using System.ComponentModel.DataAnnotations.Schema;
using Microsoft.EntityFrameworkCore;

public class Blog
{
    public int Id { get; set; }
    public string Name { get; set; } = "";

    public string[] Tags { get; set; } = [];
    public required BlogDetails Details { get; set; }
}

[ComplexType]
public class BlogDetails
{
    public string? Description { get; set; }
    public int Viewers { get; set; }
}

public sealed class BlogsContext(DbContextOptions<BlogsContext> options)
    : DbContext(options)
{
    public DbSet<Blog> Blogs => Set<Blog>();

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        modelBuilder.Entity<Blog>()
            .ComplexProperty(b => b.Details, d => d.ToJson());
    }
}
```

Two things land in JSON here. `Details` becomes a JSON column because you asked for it with `ToJson()`. `Tags` becomes a JSON column automatically: EF maps primitive collections (`string[]`, `List<int>`, and so on) to a JSON array column with no configuration at all, a behavior that has been in place since EF Core 8.

## The native json data type, and when you get it

Start `Program.cs` with the following code. `UseCompatibilityLevel(170)` tells EF to generate SQL for SQL Server 2025. It neither checks the server version nor changes the database compatibility level. No connection string is needed to inspect the SQL.

```csharp
// Program.cs
using Microsoft.EntityFrameworkCore;

var options = new DbContextOptionsBuilder<BlogsContext>()
    .UseSqlServer(sql => sql.UseCompatibilityLevel(170))
    .Options;
using var context = new BlogsContext(options);
Console.WriteLine(context.Database.GenerateCreateScript());
```

`GenerateCreateScript()` shows the schema EF would create for this model.

```sql
CREATE TABLE [Blogs] (
    [Id] int NOT NULL IDENTITY,
    [Name] nvarchar(max) NOT NULL,
    [Tags] json NOT NULL,
    [Details] json NOT NULL,
    CONSTRAINT [PK_Blogs] PRIMARY KEY ([Id])
);
GO
```

At level 170 the provider chooses native `json` for both columns. At 160 this model produced `nvarchar(max)` columns and the tag query below used `OPENJSON`. Check which features your server supports before running a query.

## Configuring the mapping, step by step

1. Put the model and context in `Blog.cs`. Use `ComplexProperty` for a single object and `ComplexCollection` for a collection of complex objects. The primitive array `Tags` needs neither.
2. Check the column names and types with `GenerateCreateScript()`. This does not apply a migration.
3. Append the four query examples to `Program.cs` and run `dotnet run` to print the SQL.

## Querying into the document with LINQ

Each query stays an `IQueryable<Blog>`. `ToQueryString()` lets you inspect the translation without fetching rows. To retrieve results in an application, configure a connection and call `await popular.ToListAsync()` on the first query, for example.

Filtering on a nested scalar reads through to `JSON_VALUE` with a typed `RETURNING` clause:

```csharp
var popular = context.Blogs
    .Where(b => b.Details.Viewers > 3);
Console.WriteLine(popular.ToQueryString());
```

```sql
SELECT [b].[Id], [b].[Name], [b].[Tags], [b].[Details]
FROM [Blogs] AS [b]
WHERE JSON_VALUE([b].[Details], '$.Viewers' RETURNING int) > 3
```

`RETURNING int` matches the type of `Viewers`, so the comparison is numeric.

### Searching a primitive collection: Contains becomes JSON_CONTAINS

For this non-null string literal, EF Core 11 generates `JSON_CONTAINS` at level 170.

```csharp
var tagged = context.Blogs
    .Where(b => b.Tags.Contains("ef-core"));
Console.WriteLine(tagged.ToQueryString());
```

```sql
SELECT [b].[Id], [b].[Name], [b].[Tags], [b].[Details]
FROM [Blogs] AS [b]
WHERE JSON_CONTAINS([b].[Tags], N'ef-core') = 1
```

Notice the two arguments. This is EF's output, but Microsoft's `JSON_CONTAINS` reference still lists a required path and a wildcard for an array path. Check that your SQL Server build accepts this form. For more on when EF uses `OPENJSON`, see [EF Core 11 and JSON_CONTAINS](/2026/04/efcore-11-json-contains-sql-server-2025/).

### Path-scoped and mode-specific search: EF.Functions.JsonContains

Pass `Details` to search for the number `8` at `$.Viewers`. The SQL Server extension `JsonContains` returns an `int` in C#, so compare it with `1`. Microsoft lists `JSON_CONTAINS` as generally available in SQL Server 2025. The EF Core 11.0.0 API is still experimental and causes compiler error `EF9106`. The two pragmas suppress it only for this query.

```csharp
#pragma warning disable EF9106
var eightViewers = context.Blogs
    .Where(b => EF.Functions.JsonContains(b.Details, 8, "$.Viewers") == 1);
#pragma warning restore EF9106
Console.WriteLine(eightViewers.ToQueryString());
```

```sql
SELECT [b].[Id], [b].[Name], [b].[Tags], [b].[Details]
FROM [Blogs] AS [b]
WHERE JSON_CONTAINS([b].[Details], 8, N'$.Viewers') = 1
```

For this scalar comparison, `b.Details.Viewers == 8` also expresses the intent without the experimental API. Use the explicit function when you need its path or search mode.

### Does this path exist at all: EF.Functions.JsonPathExists

`JsonPathExists` returns a `bool` in C#. SQL Server has supported `JSON_PATH_EXISTS` since 2022. The key exists even in `{"Description":null}`. Use `b.Details.Description != null` if you need a non-null value.

```csharp
var withDescriptionKey = context.Blogs
    .Where(b => EF.Functions.JsonPathExists(b.Details, "$.Description"));
Console.WriteLine(withDescriptionKey.ToQueryString());
```

```sql
SELECT [b].[Id], [b].[Name], [b].[Tags], [b].[Details]
FROM [Blogs] AS [b]
WHERE JSON_PATH_EXISTS([b].[Details], N'$.Description') = 1
```

## Updating inside the document without loading it

Writing into a JSON column has two modes. The familiar one is change tracking: load the entity, mutate the nested property, call `SaveChanges`. EF serializes the updated document and writes the column. That is fine for one row.

Keep this example in a separate file. Calling the method with a connected context would increment `Viewers` for **every blog**. The offline sample only compiles the method.

```csharp
// BlogUpdates.cs
using Microsoft.EntityFrameworkCore;

public static class BlogUpdates
{
    public static Task<int> IncrementAllViewersAsync(BlogsContext context)
        => context.Blogs.ExecuteUpdateAsync(s =>
            s.SetProperty(b => b.Details.Viewers, b => b.Details.Viewers + 1));
}
```

The following `UPDATE` illustrates the `json.modify()` pattern on SQL Server 2025. `ExecuteUpdateAsync` executes immediately when called, so this is not `ToQueryString()` output. An in-place write depends on the value.

```sql
UPDATE [b]
SET [Details].modify('$.Viewers', JSON_VALUE([b].[Details], '$.Viewers' RETURNING int) + 1)
FROM [Blogs] AS [b]
```

One firm requirement: `ExecuteUpdate` into JSON only works when the type is mapped as a *complex type*. It does not work for owned entity types. This is the most concrete reason to prefer complex types for new code, and the broader trade-off between [`ExecuteUpdate` and loading entities then calling SaveChanges](/2026/06/ef-core-executeupdate-vs-loading-entities-and-savechanges/) applies here as well.

## JSON columns now work with TPT and TPC inheritance

Until EF Core 11, complex types and JSON columns could not be used on entity types that used table-per-type (TPT) or table-per-concrete-type (TPC) inheritance. That restriction is gone in 11. You can map a JSON property on a base type and use it across the hierarchy:

```csharp
// Animals.cs
using System.ComponentModel.DataAnnotations.Schema;
using Microsoft.EntityFrameworkCore;

public abstract class Animal
{
    public int Id { get; set; }
    public string Name { get; set; } = "";
    public required AnimalDetails Details { get; set; }
}

public class Dog : Animal { public string Breed { get; set; } = ""; }
public class Cat : Animal { public bool IsIndoor { get; set; } }

[ComplexType]
public class AnimalDetails
{
    public DateTime BirthDate { get; set; }
    public string? Veterinarian { get; set; }
}

public sealed class AnimalsContext(DbContextOptions<AnimalsContext> options)
    : DbContext(options)
{
    public DbSet<Dog> Dogs => Set<Dog>();
    public DbSet<Cat> Cats => Set<Cat>();

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        modelBuilder.Entity<Animal>()
            .UseTptMappingStrategy()
            .ComplexProperty(a => a.Details, b => b.ToJson());
    }
}
```

If you maintain a domain model with a real inheritance hierarchy, this is the change that lets you keep TPT/TPC and still document-model the shared, structured parts of each entity.

## Edge cases that bite

**Sharing a complex object.** EF gives `BlogDetails` no independent identity, but it is a C# class. Assigning the same instance to two blogs shares a reference. Use separate instances or [immutable records](/2026/04/how-to-use-records-with-ef-core-11-correctly/) to avoid accidental changes.

**Struct complex types cannot be in collections yet.** EF Core 10 added `struct` and `record struct` support for complex types, which fits their value semantics nicely. But a *collection* of struct complex types is not currently supported. Use a class if the nested type lives in a list.

**Nullability.** `Details` is required, so its column is `NOT NULL`. The nullable `Description` inside the document does not make the column optional.

**Migrations.** Raising EF's target to 170 can cause the next migration to change existing JSON columns from `nvarchar(max)` to `json`. Review the migration before applying it.

**Indexing.** SQL Server 2025 supports `CREATE JSON INDEX` on native `json` columns. Check the actual execution plan with representative data before drawing conclusions about performance. See also [query plans when migrating from EF Core 6 to 11](/2026/06/migrate-ef-core-6-to-ef-core-11-breaking-changes/).

The key distinction is between the column and the path within it. Pass `b.Details` as the document and start the path at its root, for example `$.Viewers`. Use `b.Tags` for the separate array.

## Sources

- [What's New in EF Core 11: complex types and JSON with TPT/TPC, JsonPathExists, JSON_CONTAINS](https://learn.microsoft.com/en-us/ef/core/what-is-new/ef-core-11.0/whatsnew)
- [What's New in EF Core 10: native json data type, complex types ToJson, ExecuteUpdate for JSON](https://learn.microsoft.com/en-us/ef/core/what-is-new/ef-core-10.0/whatsnew)
- [SQL Server json data type and the modify() method](https://learn.microsoft.com/en-us/sql/t-sql/data-types/json-data-type)
- [JSON_CONTAINS (Transact-SQL)](https://learn.microsoft.com/en-us/sql/t-sql/functions/json-contains-transact-sql)
- [JSON_PATH_EXISTS (Transact-SQL)](https://learn.microsoft.com/en-us/sql/t-sql/functions/json-path-exists-transact-sql)
