---
title: "EF Core 11 traduce Contains a JSON_CONTAINS en SQL Server 2025"
description: "EF Core 11 traduce automáticamente LINQ Contains sobre colecciones JSON a la nueva función JSON_CONTAINS de SQL Server 2025, y añade EF.Functions.JsonContains para queries con path y modos específicos que pueden golpear un índice JSON."
pubDate: 2026-04-20
tags:
  - "dotnet-11"
  - "ef-core-11"
  - "sql-server"
  - "json"
  - "linq"
lang: "es"
translationOf: "2026/04/efcore-11-json-contains-sql-server-2025"
translatedBy: "claude"
translationDate: 2026-04-24
---

Para buscar una etiqueta en un array JSON, usa `b.Tags.Contains("ef-core")`. Con el nivel de compatibilidad 170, EF Core 11 traduce este predicado a la función [`JSON_CONTAINS`](https://learn.microsoft.com/en-us/sql/t-sql/functions/json-contains-transact-sql) de SQL Server 2025. Para buscar el número `8` en la ruta `$.Rating` de otro documento, usa `EF.Functions.JsonContains`.

Las notas de [EF Core 11 Preview 3](https://github.com/dotnet/core/blob/main/release-notes/11.0/preview/preview3/efcore.md) anunciaron `EF.Functions.JsonContains`. Los ejemplos usan la versión estable 11.0.0 de `Microsoft.EntityFrameworkCore.SqlServer` en un proyecto de consola de .NET 11 con C# 14, tipos de referencia que admiten valores NULL y directivas `using` implícitas habilitadas. La API para llamar directamente a la función sigue siendo experimental en esta versión.

## Activando el nivel de compatibilidad de SQL Server 2025

Empieza `Program.cs` con dos contextos para comparar la misma consulta en los niveles 160 y 170. `UseCompatibilityLevel` indica a EF qué SQL debe generar. El método no se conecta al servidor ni cambia el nivel de compatibilidad de la base de datos.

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

`ToQueryString()` genera el SQL sin conexión. Los ejemplos no necesitan una cadena de conexión ni ejecutan SQL.

## Cómo se ve Contains ahora

Guarda el modelo y el contexto en `Blog.cs`. `Tags` contiene una lista de cadenas y `JsonData` contiene un documento JSON independiente, por ejemplo `{"Rating":8}`.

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

Deja que EF asigne el tipo de columna de `Tags` por convención. Para este modelo, EF eligió `nvarchar(max)` en el nivel 160 y `json` en el 170. Con `.Property(b => b.Tags).HasColumnType("json")`, EF Core 11.0.0 no pudo traducir el siguiente predicado en ninguno de los dos niveles.

Añade este código al final de `Program.cs` y ejecuta `dotnet run`.

```csharp
static IQueryable<Blog> WithTag(BlogsContext context)
    => context.Blogs.Where(b => b.Tags.Contains("ef-core"));

Console.WriteLine(WithTag(context160).ToQueryString());
Console.WriteLine(WithTag(context170).ToQueryString());
```

En el nivel 160, EF usa `OPENJSON` para leer los elementos del array.

```sql
SELECT [b].[Id], [b].[JsonData], [b].[Name], [b].[Tags]
FROM [Blogs] AS [b]
WHERE N'ef-core' IN (
    SELECT [t].[value]
    FROM OPENJSON([b].[Tags]) WITH ([value] nvarchar(max) '$') AS [t]
)
```

En el nivel 170, EF pasa el array y el literal de cadena Unicode `N'ef-core'` directamente a `JSON_CONTAINS`.

```sql
SELECT [b].[Id], [b].[JsonData], [b].[Name], [b].[Tags]
FROM [Blogs] AS [b]
WHERE JSON_CONTAINS([b].[Tags], N'ef-core') = 1
```

Aquí EF genera una llamada con dos argumentos. En el apartado *Limitations* de la referencia de `JSON_CONTAINS`, Microsoft exige una ruta y, si esta apunta a un array, un comodín. Comprueba si tu versión de SQL Server acepta la llamada con dos argumentos. El SQL generado por sí solo no indica si el optimizador usará un [índice JSON](https://learn.microsoft.com/en-us/sql/t-sql/statements/create-json-index-transact-sql).

## Cuando necesitas un path o un modo de búsqueda

El método recibe el documento, el valor que buscas y, opcionalmente, una ruta y un modo de búsqueda. En C# devuelve un `int`, así que `== 1` comprueba si hay una coincidencia. Aquí buscas el número `8` en la propiedad `Rating`.

Añade este bloque al final de `Program.cs`. En la versión 11.0.0, llamar a `EF.Functions.JsonContains` provoca el error de compilación `EF9106`. Las dos directivas `#pragma` lo suprimen solo para esta consulta. El ejemplo de LINQ con `Contains` no las necesita.

```csharp
#pragma warning disable EF9106
var ratedEights = context170.Blogs
    .Where(b => EF.Functions.JsonContains(b.JsonData, 8, "$.Rating") == 1);
#pragma warning restore EF9106
Console.WriteLine(ratedEights.ToQueryString());
```

Vuelve a ejecutar `dotnet run` para imprimir también la tercera consulta.

```sql
SELECT [b].[Id], [b].[JsonData], [b].[Name], [b].[Tags]
FROM [Blogs] AS [b]
WHERE JSON_CONTAINS([b].[JsonData], 8, N'$.Rating') = 1
```

Para comprobar si la clave existe independientemente de su valor, usa [`EF.Functions.JsonPathExists`](https://learn.microsoft.com/en-us/ef/core/what-is-new/ef-core-11.0/whatsnew). Las [novedades de EF Core 11](https://learn.microsoft.com/en-us/ef/core/what-is-new/ef-core-11.0/whatsnew) explican cuándo EF recurre a `OPENJSON` si los valores pueden ser nulos.
