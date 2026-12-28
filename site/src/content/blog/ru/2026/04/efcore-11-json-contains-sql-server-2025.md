---
title: "EF Core 11 транслирует Contains в JSON_CONTAINS на SQL Server 2025"
description: "EF Core 11 автоматически транслирует LINQ Contains по JSON-коллекциям в новую функцию JSON_CONTAINS из SQL Server 2025 и добавляет EF.Functions.JsonContains для запросов с путём и режимом, способных задействовать JSON-индекс."
pubDate: 2026-04-20
tags:
  - "dotnet-11"
  - "ef-core-11"
  - "sql-server"
  - "json"
  - "linq"
lang: "ru"
translationOf: "2026/04/efcore-11-json-contains-sql-server-2025"
translatedBy: "claude"
translationDate: 2026-04-24
---

Чтобы найти тег в JSON-массиве, используйте `b.Tags.Contains("ef-core")`. На уровне совместимости 170 EF Core 11 преобразует это условие в вызов функции [`JSON_CONTAINS`](https://learn.microsoft.com/en-us/sql/t-sql/functions/json-contains-transact-sql) из SQL Server 2025. Для поиска числа `8` по пути `$.Rating` в другом документе используйте `EF.Functions.JsonContains`.

Метод `EF.Functions.JsonContains` представили в [EF Core 11 Preview 3](https://github.com/dotnet/core/blob/main/release-notes/11.0/preview/preview3/efcore.md). В примерах используется стабильная версия пакета `Microsoft.EntityFrameworkCore.SqlServer` 11.0.0. В консольном проекте .NET 11 с C# 14 включены ссылочные типы, допускающие `null`, и неявные директивы `using`. В этой версии API для прямого вызова функции по-прежнему экспериментальный.

## Включение уровня совместимости SQL Server 2025

В начале `Program.cs` создайте два контекста, чтобы сравнить один и тот же запрос на уровнях 160 и 170. Метод `UseCompatibilityLevel` указывает EF, какой SQL генерировать. Он не подключается к серверу и не меняет уровень совместимости базы данных.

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

`ToQueryString()` генерирует SQL без подключения к базе. В примерах строка подключения не нужна, а сам SQL не выполняется.

## Как теперь выглядит Contains

Сохраните модель и контекст в `Blog.cs`. В `Tags` хранится список строк, а в `JsonData` — отдельный JSON-документ, например `{"Rating":8}`.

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

Предоставьте EF выбор типа столбца `Tags` по соглашению. Для этой модели EF выбрал `nvarchar(max)` на уровне 160 и `json` на уровне 170. При явной настройке `.Property(b => b.Tags).HasColumnType("json")` EF Core 11.0.0 не смог преобразовать следующее условие в SQL ни на одном из двух уровней.

Добавьте этот код в конец `Program.cs` и выполните `dotnet run`.

```csharp
static IQueryable<Blog> WithTag(BlogsContext context)
    => context.Blogs.Where(b => b.Tags.Contains("ef-core"));

Console.WriteLine(WithTag(context160).ToQueryString());
Console.WriteLine(WithTag(context170).ToQueryString());
```

На уровне 160 EF использует `OPENJSON` для чтения элементов массива.

```sql
SELECT [b].[Id], [b].[JsonData], [b].[Name], [b].[Tags]
FROM [Blogs] AS [b]
WHERE N'ef-core' IN (
    SELECT [t].[value]
    FROM OPENJSON([b].[Tags]) WITH ([value] nvarchar(max) '$') AS [t]
)
```

На уровне 170 EF передаёт массив и строковый литерал Юникода `N'ef-core'` напрямую в `JSON_CONTAINS`.

```sql
SELECT [b].[Id], [b].[JsonData], [b].[Name], [b].[Tags]
FROM [Blogs] AS [b]
WHERE JSON_CONTAINS([b].[Tags], N'ef-core') = 1
```

Здесь EF генерирует вызов с двумя аргументами. В разделе *Limitations* справочника Microsoft по `JSON_CONTAINS` указано, что путь обязателен, а для пути к массиву нужен и подстановочный знак. Проверьте, поддерживает ли ваша версия SQL Server вызов с двумя аргументами. По одному лишь тексту SQL нельзя определить, воспользуется ли оптимизатор [JSON-индексом](https://learn.microsoft.com/en-us/sql/t-sql/statements/create-json-index-transact-sql).

## Когда нужен путь или режим поиска

Метод принимает документ, искомое значение и два необязательных аргумента — путь и режим поиска. В C# он возвращает `int`, поэтому сравнение `== 1` проверяет, нашлось ли совпадение. В этом примере мы ищем число `8` в свойстве `Rating`.

Добавьте этот блок в конец `Program.cs`. В версии 11.0.0 вызов `EF.Functions.JsonContains` приводит к ошибке компиляции `EF9106`. Две директивы `#pragma` подавляют её только для этого запроса. Для примера с `Contains` в LINQ они не нужны.

```csharp
#pragma warning disable EF9106
var ratedEights = context170.Blogs
    .Where(b => EF.Functions.JsonContains(b.JsonData, 8, "$.Rating") == 1);
#pragma warning restore EF9106
Console.WriteLine(ratedEights.ToQueryString());
```

Снова выполните `dotnet run`, чтобы увидеть и третий запрос.

```sql
SELECT [b].[Id], [b].[JsonData], [b].[Name], [b].[Tags]
FROM [Blogs] AS [b]
WHERE JSON_CONTAINS([b].[JsonData], 8, N'$.Rating') = 1
```

Чтобы проверить наличие ключа независимо от его значения, используйте [`EF.Functions.JsonPathExists`](https://learn.microsoft.com/en-us/ef/core/what-is-new/ef-core-11.0/whatsnew). О том, когда EF возвращается к `OPENJSON` для значений, допускающих `null`, читайте в [обзоре нововведений EF Core 11](https://learn.microsoft.com/en-us/ef/core/what-is-new/ef-core-11.0/whatsnew).
