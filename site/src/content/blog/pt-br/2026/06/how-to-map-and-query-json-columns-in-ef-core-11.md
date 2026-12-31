---
title: "Como mapear e consultar colunas JSON no EF Core 11"
description: "Mapeie um tipo aninhado para uma única coluna JSON com ComplexProperty(...).ToJson(), deixe o EF Core 11 armazená-lo no tipo json nativo do SQL Server 2025 e depois consulte-o com LINQ que se traduz em JSON_VALUE, JSON_CONTAINS e JSON_PATH_EXISTS."
pubDate: 2026-06-23
template: how-to
tags:
  - "how-to"
  - "ef-core"
  - "ef-core-11"
  - "json"
  - "sql-server"
  - "dotnet-11"
lang: "pt-br"
translationOf: "2026/06/how-to-map-and-query-json-columns-in-ef-core-11"
translatedBy: "claude"
translationDate: 2026-06-23
---

Mapeie `Blog.Details` com `ComplexProperty(b => b.Details, d => d.ToJson())`. O EF Core armazena `Viewers` e `Description` juntos em `Details` e o `string[]` de `Tags` em um array JSON separado. Use `b.Details.Viewers > 3` para filtrar por um valor numérico, `b.Tags.Contains("ef-core")` para buscar no array e `EF.Functions.JsonPathExists` para verificar se uma chave existe.

Os exemplos usam `Microsoft.EntityFrameworkCore.SqlServer` 11.0.0 em um projeto de console do .NET 11 com C# 14, tipos de referência anuláveis e diretivas `using` implícitas habilitadas. As quatro consultas `SELECT` e a definição da tabela foram geradas offline. Nenhum comando SQL foi executado e o desempenho não foi medido.

## Duas formas de mapear uma coluna para JSON, e por que uma agora é preferida

O EF Core já consegue colocar um objeto .NET aninhado em uma única coluna JSON há algum tempo, mas historicamente a única forma era por meio de *tipos de entidade owned*: `OwnsOne(...).ToJson()`. Isso ainda funciona. O problema é que os tipos owned são tipos de entidade por baixo, então carregam identidade e semântica de referência, o que vaza para o seu código de formas surpreendentes.

A partir do EF Core 10 e estabilizado ainda mais no 11, a ferramenta de modelagem recomendada é o *tipo complexo*. Um tipo complexo não tem chave, nem identidade, e tem semântica de valor, que é exatamente o que um documento JSON dentro de uma linha é. Marque o tipo com `[ComplexType]` (ou configure-o de forma fluente) e chame `ToJson()`:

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

Duas coisas caem em JSON aqui. `Details` se torna uma coluna JSON porque você pediu com `ToJson()`. `Tags` se torna uma coluna JSON automaticamente: o EF mapeia coleções de primitivos (`string[]`, `List<int>` e assim por diante) para uma coluna de array JSON sem nenhuma configuração, um comportamento que existe desde o EF Core 8.

## O tipo de dados json nativo, e quando você o obtém

Comece o arquivo `Program.cs` com o código a seguir. `UseCompatibilityLevel(170)` orienta o EF a gerar SQL para o SQL Server 2025. Essa opção não verifica a versão do servidor nem altera o nível de compatibilidade do banco de dados. Você pode inspecionar o SQL sem uma cadeia de conexão.

```csharp
// Program.cs
using Microsoft.EntityFrameworkCore;

var options = new DbContextOptionsBuilder<BlogsContext>()
    .UseSqlServer(sql => sql.UseCompatibilityLevel(170))
    .Options;
using var context = new BlogsContext(options);
Console.WriteLine(context.Database.GenerateCreateScript());
```

`GenerateCreateScript()` mostra o esquema que o EF criaria para esse modelo.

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

No nível 170, o provedor escolhe o tipo nativo `json` para as duas colunas. No nível 160, o mesmo modelo gerou colunas `nvarchar(max)` e a consulta de tags usou `OPENJSON`. Confira quais recursos o servidor oferece antes de executar a consulta.

## Configurando o mapeamento, passo a passo

1. Salve o modelo e o contexto em `Blog.cs`. Use `ComplexProperty` para um único objeto e `ComplexCollection` para uma coleção de objetos complexos. O array de valores primitivos `Tags` dispensa ambos os métodos.
2. Confira os nomes e os tipos das colunas com `GenerateCreateScript()`. Essa chamada não aplica nenhuma migração.
3. Acrescente os quatro exemplos de consulta ao final de `Program.cs` e execute `dotnet run` para exibir o SQL.

## Consultando dentro do documento com LINQ

Cada consulta continua sendo um `IQueryable<Blog>`. `ToQueryString()` permite inspecionar a tradução sem buscar as linhas. Para obter resultados em uma aplicação, configure uma conexão e use, por exemplo, `await popular.ToListAsync()` na primeira consulta.

Filtrar sobre um escalar aninhado lê através de `JSON_VALUE` com uma cláusula `RETURNING` tipada:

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

`RETURNING int` corresponde ao tipo de `Viewers`, portanto a comparação é numérica.

### Pesquisar uma coleção de primitivos: Contains se torna JSON_CONTAINS

Para esse literal de string não nulo, o EF Core 11 gera `JSON_CONTAINS` no nível 170.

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

Observe os dois argumentos. Esse é o SQL gerado pelo EF, mas a referência da Microsoft para `JSON_CONTAINS` ainda exige um caminho e um curinga quando o caminho aponta para um array. Confira se a sua versão do SQL Server aceita essa forma. Para entender quando o EF usa `OPENJSON`, veja o [artigo sobre EF Core 11 e JSON_CONTAINS](/pt-br/2026/04/efcore-11-json-contains-sql-server-2025/).

### Pesquisa com caminho e modo específicos: EF.Functions.JsonContains

Para procurar o número `8` no caminho `$.Viewers`, passe o objeto `Details`. A extensão `JsonContains` do SQL Server retorna um `int` em C#, então compare o resultado com `1`. Segundo a Microsoft, `JSON_CONTAINS` já está em disponibilidade geral no SQL Server 2025. A API do EF Core 11.0.0 ainda é experimental e gera o erro de compilação `EF9106`. As diretivas `#pragma` suprimem o erro apenas nessa consulta.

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

Para essa comparação escalar, também é possível usar `b.Details.Viewers == 8` sem recorrer à API experimental. Chame a função diretamente quando precisar especificar o caminho ou o modo de pesquisa.

### Esse caminho existe?: EF.Functions.JsonPathExists

`JsonPathExists` retorna um `bool` em C#. O SQL Server oferece suporte a `JSON_PATH_EXISTS` desde a versão 2022. A chave existe mesmo em `{"Description":null}`. Se precisar de um valor não nulo, use `b.Details.Description != null`.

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

## Atualizando dentro do documento sem carregá-lo

Escrever em uma coluna JSON tem dois modos. O familiar é o rastreamento de mudanças: você carrega a entidade, muta a propriedade aninhada, chama `SaveChanges`. O EF serializa o documento atualizado e escreve a coluna. Isso é bom para uma linha.

Guarde este exemplo em um arquivo separado. Se você chamar o método com um contexto conectado, ele incrementará `Viewers` em **todos os blogs**. O exemplo offline apenas compila o método.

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

O `UPDATE` a seguir ilustra o uso de `json.modify()` no SQL Server 2025. `ExecuteUpdateAsync` executa a atualização assim que é chamado, portanto esse SQL não vem de `ToQueryString()`. A possibilidade de alterar o dado no mesmo espaço depende do valor.

```sql
UPDATE [b]
SET [Details].modify('$.Viewers', JSON_VALUE([b].[Details], '$.Viewers' RETURNING int) + 1)
FROM [Blogs] AS [b]
```

Um requisito firme: `ExecuteUpdate` em JSON só funciona quando o tipo é mapeado como um *tipo complexo*. Não funciona para tipos de entidade owned. Esta é a razão mais concreta para preferir tipos complexos em código novo, e o compromisso mais amplo entre [`ExecuteUpdate` e carregar entidades para depois chamar SaveChanges](/pt-br/2026/06/ef-core-executeupdate-vs-loading-entities-and-savechanges/) também se aplica aqui.

## As colunas JSON agora funcionam com herança TPT e TPC

Até o EF Core 11, os tipos complexos e as colunas JSON não podiam ser usados em tipos de entidade que usavam herança tabela por tipo (TPT) ou tabela por tipo concreto (TPC). Essa restrição acabou no 11. Você pode mapear uma propriedade JSON em um tipo base e usá-la em toda a hierarquia:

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

Se você mantém um modelo de domínio com uma hierarquia de herança real, esta é a mudança que permite manter TPT/TPC e ainda assim modelar como documento as partes compartilhadas e estruturadas de cada entidade.

## Casos limítrofes que mordem

**Objetos compartilhados.** `BlogDetails` não tem identidade própria no EF, mas é uma classe em C#. Se você atribuir a mesma instância a dois blogs, ambos compartilharão a referência. Use instâncias separadas ou [records imutáveis](/pt-br/2026/04/how-to-use-records-with-ef-core-11-correctly/) para evitar alterações acidentais.

**Tipos complexos struct ainda não podem estar em coleções.** O EF Core 10 adicionou suporte de `struct` e `record struct` para tipos complexos, o que combina bem com sua semântica de valor. Mas uma *coleção* de tipos complexos struct não é suportada atualmente. Use uma classe se o tipo aninhado vive em uma lista.

**Nulabilidade.** `Details` é obrigatório, por isso a coluna é `NOT NULL`. O fato de `Description` aceitar `null` dentro do documento não torna a coluna opcional.

**Migrações.** Ao elevar o nível de compatibilidade do EF para 170, a próxima migração pode mudar o tipo das colunas JSON existentes de `nvarchar(max)` para `json`. Revise a migração antes de aplicá-la.

**Índices.** O SQL Server 2025 aceita `CREATE JSON INDEX` em colunas do tipo `json` nativo. Verifique o plano de execução real com dados representativos antes de tirar conclusões sobre o desempenho. Veja também os [planos de consulta ao migrar do EF Core 6 para o 11](/pt-br/2026/06/migrate-ef-core-6-to-ef-core-11-breaking-changes/).

Diferencie a coluna do caminho dentro dela. Passe `b.Details` como documento e inicie o caminho na raiz, por exemplo `$.Viewers`. Use `b.Tags` para o array separado.

## Fontes

- [What's New in EF Core 11: complex types and JSON with TPT/TPC, JsonPathExists, JSON_CONTAINS](https://learn.microsoft.com/en-us/ef/core/what-is-new/ef-core-11.0/whatsnew)
- [What's New in EF Core 10: native json data type, complex types ToJson, ExecuteUpdate for JSON](https://learn.microsoft.com/en-us/ef/core/what-is-new/ef-core-10.0/whatsnew)
- [SQL Server json data type and the modify() method](https://learn.microsoft.com/en-us/sql/t-sql/data-types/json-data-type)
- [JSON_CONTAINS (Transact-SQL)](https://learn.microsoft.com/en-us/sql/t-sql/functions/json-contains-transact-sql)
- [JSON_PATH_EXISTS (Transact-SQL)](https://learn.microsoft.com/en-us/sql/t-sql/functions/json-path-exists-transact-sql)
