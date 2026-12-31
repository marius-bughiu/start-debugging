---
title: "EF Core 11 translates Contains to JSON_CONTAINS on SQL Server 2025"
description: "EF Core 11 auto-translates LINQ Contains over JSON collections to the new SQL Server 2025 JSON_CONTAINS function, and adds EF.Functions.JsonContains for path-scoped and mode-specific queries that can hit a JSON index."
pubDate: 2026-04-20
tags:
  - "dotnet-11"
  - "ef-core-11"
  - "sql-server"
  - "json"
  - "linq"
---

To search a JSON array of tags, use `b.Tags.Contains("ef-core")`. At compatibility level 170, EF Core 11 translates this predicate to SQL Server 2025’s [`JSON_CONTAINS`](https://learn.microsoft.com/en-us/sql/t-sql/functions/json-contains-transact-sql). To look for the number `8` at `$.Rating` in a separate document, use `EF.Functions.JsonContains`.

The [EF Core 11 Preview 3](https://github.com/dotnet/core/blob/main/release-notes/11.0/preview/preview3/efcore.md) release notes announced `EF.Functions.JsonContains`. The examples below use the stable `Microsoft.EntityFrameworkCore.SqlServer` 11.0.0 package in a .NET 11 console project with C# 14, nullable reference types and implicit usings enabled. The direct API is still experimental in this version.

## Opting into the SQL Server 2025 compatibility level

Start `Program.cs` with two contexts so you can compare the same query at levels 160 and 170. `UseCompatibilityLevel` tells EF which SQL to generate. It neither connects to the server nor changes the database’s compatibility level.

```csharp
// Program.cs
using Microsoft.EntityFrameworkCore;

static BlogsContext CreateContext(int level)
{
    var options = new DbContextOptionsBuilder<BlogsContext>()
        .UseSqlServer(sql => sql.UseCompatibilityLevel(level))
        .Options;
    return new BlogsContext(options);
}

using var context160 = CreateContext(160);
using var context170 = CreateContext(170);
```

`ToQueryString()` generates the SQL offline. The examples use no connection string and execute no SQL.

The column type is another part of the upgrade: [native JSON versus nvarchar(max) in EF Core 11](/2026/09/json-vs-nvarchar-max-for-storing-json-in-sql-server-with-ef-core-11/) compares storage, indexing, and migration constraints on SQL Server 2025.

## What Contains looks like now

Save this model and context in `Blog.cs`. `Tags` holds a list of strings. `JsonData` holds a separate JSON document such as `{"Rating":8}`.

```csharp
// Blog.cs
using Microsoft.EntityFrameworkCore;

public class Blog
{
    public int Id { get; set; }
    public string Name { get; set; } = "";
    public List<string> Tags { get; set; } = new();
    public string JsonData { get; set; } = "{}";
}

public sealed class BlogsContext(DbContextOptions<BlogsContext> options)
    : DbContext(options)
{
    public DbSet<Blog> Blogs => Set<Blog>();
}
```

Let EF map `Tags` by convention. For this model, EF chose `nvarchar(max)` at 160 and `json` at 170. With `.Property(b => b.Tags).HasColumnType("json")`, EF Core 11.0.0 couldn’t translate the following predicate at either level.

Append this code to `Program.cs` and run `dotnet run`.

```csharp
static IQueryable<Blog> WithTag(BlogsContext context)
    => context.Blogs.Where(b => b.Tags.Contains("ef-core"));

Console.WriteLine(WithTag(context160).ToQueryString());
Console.WriteLine(WithTag(context170).ToQueryString());
```

At 160, EF uses `OPENJSON` to read the array elements.

```sql
SELECT [b].[Id], [b].[JsonData], [b].[Name], [b].[Tags]
FROM [Blogs] AS [b]
WHERE N'ef-core' IN (
    SELECT [t].[value]
    FROM OPENJSON([b].[Tags]) WITH ([value] nvarchar(max) '$') AS [t]
)
```

At 170, EF passes the array and the Unicode string literal `N'ef-core'` directly to `JSON_CONTAINS`.

```sql
SELECT [b].[Id], [b].[JsonData], [b].[Name], [b].[Tags]
FROM [Blogs] AS [b]
WHERE JSON_CONTAINS([b].[Tags], N'ef-core') = 1
```

EF emits two arguments here. Under *Limitations*, Microsoft’s `JSON_CONTAINS` reference requires a path and, for an array, a wildcard. Check whether your SQL Server build accepts this form. The generated SQL alone can’t tell you whether the optimizer will use a [JSON index](https://learn.microsoft.com/en-us/sql/t-sql/statements/create-json-index-transact-sql).

## When you need a path or a search mode

The direct method takes the document, the search value and optionally a path and a search mode. It returns an `int` in C#, so `== 1` tests for a match. Here the path selects `Rating` and the search value is the number `8`.

Append this block to `Program.cs`. In 11.0.0, calling `EF.Functions.JsonContains` causes compiler error `EF9106`. The two pragmas suppress it only for this query. The LINQ `Contains` example above needs no suppression.

```csharp
#pragma warning disable EF9106
var ratedEights = context170.Blogs
    .Where(b => EF.Functions.JsonContains(b.JsonData, 8, "$.Rating") == 1);
#pragma warning restore EF9106
Console.WriteLine(ratedEights.ToQueryString());
```

Run `dotnet run` again to print the third query.

```sql
SELECT [b].[Id], [b].[JsonData], [b].[Name], [b].[Tags]
FROM [Blogs] AS [b]
WHERE JSON_CONTAINS([b].[JsonData], 8, N'$.Rating') = 1
```

To check whether the key exists regardless of its value, use [`EF.Functions.JsonPathExists`](https://learn.microsoft.com/en-us/ef/core/what-is-new/ef-core-11.0/whatsnew). For the translation rules, including when nullable searches fall back to `OPENJSON`, see [What’s New in EF Core 11](https://learn.microsoft.com/en-us/ef/core/what-is-new/ef-core-11.0/whatsnew).
