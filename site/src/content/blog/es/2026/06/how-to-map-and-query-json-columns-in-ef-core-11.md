---
title: "Cómo mapear y consultar columnas JSON en EF Core 11"
description: "Mapea un tipo anidado a una sola columna JSON con ComplexProperty(...).ToJson(), deja que EF Core 11 lo almacene en el tipo json nativo de SQL Server 2025 y luego consúltalo con LINQ que se traduce a JSON_VALUE, JSON_CONTAINS y JSON_PATH_EXISTS."
pubDate: 2026-06-23
template: how-to
tags:
  - "how-to"
  - "ef-core"
  - "ef-core-11"
  - "json"
  - "sql-server"
  - "dotnet-11"
lang: "es"
translationOf: "2026/06/how-to-map-and-query-json-columns-in-ef-core-11"
translatedBy: "claude"
translationDate: 2026-06-23
---

Mapea `Blog.Details` con `ComplexProperty(b => b.Details, d => d.ToJson())`. EF Core guarda `Viewers` y `Description` juntos en `Details` y el `string[]` de `Tags` en un arreglo JSON independiente. Usa `b.Details.Viewers > 3` para filtrar por un valor numérico, `b.Tags.Contains("ef-core")` para buscar en el arreglo y `EF.Functions.JsonPathExists` para comprobar si existe una clave.

Los ejemplos usan `Microsoft.EntityFrameworkCore.SqlServer` 11.0.0 en un proyecto de consola de .NET 11 con C# 14, tipos de referencia anulables y directivas `using` implícitas habilitadas. Las cuatro consultas `SELECT` y la definición de la tabla se generaron sin conexión. No se ejecutó SQL ni se midió el rendimiento.

## Dos formas de mapear una columna a JSON, y por qué ahora se prefiere una

EF Core ha podido poner un objeto .NET anidado en una sola columna JSON desde hace tiempo, pero históricamente la única forma era mediante *tipos de entidad propios* (owned): `OwnsOne(...).ToJson()`. Eso sigue funcionando. El problema es que los tipos propios son tipos de entidad por debajo, así que arrastran identidad y semántica de referencia, lo que se filtra en tu código de formas sorprendentes.

A partir de EF Core 10 y estabilizado aún más en 11, la herramienta de modelado recomendada es el *tipo complejo*. Un tipo complejo no tiene clave, ni identidad, y tiene semántica de valor, que es exactamente lo que es un documento JSON dentro de una fila. Marca el tipo con `[ComplexType]` (o configúralo de forma fluida) y llama a `ToJson()`:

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

Aquí caen dos cosas en JSON. `Details` se convierte en columna JSON porque lo pediste con `ToJson()`. `Tags` se convierte en columna JSON automáticamente: EF mapea las colecciones de primitivos (`string[]`, `List<int>`, etc.) a una columna de arreglo JSON sin ninguna configuración, un comportamiento que existe desde EF Core 8.

## El tipo de datos json nativo, y cuándo lo obtienes

Empieza `Program.cs` con el código siguiente. `UseCompatibilityLevel(170)` indica a EF que genere SQL para SQL Server 2025. No comprueba la versión del servidor ni cambia el nivel de compatibilidad de la base de datos. Para ver el SQL no hace falta una cadena de conexión.

```csharp
// Program.cs
using Microsoft.EntityFrameworkCore;

var options = new DbContextOptionsBuilder<BlogsContext>()
    .UseSqlServer(sql => sql.UseCompatibilityLevel(170))
    .Options;
using var context = new BlogsContext(options);
Console.WriteLine(context.Database.GenerateCreateScript());
```

`GenerateCreateScript()` muestra el esquema que EF crearía para este modelo.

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

En el nivel 170, el proveedor elige el tipo nativo `json` para ambas columnas. En el nivel 160, el mismo modelo produjo columnas `nvarchar(max)` y la consulta de etiquetas usó `OPENJSON`. Comprueba qué funciones admite tu servidor antes de ejecutar la consulta.

## Configurando el mapeo, paso a paso

1. Guarda el modelo y el contexto en `Blog.cs`. Usa `ComplexProperty` para un solo objeto y `ComplexCollection` para una colección de objetos complejos. El arreglo de valores primitivos `Tags` no necesita ninguno de los dos métodos.
2. Comprueba los nombres y los tipos de las columnas con `GenerateCreateScript()`. Esto no aplica ninguna migración.
3. Añade los cuatro ejemplos de consulta al final de `Program.cs` y ejecuta `dotnet run` para ver el SQL.

## Consultando dentro del documento con LINQ

Cada consulta sigue siendo un `IQueryable<Blog>`. `ToQueryString()` permite ver la traducción sin recuperar filas. Para obtener resultados en una aplicación, configura una conexión y usa, por ejemplo, `await popular.ToListAsync()` en la primera consulta.

Filtrar sobre un escalar anidado lee a través de `JSON_VALUE` con una cláusula `RETURNING` tipada:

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

`RETURNING int` coincide con el tipo de `Viewers`, así que la comparación es numérica.

### Buscar en una colección de primitivos: Contains se convierte en JSON_CONTAINS

Para este literal de cadena no nulo, EF Core 11 genera `JSON_CONTAINS` en el nivel 170.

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

Fíjate en los dos argumentos. Es el SQL que genera EF, aunque la referencia de Microsoft para `JSON_CONTAINS` aún exige una ruta y un comodín cuando la ruta apunta a un arreglo. Comprueba si tu versión de SQL Server acepta esta forma. Para ver cuándo usa EF `OPENJSON`, consulta [EF Core 11 y JSON_CONTAINS](/es/2026/04/efcore-11-json-contains-sql-server-2025/).

### Búsqueda con ruta y modo específicos: EF.Functions.JsonContains

Para buscar el número `8` en la ruta `$.Viewers`, pasa el objeto `Details`. La extensión `JsonContains` de SQL Server devuelve un `int` en C#, así que compara el resultado con `1`. Microsoft indica que `JSON_CONTAINS` ya está disponible de forma general en SQL Server 2025. La API de EF Core 11.0.0 sigue siendo experimental y provoca el error de compilación `EF9106`. Las directivas `#pragma` lo suprimen solo para esta consulta.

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

Para esta comparación escalar también puedes usar `b.Details.Viewers == 8` sin recurrir a la API experimental. Llama a la función directamente cuando necesites especificar la ruta o el modo de búsqueda.

### ¿Existe esta ruta?: EF.Functions.JsonPathExists

`JsonPathExists` devuelve un `bool` en C#. SQL Server admite `JSON_PATH_EXISTS` desde la versión 2022. La clave existe incluso en `{"Description":null}`. Si necesitas un valor no nulo, usa `b.Details.Description != null`.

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

## Actualizando dentro del documento sin cargarlo

Escribir en una columna JSON tiene dos modos. El familiar es el seguimiento de cambios: cargas la entidad, mutas la propiedad anidada, llamas a `SaveChanges`. EF serializa el documento actualizado y escribe la columna. Eso está bien para una fila.

Guarda este ejemplo en un archivo aparte. Si llamas al método con un contexto conectado, incrementará `Viewers` en **todos los blogs**. El ejemplo sin conexión solo compila el método.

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

El siguiente `UPDATE` ilustra el uso de `json.modify()` en SQL Server 2025. `ExecuteUpdateAsync` ejecuta la actualización en cuanto lo llamas, por lo que este SQL no procede de `ToQueryString()`. La posibilidad de modificar el dato en el mismo espacio depende del valor.

```sql
UPDATE [b]
SET [Details].modify('$.Viewers', JSON_VALUE([b].[Details], '$.Viewers' RETURNING int) + 1)
FROM [Blogs] AS [b]
```

Un requisito firme: `ExecuteUpdate` en JSON solo funciona cuando el tipo está mapeado como un *tipo complejo*. No funciona para tipos de entidad propios. Esta es la razón más concreta para preferir tipos complejos en código nuevo, y el compromiso más amplio entre [`ExecuteUpdate` y cargar entidades para luego llamar a SaveChanges](/es/2026/06/ef-core-executeupdate-vs-loading-entities-and-savechanges/) también aplica aquí.

## Las columnas JSON ahora funcionan con herencia TPT y TPC

Hasta EF Core 11, los tipos complejos y las columnas JSON no podían usarse en tipos de entidad que usaban herencia tabla por tipo (TPT) o tabla por tipo concreto (TPC). Esa restricción desapareció en 11. Puedes mapear una propiedad JSON en un tipo base y usarla en toda la jerarquía:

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

Si mantienes un modelo de dominio con una jerarquía de herencia real, este es el cambio que te permite conservar TPT/TPC y aun así modelar como documento las partes compartidas y estructuradas de cada entidad.

## Casos límite que muerden

**Objetos compartidos.** `BlogDetails` no tiene identidad propia en EF, pero es una clase de C#. Si asignas la misma instancia a dos blogs, ambos comparten una referencia. Usa instancias distintas o [records inmutables](/es/2026/04/how-to-use-records-with-ef-core-11-correctly/) para evitar cambios accidentales.

**Los tipos complejos struct aún no pueden estar en colecciones.** EF Core 10 agregó soporte de `struct` y `record struct` para tipos complejos, lo que encaja bien con su semántica de valor. Pero una *colección* de tipos complejos struct no está soportada actualmente. Usa una clase si el tipo anidado vive en una lista.

**Valores nulos.** `Details` es obligatorio, así que su columna es `NOT NULL`. Que `Description` admita `null` dentro del documento no hace que la columna sea opcional.

**Migraciones.** Si subes el nivel de compatibilidad de EF a 170, la siguiente migración puede cambiar las columnas JSON existentes de `nvarchar(max)` a `json`. Revísala antes de aplicarla.

**Índices.** SQL Server 2025 admite `CREATE JSON INDEX` en columnas de tipo `json` nativo. Comprueba el plan de ejecución real con datos representativos antes de sacar conclusiones sobre el rendimiento. Consulta también los [planes de consulta al migrar de EF Core 6 a 11](/es/2026/06/migrate-ef-core-6-to-ef-core-11-breaking-changes/).

Distingue entre la columna y la ruta dentro de ella. Pasa `b.Details` como documento y empieza la ruta en su raíz, por ejemplo `$.Viewers`. Usa `b.Tags` para el arreglo independiente.

## Fuentes

- [What's New in EF Core 11: complex types and JSON with TPT/TPC, JsonPathExists, JSON_CONTAINS](https://learn.microsoft.com/en-us/ef/core/what-is-new/ef-core-11.0/whatsnew)
- [What's New in EF Core 10: native json data type, complex types ToJson, ExecuteUpdate for JSON](https://learn.microsoft.com/en-us/ef/core/what-is-new/ef-core-10.0/whatsnew)
- [SQL Server json data type and the modify() method](https://learn.microsoft.com/en-us/sql/t-sql/data-types/json-data-type)
- [JSON_CONTAINS (Transact-SQL)](https://learn.microsoft.com/en-us/sql/t-sql/functions/json-contains-transact-sql)
- [JSON_PATH_EXISTS (Transact-SQL)](https://learn.microsoft.com/en-us/sql/t-sql/functions/json-path-exists-transact-sql)
