---
title: "EF Core 11 traduz Contains para JSON_CONTAINS no SQL Server 2025"
description: "EF Core 11 traduz automaticamente LINQ Contains sobre coleções JSON para a nova função JSON_CONTAINS do SQL Server 2025, e adiciona EF.Functions.JsonContains para queries com path e modos específicos que conseguem bater num índice JSON."
pubDate: 2026-04-20
tags:
  - "dotnet-11"
  - "ef-core-11"
  - "sql-server"
  - "json"
  - "linq"
lang: "pt-br"
translationOf: "2026/04/efcore-11-json-contains-sql-server-2025"
translatedBy: "claude"
translationDate: 2026-04-24
---

Para buscar uma tag em um array JSON, use `b.Tags.Contains("ef-core")`. No nível de compatibilidade 170, o EF Core 11 traduz esse predicado para a função [`JSON_CONTAINS`](https://learn.microsoft.com/en-us/sql/t-sql/functions/json-contains-transact-sql) do SQL Server 2025. Para procurar o número `8` no caminho `$.Rating` de outro documento, use `EF.Functions.JsonContains`.

As notas do [EF Core 11 Preview 3](https://github.com/dotnet/core/blob/main/release-notes/11.0/preview/preview3/efcore.md) anunciaram `EF.Functions.JsonContains`. Os exemplos usam a versão estável 11.0.0 do pacote `Microsoft.EntityFrameworkCore.SqlServer` em um projeto de console do .NET 11 com C# 14, tipos de referência anuláveis e diretivas `using` implícitas habilitados. A API de chamada direta ainda é experimental nessa versão.

## Optando pelo nível de compatibilidade do SQL Server 2025

Comece o arquivo `Program.cs` com dois contextos para comparar a mesma consulta nos níveis 160 e 170. `UseCompatibilityLevel` indica ao EF qual SQL gerar. O método não se conecta ao servidor nem altera o nível de compatibilidade do banco de dados.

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

`ToQueryString()` gera o SQL offline. Os exemplos dispensam a string de conexão e não executam o SQL.

## Como o Contains fica agora

Salve o modelo e o contexto em `Blog.cs`. `Tags` contém uma lista de strings e `JsonData` armazena um documento JSON separado, como `{"Rating":8}`.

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

Deixe o EF mapear `Tags` por convenção. Para esse modelo, o EF escolheu `nvarchar(max)` no nível 160 e `json` no nível 170. Com `.Property(b => b.Tags).HasColumnType("json")`, o EF Core 11.0.0 não conseguiu traduzir o predicado a seguir em nenhum dos dois níveis.

Acrescente este código ao final de `Program.cs` e execute `dotnet run`.

```csharp
static IQueryable<Blog> WithTag(BlogsContext context)
    => context.Blogs.Where(b => b.Tags.Contains("ef-core"));

Console.WriteLine(WithTag(context160).ToQueryString());
Console.WriteLine(WithTag(context170).ToQueryString());
```

No nível 160, o EF usa `OPENJSON` para ler os elementos do array.

```sql
SELECT [b].[Id], [b].[JsonData], [b].[Name], [b].[Tags]
FROM [Blogs] AS [b]
WHERE N'ef-core' IN (
    SELECT [t].[value]
    FROM OPENJSON([b].[Tags]) WITH ([value] nvarchar(max) '$') AS [t]
)
```

No nível 170, o EF passa o array e o literal de string Unicode `N'ef-core'` diretamente para `JSON_CONTAINS`.

```sql
SELECT [b].[Id], [b].[JsonData], [b].[Name], [b].[Tags]
FROM [Blogs] AS [b]
WHERE JSON_CONTAINS([b].[Tags], N'ef-core') = 1
```

Aqui o EF gera uma chamada com dois argumentos. Na seção *Limitations* da referência de `JSON_CONTAINS`, a Microsoft exige um caminho e, se ele apontar para um array, um curinga. Verifique se a sua versão do SQL Server aceita a chamada com dois argumentos. Só pelo SQL gerado não dá para saber se o otimizador vai usar um [índice JSON](https://learn.microsoft.com/en-us/sql/t-sql/statements/create-json-index-transact-sql).

## Quando você precisa de um path ou um modo de busca

O método recebe o documento, o valor procurado e, opcionalmente, um caminho e um modo de busca. Em C#, ele retorna um `int`, então `== 1` verifica se houve uma correspondência. Aqui a consulta procura o número `8` na propriedade `Rating`.

Acrescente este bloco ao final de `Program.cs`. Na versão 11.0.0, chamar `EF.Functions.JsonContains` causa o erro de compilação `EF9106`. As duas diretivas `#pragma` suprimem o erro apenas para essa consulta. O exemplo de LINQ com `Contains` dispensa essas diretivas.

```csharp
#pragma warning disable EF9106
var ratedEights = context170.Blogs
    .Where(b => EF.Functions.JsonContains(b.JsonData, 8, "$.Rating") == 1);
#pragma warning restore EF9106
Console.WriteLine(ratedEights.ToQueryString());
```

Execute `dotnet run` de novo para exibir também a terceira consulta.

```sql
SELECT [b].[Id], [b].[JsonData], [b].[Name], [b].[Tags]
FROM [Blogs] AS [b]
WHERE JSON_CONTAINS([b].[JsonData], 8, N'$.Rating') = 1
```

Para verificar se a chave existe independentemente do valor, use [`EF.Functions.JsonPathExists`](https://learn.microsoft.com/en-us/ef/core/what-is-new/ef-core-11.0/whatsnew). As [novidades do EF Core 11](https://learn.microsoft.com/en-us/ef/core/what-is-new/ef-core-11.0/whatsnew) explicam quando o EF recorre a `OPENJSON` se os valores puderem ser nulos.
