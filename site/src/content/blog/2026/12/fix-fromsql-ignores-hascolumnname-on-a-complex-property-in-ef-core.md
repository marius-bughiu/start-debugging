---
title: "Fix: FromSql ignores HasColumnName on a ComplexProperty in EF Core (\"The required column 'Info_X' was not present\")"
description: "EF Core 10 and 11 read complex type columns from FromSql as Path_Property and ignore HasColumnName. Alias the columns, or use SqlQuery<T> or an owned type."
pubDate: 2026-12-11
template: error-page
tags:
  - "errors"
  - "ef-core"
  - "ef-core-11"
  - "ef-core-10"
  - "complex-types"
  - "stored-procedures"
---

If `FromSql` or `FromSqlRaw` on an entity with a `ComplexProperty` throws `The required column 'Info_CreatedByUserId' was not present in the results of a 'FromSql' operation` even though you mapped that property with `HasColumnName("create_user_id")`, EF Core is not reading your column name at all. For raw SQL, EF Core 10.0.16 and 11.0.1 expect complex type columns to be named `<ComplexProperty>_<Property>` (`Info_CreatedByUserId`) no matter what `HasColumnName` says. The fix is to alias those columns in the SQL (`create_user_id AS Info_CreatedByUserId`). If you cannot change the SQL, for example because it is a legacy stored procedure, read it with `Database.SqlQuery<T>` into a flat class and build the complex type yourself. On a keyed entity, `OwnsOne` instead of `ComplexProperty` also works.

Everything below was run on macOS 27.0.1 (Apple M4). It used EF Core 10.0.16 on .NET 10.0.10 and EF Core 11.0.1 on .NET 11.0.0, both with `Microsoft.EntityFrameworkCore.Sqlite` and an in-memory database. The original report on [Stack Overflow](https://stackoverflow.com/questions/79946863) is against SQL Server. The code that picks the column names is in `EFCore.Relational`, which every relational provider shares, so the provider does not change the result.

## The error in context

The SQL runs fine. EF Core logs the executed command first, and then the shaper fails because it is looking for a column name that is not in the result set:

```text
info: RelationalEventId.CommandExecuted[20101] (Microsoft.EntityFrameworkCore.Database.Command)
      Executed DbCommand (1ms) [Parameters=[p0='?' (Size = 5)], CommandType='Text', CommandTimeout='30']
      SELECT user_id, user_name, create_dt, create_user_id, update_dt, update_user_id FROM user_profile WHERE user_name = @p0
System.InvalidOperationException: The required column 'Info_CreatedByUserId' was not present in the results of a 'FromSql' operation.
```

Two details show that this is not a typo in your mapping. The scalar properties of the same entity (`Id` mapped to `user_id`, `Username` mapped to `user_name`) are found without complaint. And the name in the message is one you never wrote anywhere: it is the CLR complex property name, an underscore, and the CLR property name.

## Why EF Core uses Info_CreatedByUserId for raw SQL

The model does have your column names. If you ask the metadata, `HasColumnName` is there:

```csharp
// EF Core 11.0.1 (same output on 10.0.16)
var et = db.Model.FindEntityType(typeof(UserAuditInfo))!;
foreach (var p in et.FindComplexProperty("Info")!.ComplexType.GetProperties())
    Console.WriteLine($"{p.Name}: {p.GetColumnName()}");
// CreatedByUserId: create_user_id
// DateCreated: create_dt
// ...
```

`FromSql` does not use those names. When the query pipeline translates a `FromSqlQueryRootExpression`, it builds the `FromSqlExpression` against the entity's **default mapping** table: `fromSqlQueryRootExpression.EntityType.GetDefaultMappings().Single().Table` ([RelationalQueryableMethodTranslatingExpressionVisitor.cs at v11.0.1](https://github.com/dotnet/efcore/blob/v11.0.1/src/EFCore.Relational/Query/RelationalQueryableMethodTranslatingExpressionVisitor.cs#L102-L111)). That default table is a synthetic store object. It is not your real table, view, or `ToSqlQuery`. `RelationalModel` creates it, and when it does, it names complex type columns with a hard-coded helper ([RelationalModel.cs at v11.0.1](https://github.com/dotnet/efcore/blob/v11.0.1/src/EFCore.Relational/Metadata/Internal/RelationalModel.cs#L391-L410)):

```csharp
// dotnet/efcore v11.0.1, RelationalModel.CreateDefaultColumnMapping (identical in v10.0.16)
static string GetColumnName(IProperty property)
{
    var complexType = property.DeclaringType as IComplexType;
    if (complexType != null)
    {
        var builder = new StringBuilder();
        builder.Append(property.Name);
        while (complexType != null)
        {
            builder.Insert(0, "_");
            builder.Insert(0, complexType.ComplexProperty.Name);
            complexType = complexType.ComplexProperty.DeclaringType as IComplexType;
        }
        return builder.ToString();
    }

    return property.GetColumnName();
}
```

For an ordinary property, the helper returns `property.GetColumnName()`, which honors `HasColumnName`. That is why `user_id` works. For a property declared on a complex type, it builds `Path_Property` and never looks at the configured name. You can see the result directly:

```csharp
// EF Core 11.0.1 (same output on 10.0.16)
var table = db.Model.FindEntityType(typeof(UserAuditInfo))!.GetDefaultMappings().Single().Table;
Console.WriteLine(string.Join(", ", table.Columns.Select(c => c.Name)));
// Info_CreatedByUserId, Info_DateCreated, Info_DateUpdated, Info_UpdatedByUserId, user_id, user_name
```

`FromSql` then asks the data reader for exactly those names, and `FromSqlQueryingEnumerable` throws `FromSqlMissingColumn` for the first one it cannot find.

The EF team knows about this. The original report, [dotnet/efcore#34818](https://github.com/dotnet/efcore/issues/34818) ("ComplexProperty column name mapping ignored when loading via FromSql()"), was closed as a duplicate of [dotnet/efcore#34627](https://github.com/dotnet/efcore/issues/34627), "Add View, TVF and SqlQuery mapping support for complex types". As of December 2026 that issue is still open in the Backlog milestone. In December 2025 a team member wrote on it that TVF and SqlQuery support is still missing. [PR #37072](https://github.com/dotnet/efcore/pull/37072) shipped the view half in EF Core 11 (more on that below), but it did not change the default-mapping helper above. That is why 11.0.1 behaves exactly like 10.0.16 for raw SQL.

## Minimal repro

This is the shape from the Stack Overflow question: a keyless entity with private setters, a complex type with a constructor, and snake_case columns from a legacy schema.

```csharp
// .NET 11.0.0, EF Core 11.0.1 (also fails on .NET 10.0.10, EF Core 10.0.16)
using Microsoft.EntityFrameworkCore;

public class UserAuditInfo
{
    private UserAuditInfo() { }
    public UserAuditInfo(string username, AuditInfo info) { Username = username; Info = info; }
    public int Id { get; private set; }
    public string Username { get; private set; } = null!;
    public AuditInfo Info { get; private set; } = null!;
}

public class AuditInfo
{
    private AuditInfo() { }
    public AuditInfo(int createdByUserId, DateTime dateCreated, int? updatedByUserId, DateTime? dateUpdated)
    {
        CreatedByUserId = createdByUserId; DateCreated = dateCreated;
        UpdatedByUserId = updatedByUserId; DateUpdated = dateUpdated;
    }
    public int CreatedByUserId { get; private set; }
    public DateTime DateCreated { get; private set; }
    public int? UpdatedByUserId { get; private set; }
    public DateTime? DateUpdated { get; private set; }
}

public class AuditContext(DbContextOptions<AuditContext> options) : DbContext(options)
{
    public DbSet<UserAuditInfo> UserAudits => Set<UserAuditInfo>();

    protected override void OnModelCreating(ModelBuilder b) => b.Entity<UserAuditInfo>(m =>
    {
        m.HasNoKey();
        m.Property(x => x.Id).HasColumnName("user_id");
        m.Property(x => x.Username).HasColumnName("user_name");
        m.ComplexProperty(x => x.Info, info =>
        {
            info.Property(i => i.DateCreated).HasColumnName("create_dt");
            info.Property(i => i.CreatedByUserId).HasColumnName("create_user_id");
            info.Property(i => i.DateUpdated).HasColumnName("update_dt");
            info.Property(i => i.UpdatedByUserId).HasColumnName("update_user_id");
        });
    });
}
```

```csharp
// .NET 11.0.0, EF Core 11.0.1
var rows = db.UserAudits
    .FromSqlRaw("SELECT user_id, user_name, create_dt, create_user_id, update_dt, update_user_id FROM user_profile WHERE user_name = {0}", "alice")
    .ToList();
// InvalidOperationException: The required column 'Info_CreatedByUserId' was not present in the results of a 'FromSql' operation.
```

On SQL Server, the question's `EXEC my_app_funcs.get_audit_info {0}` fails the same way, because the procedure returns the same column names.

The mapping configuration is not the cause. Every variant below was run with the same `FromSqlRaw` call on 10.0.16 and 11.0.1:

| Entity configuration | `FromSqlRaw` result |
| --- | --- |
| `HasNoKey()` only (maps to a table named `UserAudits` by convention) | `Info_CreatedByUserId` missing |
| `HasNoKey()` + `ToTable("user_profile")` | `Info_CreatedByUserId` missing |
| `HasNoKey()` + `ToView("user_profile")` | `Info_CreatedByUserId` missing on 11.0.1, a different crash on 10.0.16 (see gotchas) |
| `HasNoKey()` + `ToTable((string?)null)` | `Info_CreatedByUserId` missing |

The same entity mapped with `ToTable("user_profile")` and queried with plain LINQ (`db.UserAudits.Where(u => u.Username == "alice")`) works on both versions and reads `create_user_id` correctly. Only the raw SQL path is broken.

## Fixes, in order of preference

### 1. Alias the complex type columns in the SQL

If you control the SQL text, rename the four columns to what the default mapping expects. You do not need to touch the scalar columns: `user_id` and `user_name` already match because `HasColumnName` works for them.

```csharp
// .NET 11.0.0, EF Core 11.0.1 (verified on 10.0.16 too)
var rows = db.UserAudits
    .FromSqlRaw("""
        SELECT user_id, user_name,
               create_dt      AS Info_DateCreated,
               create_user_id AS Info_CreatedByUserId,
               update_dt      AS Info_DateUpdated,
               update_user_id AS Info_UpdatedByUserId
        FROM user_profile
        WHERE user_name = {0}
        """, "alice")
    .ToList();
// OK: 1 alice created by 7 at 2026-01-02T03:04:05.0000000
```

For a stored procedure, the aliases go inside the procedure's final `SELECT`. You cannot wrap an `EXEC` in an outer `SELECT ... AS` on SQL Server, and EF Core cannot compose LINQ over a non-composable `EXEC` either. If you cannot edit the procedure but you can add a new one, a thin wrapper that does `INSERT INTO #t EXEC ...` and then selects from `#t` with aliases also works. At that point, though, fix 2 is less code.

Write the aliases as `<ComplexPropertyName>_<PropertyName>` using the **CLR** names. For a nested complex type, the helper walks up the chain, so `Info.Author.Id` becomes `Info_Author_Id`. If you rename the C# property, these aliases break silently until the next run. A test that executes the query catches that.

### 2. Read a flat class with `SqlQuery<T>`, then build the complex type

When the SQL is a legacy procedure that you cannot change, keep EF Core away from the complex type for this query. `Database.SqlQuery<T>` maps an unmapped type by column name. It honors `[Column]`, so your C# names can stay clean:

```csharp
// .NET 11.0.0, EF Core 11.0.1 (verified on 10.0.16 too)
using System.ComponentModel.DataAnnotations.Schema;

public sealed class AuditRow
{
    [Column("user_id")]        public int Id { get; init; }
    [Column("user_name")]      public string Username { get; init; } = "";
    [Column("create_dt")]      public DateTime DateCreated { get; init; }
    [Column("create_user_id")] public int CreatedByUserId { get; init; }
    [Column("update_dt")]      public DateTime? DateUpdated { get; init; }
    [Column("update_user_id")] public int? UpdatedByUserId { get; init; }
}

var audits = db.Database
    .SqlQueryRaw<AuditRow>("SELECT user_id, user_name, create_dt, create_user_id, update_dt, update_user_id FROM user_profile WHERE user_name = {0}", "alice")
    // or: .SqlQuery<AuditRow>($"EXEC my_app_funcs.get_audit_info {username}")
    .AsEnumerable()
    .Select(r => new UserAuditInfo(r.Username,
        new AuditInfo(r.CreatedByUserId, r.DateCreated, r.UpdatedByUserId, r.DateUpdated)))
    .ToList();
// SqlQuery OK: alice created by 7
```

You give up nothing that you actually had. A keyless entity loaded from a stored procedure is never tracked, so the flat row plus a projection is the same amount of work at runtime. You also do not need `DbSet<UserAuditInfo>` for this query anymore. The `AsEnumerable()` matters: it moves the `new AuditInfo(...)` projection to the client, because EF Core cannot compose a `Select` on top of an `EXEC`.

The same approach works if you prefer a constructor: `SqlQuery<T>` also binds records with positional parameters by name. In that case the parameter names must match the column names, which is why the attribute version reads better against a snake_case schema.

### 3. Use an owned type instead of a complex type (keyed entities only)

Owned entity types are real entity types with their own default mapping. For them, `RelationalModel` calls `property.GetColumnName()`, so `HasColumnName` is honored in `FromSql`:

```csharp
// .NET 11.0.0, EF Core 11.0.1 (verified on 10.0.16 too)
modelBuilder.Entity<OwnedUser>(m =>
{
    m.ToTable("user_profile");
    m.Property(x => x.Id).HasColumnName("user_id");
    m.Property(x => x.Username).HasColumnName("user_name");
    m.OwnsOne(x => x.Info, info =>
    {
        info.Property(i => i.DateCreated).HasColumnName("create_dt");
        info.Property(i => i.CreatedByUserId).HasColumnName("create_user_id");
        info.Property(i => i.DateUpdated).HasColumnName("update_dt");
        info.Property(i => i.UpdatedByUserId).HasColumnName("update_user_id");
    });
});

var users = db.Users.FromSqlRaw("SELECT user_id, user_name, create_dt, create_user_id, update_dt, update_user_id FROM user_profile WHERE user_name = {0}", "alice").ToList();
// Owned OK: alice created by 7
```

This does not help the keyless case in the question. Adding `HasNoKey()` to the owner fails at model building with `The keyless entity type 'OwnedUser' cannot be on the principal end of the relationship between 'OwnedUser.Info' and 'OwnedAudit'. The principal entity type must have a key.` Owned types also bring back what complex types were introduced to remove: identity, shared-instance restrictions, and a hidden key on the owned type. The trade-offs are covered in [complex types vs owned entities in EF Core 11](/2026/07/complex-types-vs-owned-entities-in-ef-core-11/). Change the mapping only if the entity already has a key and raw SQL is the main way you load it.

### 4. On EF Core 11, map to a real view and drop the raw SQL

If the "procedure" is really just a `SELECT` over tables, create a database view and map the entity to it with `ToView("v_user_audit")`. On EF Core 11.0.1, a LINQ query against a view-mapped keyless entity reads complex type columns through the view mapping and honors `HasColumnName`. The test run returned `created by 7` from the snake_case columns. The `FromSql` code path still has the bug, so this works only if you query the view with LINQ and not with `FromSql("SELECT * FROM v_user_audit")`.

## Gotchas and lookalikes

- **EF Core 10 crashes on view-mapped complex types with `Sequence contains no elements`.** On EF Core 10.0.16, any query (LINQ or `FromSql`) of an entity mapped with `ToView` that has a complex property fails during query compilation, before SQL is generated:

  ```text
  System.InvalidOperationException: Sequence contains no elements
     at System.Linq.Enumerable.Single[TSource](IEnumerable`1 source)
     at Microsoft.EntityFrameworkCore.Query.SqlExpressions.SelectExpression.GenerateComplexPropertyShaperExpression(StructuralTypeProjectionExpression containerProjection, IComplexProperty complexProperty)
     at Microsoft.EntityFrameworkCore.Query.StructuralTypeProjectionExpression.BindComplexProperty(IComplexProperty complexProperty)
  ```

  The relational model in 10.x has no view mappings for complex types, so `.Single()` finds nothing. [PR #37072](https://github.com/dotnet/efcore/pull/37072), merged in November 2025 after EF Core 10 shipped, added that metadata, and the same query works on 11.0.1. On 10.x, use fix 1 or 2, or map to a table name instead.
- **The generic version of this error** (a column that is really missing from the result set, or a shadow or discriminator property you forgot to select) has a separate set of causes, covered in [fixing "The required column was not present in the results of a FromSql operation" in EF Core 11](/2026/07/fix-the-required-column-was-not-present-in-the-results-of-a-fromsql-operation-in-ef-core-11/). If the missing name in your message is not shaped like `Something_Property`, start there.
- **`SqlQuery<T>` with a complex type in `T` is not the answer.** `T` is an unmapped type, so EF Core maps its properties by convention, and there is no place to configure `ComplexProperty` on it. That missing piece is the "SqlQuery mapping support" that #34627 tracks.
- **`ToSqlQuery` has the same problem.** With `ToSqlQuery("SELECT user_id, ... FROM user_profile")`, `FromSqlRaw` still throws the `Info_CreatedByUserId` error, and a plain LINQ query over the entity fails in the database instead: `SQLite Error 1: 'no such column: u.Info_CreatedByUserId'`. Both were run on 10.0.16 and 11.0.1.
- **JSON-mapped complex types follow a different rule.** With `ComplexProperty(x => x.Info, i => i.ToJson("info"))`, the default mapping uses the container column name, so the SQL has to return one JSON column called `info`, not individual columns. A `FromSqlRaw` that built it with SQLite's `json_object('CreatedByUserId', create_user_id, ...) AS info` loaded correctly on 10.0.16 and 11.0.1. The keys inside the JSON were the CLR property names.

## Related

- [How to call a stored procedure and map its results in EF Core 11](/2026/08/how-to-call-a-stored-procedure-and-map-its-results-in-ef-core-11/) covers `FromSql`, `SqlQuery<T>`, output parameters and return values.
- [How to map a complex type instead of an owned entity in EF Core 11](/2026/07/how-to-map-a-complex-type-instead-of-an-owned-entity-in-ef-core-11/) explains the migration that usually introduces this error.
- [Complex types vs owned entities in EF Core 11](/2026/07/complex-types-vs-owned-entities-in-ef-core-11/) helps you decide whether fix 3 is acceptable for your model.
- [Fix "Invalid column name 'Value'" when using SqlQueryRaw for a scalar in EF Core](/2026/10/fix-invalid-column-name-value-when-using-sqlqueryraw-for-a-scalar-in-ef-core/) is another case where raw SQL column names have to match a name EF Core chose.

## Sources

- [Stack Overflow: How to map complex property from stored procedure results in Entity Framework Core?](https://stackoverflow.com/questions/79946863)
- [dotnet/efcore#34818: ComplexProperty column name mapping ignored when loading via FromSql()](https://github.com/dotnet/efcore/issues/34818)
- [dotnet/efcore#34627: Add View, TVF and SqlQuery mapping support for complex types](https://github.com/dotnet/efcore/issues/34627)
- [dotnet/efcore PR #37072: metadata for complex types in views and TVFs](https://github.com/dotnet/efcore/pull/37072)
- [RelationalModel.cs at v11.0.1](https://github.com/dotnet/efcore/blob/v11.0.1/src/EFCore.Relational/Metadata/Internal/RelationalModel.cs#L391-L410)
- [MS Learn: SQL queries in EF Core](https://learn.microsoft.com/ef/core/querying/sql-queries)
- [MS Learn: Complex types in EF Core](https://learn.microsoft.com/ef/core/modeling/complex-types)
