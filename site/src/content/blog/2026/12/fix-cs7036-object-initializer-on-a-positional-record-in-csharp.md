---
title: "Fix: CS7036 \"There is no argument given that corresponds to the required parameter\" with an object initializer on a positional record"
description: "A positional record has no parameterless constructor, so new Dto { Id = ... } fails with CS7036. Pass the values to the constructor, or switch to a nominal record with required init properties if EF Core must filter on the DTO."
pubDate: 2026-12-16
template: error-page
tags:
  - "errors"
  - "csharp"
  - "records"
  - "ef-core"
  - "dotnet-11"
---

**Short answer:** `public record BookDto(string? Id, string Name, string Genre, string Author);` declares a primary constructor with four parameters and **no parameterless constructor**. `new BookDto { Id = ..., Name = ... }` asks the compiler to call `BookDto()` first and set properties afterwards, so it reports CS7036 for the first parameter it cannot fill. Pass the values to the constructor instead: `new BookDto(entity.Id, entity.Name, entity.Genre, entity.Author)`. If the DTO is used in an EF Core query that you keep composing (`.Where`, `.OrderBy`, `.Count(predicate)` after the `Select`), make it a nominal record with `required init` properties instead, because EF Core 11 cannot translate a filter on a constructor-built DTO. Every result below was checked with SDK 11.0.100 (C# 15, Roslyn 5.12.0) and EF Core 11.0.1 on SQLite, on macOS arm64.

## The error in context

```text
Program.cs(14,21): error CS7036: There is no argument given that corresponds to the required parameter 'Id' of 'BookDto.BookDto(string?, string, string, string)'
```

The code that triggers it is usually a mapping from an entity to a DTO, like the one in the [Stack Overflow question](https://stackoverflow.com/questions/79882034) this post is built around:

```csharp
// .NET 11, C# 15 (SDK 11.0.100)
public record BookDto(string? Id, string Name, string Genre, string Author);

var dto = new BookDto
{
    Id = entity.Id,
    Name = entity.Name,
    Genre = entity.Genre,
    Author = entity.Author
}; // CS7036
```

Nullability has nothing to do with it. Making `Id` a non-nullable `string`, or making the entity's properties nullable, produces exactly the same error, only the parameter type in the message changes.

## Why a positional record rejects an object initializer

An object initializer is not an alternative constructor. `new T { A = 1 }` is shorthand for "call a constructor of `T`, then assign `A`". When you write no parentheses, the constructor called is the one with no arguments. A positional record (the `record Name(params)` form) gets exactly one compiler-generated constructor, the primary one, whose parameters match the positional list. The compiler only synthesizes a parameterless constructor for a class that declares no constructor at all, and a parameter list counts as a declared constructor. So there is nothing to call with zero arguments, and the compiler reports the first required parameter it has no value for: `Id`.

It does not report one error per missing parameter. A four-parameter record yields a single CS7036 naming the first one. Fixing `Id` alone just moves the error to `Name`.

The properties themselves are fine. For a `record class`, each positional parameter becomes a public property with `get; init;`, which is why the compiler does not complain about `Id = entity.Id` being a write to a read-only member. The assignments would be legal. Only the missing constructor call is the problem.

The same thing happens with a plain class that uses a C# 12 primary constructor:

```csharp
// .NET 11, C# 15
public class BookClass(string? id, string name) { }

var b = new BookClass { }; // CS7036: ... required parameter 'id' of 'BookClass.BookClass(string?, string)'
```

## Minimal repro

```csharp
// .NET 11, C# 15 (SDK 11.0.100), <Nullable>enable</Nullable>
public record BookDto(string? Id, string Name, string Genre, string Author);
public record struct PointRS(int X, int Y);

public static class Cases
{
    public static void Run()
    {
        var a = new BookDto { Id = "1", Name = "n", Genre = "g", Author = "a" };     // CS7036
        var c = new PointRS { X = 1, Y = 2 };                                       // compiles
        var d = new BookDto("1", "n", "g", "a") { Name = "override" };              // compiles
    }
}
```

`dotnet build` reports CS7036 on `a` only. `c` compiles because every struct has an implicit parameterless constructor that zero-initializes it, positional `record struct` included. `d` compiles because the constructor call is satisfied and the initializer then overwrites the `init` property, so `d.Name` is `"override"`.

## Fix 1: call the primary constructor

This is the fix for most code, and the one the accepted answer on Stack Overflow gives:

```csharp
// .NET 11, C# 15
return new BookDto(entity.Id, entity.Name, entity.Genre, entity.Author);
```

If four positional strings in a row make you nervous about swapping `Genre` and `Author`, use named arguments. They read like the initializer you wanted and the compiler checks every name:

```csharp
// .NET 11, C# 15
return new BookDto(Id: entity.Id, Name: entity.Name, Genre: entity.Genre, Author: entity.Author);
```

The parameter names are the property names (`Id`, not `id`), because the positional parameters double as property declarations. Named arguments also let you reorder (`new BookDto(Name: ..., Id: ..., ...)`) in normal code, with one exception covered under the gotchas below.

Inside an EF Core query the constructor form works as a **final** projection. With EF Core 11.0.1 on SQLite:

```csharp
// .NET 11, EF Core 11.0.1
var books = db.Books
    .Select(b => new BookDto(b.Id, b.Name, b.Genre, b.Author))
    .ToList();
```

```sql
SELECT "b"."Id", "b"."Name", "b"."Genre", "b"."Author" FROM "Books" AS "b"
```

The problem starts when you keep composing after the `Select`.

## Fix 2: a nominal record with `required init` properties

If you want the `{ Name = ... }` syntax, or you build reusable `IQueryable<BookDto>` pieces that callers filter and sort later, declare the properties explicitly instead of positionally:

```csharp
// .NET 11, C# 15
public record BookDto
{
    public required string? Id { get; init; }
    public required string Name { get; init; }
    public required string Genre { get; init; }
    public required string Author { get; init; }
}

var dto = new BookDto { Id = entity.Id, Name = entity.Name, Genre = entity.Genre, Author = entity.Author };
```

You keep value equality, `with` expressions, and the generated `ToString`. You lose deconstruction (`var (id, name, _, _) = dto;`) unless you write a `Deconstruct` method yourself. `required` keeps the safety the positional form gave you: forget `Author` in the initializer and you get [CS9035 instead of a silently null property](/2026/07/fix-cs9035-required-member-must-be-set-in-the-object-initializer/).

This is the shape EF Core composes on. The same filter that fails for the positional record translates cleanly:

```csharp
// .NET 11, EF Core 11.0.1
var q = db.Books
    .Select(b => new BookDto { Id = b.Id, Name = b.Name, Genre = b.Genre, Author = b.Author })
    .Where(d => d.Name == "Dune")
    .OrderBy(d => d.Author);
```

```sql
SELECT "b"."Id", "b"."Name", "b"."Genre", "b"."Author" FROM "Books" AS "b" WHERE "b"."Name" = 'Dune' ORDER BY "b"."Author"
```

## Fix 3: add a parameterless constructor that chains to the primary one

You can keep the positional record and add the missing constructor. A record with a parameter list requires every other constructor to chain to the primary one, or you get CS8862:

```csharp
// .NET 11, C# 15
public record BookDto(string? Id, string Name, string Genre, string Author)
{
    public BookDto() { }
    // error CS8862: A constructor declared in a type with parameter list must have 'this' constructor initializer.
}
```

The working version passes placeholder values:

```csharp
// .NET 11, C# 15
public record BookDto(string? Id, string Name, string Genre, string Author)
{
    public BookDto() : this(null, "", "", "") { }
}

var dto = new BookDto { Id = entity.Id, Name = entity.Name, Genre = entity.Genre, Author = entity.Author };
```

This compiles, and EF Core 11 translates `.Where(d => d.Name == "Dune")` after it. The cost is that the compiler no longer forces anyone to set anything: `new BookDto { Id = "1" }` is valid and leaves `Name` as `""`. Prefer fix 2 unless something else (a serializer, a mapping library, an API you do not control) insists on a positional record.

## Fix 4: default values on the positional parameters

Giving every parameter a default value also makes the initializer compile, because `new BookDto { ... }` can now call the primary constructor with all defaults:

```csharp
// .NET 11, C# 15
public record BookDto(string? Id = null, string Name = "", string Genre = "", string Author = "");

var dto = new BookDto { Id = entity.Id, Name = entity.Name }; // compiles, Genre and Author are ""
```

Same trade-off as fix 3, and one more catch: inside an expression tree (any `IQueryable` lambda) this only compiles on C# 14 or later. Building the same project with `-p:LangVersion=13` reports:

```text
error CS0854: An expression tree may not contain a call or invocation that uses optional arguments
```

C# 14 added support for optional and named arguments in expression trees ([csharplang#9246](https://github.com/dotnet/csharplang/issues/9246)), so with the default language version of a `net10.0` or `net11.0` project the error is gone. A library that multi-targets or pins `LangVersion` lower will still hit it. The [compiler error reference page](https://learn.microsoft.com/en-us/dotnet/csharp/language-reference/compiler-messages/expression-tree-restrictions) still lists CS0854 without a version note, so do not take it as proof either way; check your effective `LangVersion`.

## Gotcha: EF Core cannot filter on a constructor-built DTO

This is the reason the choice between fix 1 and fix 2 matters beyond syntax. Each case below is a single query against SQLite with EF Core 11.0.1:

| Projection | Then | Result |
| --- | --- | --- |
| `new BookDto(b.Id, b.Name, b.Genre, b.Author)` | `ToList()` | OK |
| `new BookDto(Id: b.Id, Name: b.Name, ...)` (named, in order) | `ToList()` | OK |
| `new BookDto(b.Id, b.Name, b.Genre, b.Author)` | `.Where(d => d.Name == "Dune")` | `InvalidOperationException` |
| `new BookDto(b.Id, b.Name, b.Genre, b.Author)` | `.OrderBy(d => d.Author)` | `InvalidOperationException` |
| `new BookDto(b.Id, b.Name, b.Genre, b.Author)` | `.Count(d => d.Genre == "SF")` | `InvalidOperationException` |
| `new BookDto(...) { Name = b.Name.ToUpper() }` | `ToList()` | OK, SQL selects `upper("b"."Name")` |
| nominal `required init` record, all members set | `.Where(...).OrderBy(...)` | OK |
| positional + chained parameterless ctor, all members set | `.Where(d => d.Name == "Dune")` | OK |
| positional with defaults, all members set | `.Where(d => d.Name == "Dune")` | OK |
| positional with defaults, only `Id` set | `.Where(d => d.Name == "")` | `InvalidOperationException` |
| positional + chained parameterless ctor, only `Id` set | `.Where(d => d.Name == "")` | `InvalidOperationException` |

The exception text for the `Where` case:

```text
System.InvalidOperationException: The LINQ expression 'DbSet<Book>()
    .Where(b => new BookDto(
        b.Id,
        b.Name,
        b.Genre,
        b.Author
    ).Name == "Dune")' could not be translated. Either rewrite the query in a form that can be translated, or switch to client evaluation explicitly by inserting a call to 'AsEnumerable', 'AsAsyncEnumerable', 'ToList', or 'ToListAsync'.
```

The pattern is consistent: EF Core can map `d.Name` back to a column only when `Name` was **assigned as a member** in the projection (a `MemberInitExpression` binding). A constructor argument is just an argument; EF Core has no way to know that parameter `Name` ends up in property `Name`, even though for a record it always does. Members you leave out of the initializer have the same problem, because EF Core cannot see the value the constructor put there. Anonymous types work with constructor syntax only because the C# compiler records the parameter-to-property mapping in `NewExpression.Members` for them, and it does not do that for records.

So if the DTO projection lives in a repository method that returns `IQueryable<BookDto>`, use fix 2. If you project at the very end and call `ToList()`, fix 1 is fine. For the wider set of record rules in EF Core (entities, owned types, complex properties), see [how to use records with EF Core 11 correctly](/2026/04/how-to-use-records-with-ef-core-11-correctly/), and if a projection throws at materialization time instead of translation time, [the "Nullable object must have a value" fix](/2026/09/fix-nullable-object-must-have-a-value-in-an-ef-core-11-projection/) covers that failure.

## Gotcha: out-of-order named arguments inside a query

Named arguments in any order are fine in normal code. Inside an expression tree, C# 15 still rejects them out of position:

```csharp
// .NET 11, C# 15
Expression<Func<Book, BookDto>> e =
    b => new BookDto(Name: b.Name, Id: b.Id, Genre: b.Genre, Author: b.Author);
// error CS9307: An expression tree may not contain a named argument specification out of position
```

Keep the declaration order (`Id`, `Name`, `Genre`, `Author`) and the same lambda compiles and translates.

## Gotcha: `record struct` hides the mistake instead of reporting it

Change `record` to `record struct` and CS7036 disappears, because `new PointRS { X = 1 }` now calls the struct's implicit zero-initializing constructor. Any property you forget in the initializer is silently `0`, `false`, or `null`. That makes a positional `record struct` a poor fit for a DTO whose fields are all mandatory; if you are picking between the forms anyway, the [record vs class vs struct decision matrix](/2026/05/record-vs-class-vs-struct-in-csharp-a-decision-matrix/) walks through the trade-offs.

## Gotcha: `with` is not an initializer workaround

`existing with { Name = "x" }` copies an instance you already have, so it needs a constructed `BookDto` to start from. It cannot replace the first construction. What it does is covered in [what a C# `with` expression actually copies](/2026/10/what-does-a-csharp-with-expression-actually-copy/).

## Which fix to pick

1. Mapping in memory or as the last step of a query: call the constructor (fix 1), with named arguments if the parameter types repeat.
2. DTO that callers filter, sort, or page through `IQueryable`: nominal record with `required init` properties (fix 2).
3. Positional record you cannot change the shape of, but need initializer syntax: chained parameterless constructor (fix 3), accepting that nothing is enforced.
4. Defaults on the parameters (fix 4) only when the defaults are genuinely meaningful values, not placeholders.

## Related

- [Fix CS9035 "Required member must be set in the object initializer"](/2026/07/fix-cs9035-required-member-must-be-set-in-the-object-initializer/)
- [How to use records with EF Core 11 correctly](/2026/04/how-to-use-records-with-ef-core-11-correctly/)
- [Record vs class vs struct in C#: a decision matrix](/2026/05/record-vs-class-vs-struct-in-csharp-a-decision-matrix/)
- [What does a C# `with` expression actually copy?](/2026/10/what-does-a-csharp-with-expression-actually-copy/)
- [Fix "Nullable object must have a value" in an EF Core 11 projection](/2026/09/fix-nullable-object-must-have-a-value-in-an-ef-core-11-projection/)

## Sources

- [Stack Overflow: How can I prevent CS7036 error when initializing a record object?](https://stackoverflow.com/questions/79882034)
- [Records (C# reference), positional syntax for property definition](https://learn.microsoft.com/en-us/dotnet/csharp/language-reference/builtin-types/record)
- [Object and collection initializers (C# programming guide)](https://learn.microsoft.com/en-us/dotnet/csharp/programming-guide/classes-and-structs/object-and-collection-initializers)
- [Errors and warnings for expression tree restrictions](https://learn.microsoft.com/en-us/dotnet/csharp/language-reference/compiler-messages/expression-tree-restrictions)
- [csharplang#9246: Support optional and named arguments in Expression trees](https://github.com/dotnet/csharplang/issues/9246)
- [Roslyn language feature status](https://github.com/dotnet/roslyn/blob/main/docs/Language%20Feature%20Status.md)
- [EF Core: client vs. server evaluation](https://learn.microsoft.com/en-us/ef/core/querying/client-eval)
