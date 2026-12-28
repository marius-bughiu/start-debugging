---
title: "Как мапить и запрашивать JSON-столбцы в EF Core 11"
description: "Сопоставьте вложенный тип с одним JSON-столбцом через ComplexProperty(...).ToJson(), позвольте EF Core 11 хранить его в нативном типе json SQL Server 2025, а затем запрашивайте его с помощью LINQ, который транслируется в JSON_VALUE, JSON_CONTAINS и JSON_PATH_EXISTS."
pubDate: 2026-06-23
template: how-to
tags:
  - "how-to"
  - "ef-core"
  - "ef-core-11"
  - "json"
  - "sql-server"
  - "dotnet-11"
lang: "ru"
translationOf: "2026/06/how-to-map-and-query-json-columns-in-ef-core-11"
translatedBy: "claude"
translationDate: 2026-06-23
---

Настройте сопоставление `Blog.Details` с помощью `ComplexProperty(b => b.Details, d => d.ToJson())`. EF Core хранит `Viewers` и `Description` вместе в столбце `Details`, а `string[]` из `Tags` — в отдельном JSON-массиве. Для фильтрации по числу используйте `b.Details.Viewers > 3`, для поиска в массиве — `b.Tags.Contains("ef-core")`, для проверки наличия ключа — `EF.Functions.JsonPathExists`.

В примерах используется `Microsoft.EntityFrameworkCore.SqlServer` 11.0.0 в консольном проекте .NET 11 с C# 14. Включены ссылочные типы, допускающие `null`, и неявные директивы `using`. Четыре запроса `SELECT` и определение таблицы сгенерированы без подключения к базе. SQL не выполнялся, производительность не измерялась.

## Два способа сопоставить столбец с JSON, и почему один теперь предпочтителен

EF Core уже некоторое время умеет помещать вложенный объект .NET в один JSON-столбец, но исторически единственным способом были *owned-типы сущностей*: `OwnsOne(...).ToJson()`. Это по-прежнему работает. Проблема в том, что owned-типы под капотом являются типами сущностей, поэтому несут идентичность и ссылочную семантику, что неожиданным образом просачивается в ваш код.

Начиная с EF Core 10 и далее стабилизированный в 11, рекомендуемым инструментом моделирования является *комплексный тип*. Комплексный тип не имеет ключа, не имеет идентичности и обладает семантикой значения, что в точности соответствует тому, чем является JSON-документ внутри строки. Пометьте тип атрибутом `[ComplexType]` (или настройте его через fluent API) и вызовите `ToJson()`:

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

Здесь в JSON попадают две вещи. `Details` становится JSON-столбцом, потому что вы запросили это с помощью `ToJson()`. `Tags` становится JSON-столбцом автоматически: EF сопоставляет коллекции примитивов (`string[]`, `List<int>` и так далее) с JSON-столбцом-массивом вообще без настройки, поведение, которое существует с EF Core 8.

## Нативный тип данных json, и когда вы его получаете

Начните `Program.cs` со следующего кода. Вызов `UseCompatibilityLevel(170)` указывает EF, что нужно генерировать SQL для SQL Server 2025. Он не проверяет версию сервера и не меняет уровень совместимости базы данных. Для просмотра SQL строка подключения не нужна.

```csharp
// Program.cs
using Microsoft.EntityFrameworkCore;

var options = new DbContextOptionsBuilder<BlogsContext>()
    .UseSqlServer(sql => sql.UseCompatibilityLevel(170))
    .Options;
using var context = new BlogsContext(options);
Console.WriteLine(context.Database.GenerateCreateScript());
```

`GenerateCreateScript()` показывает схему, которую EF создал бы для этой модели.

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

На уровне 170 провайдер выбирает для обоих столбцов нативный тип `json`. На уровне 160 для той же модели EF сгенерировал столбцы `nvarchar(max)`, а в запросе по тегу использовал `OPENJSON`. Перед выполнением запроса проверьте, какие функции поддерживает ваш сервер.

## Настройка сопоставления, шаг за шагом

1. Сохраните модель и контекст в `Blog.cs`. Для одного объекта используйте `ComplexProperty`, а для коллекции объектов комплексного типа — `ComplexCollection`. Для массива примитивов `Tags` оба метода не нужны.
2. Проверьте имена и типы столбцов с помощью `GenerateCreateScript()`. Миграция при этом не применяется.
3. Добавьте четыре примера запросов в конец `Program.cs` и выполните `dotnet run`, чтобы увидеть SQL.

## Запрос внутри документа с помощью LINQ

Каждый запрос сохраняет тип `IQueryable<Blog>`. С помощью `ToQueryString()` можно посмотреть результат трансляции без чтения строк. Чтобы получить данные в приложении, настройте подключение и вызовите, например, `await popular.ToListAsync()` для первого запроса.

Фильтрация по вложенному скаляру читается через `JSON_VALUE` с типизированной клаузой `RETURNING`:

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

`RETURNING int` соответствует типу `Viewers`, поэтому сравниваются числа.

### Поиск в коллекции примитивов: Contains становится JSON_CONTAINS

Для этого строкового литерала, отличного от `null`, EF Core 11 на уровне 170 генерирует `JSON_CONTAINS`.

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

Обратите внимание на два аргумента. Именно такой SQL генерирует EF, хотя в справочнике Microsoft для `JSON_CONTAINS` путь по-прежнему обязателен, а для пути к массиву требуется подстановочный знак. Проверьте, поддерживает ли ваша сборка SQL Server такую форму вызова. О том, когда EF использует `OPENJSON`, читайте в [статье об EF Core 11 и JSON_CONTAINS](/ru/2026/04/efcore-11-json-contains-sql-server-2025/).

### Поиск с указанием пути и режима: EF.Functions.JsonContains

Для поиска числа `8` по пути `$.Viewers` передайте объект `Details`. Метод расширения `JsonContains` для SQL Server возвращает в C# значение типа `int`, поэтому сравните результат с `1`. По документации Microsoft функция `JSON_CONTAINS` в SQL Server 2025 уже общедоступна. API в EF Core 11.0.0 остаётся экспериментальным, и при его использовании возникает ошибка компиляции `EF9106`. Директивы `#pragma` подавляют её только для этого запроса.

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

Для такого сравнения скалярных значений подойдёт и `b.Details.Viewers == 8` без экспериментального API. Вызывайте функцию напрямую, когда нужно указать путь или режим поиска.

### Существует ли вообще этот путь: EF.Functions.JsonPathExists

В C# `JsonPathExists` возвращает `bool`. SQL Server поддерживает `JSON_PATH_EXISTS` с версии 2022. Даже в `{"Description":null}` ключ присутствует. Если нужно значение, отличное от `null`, используйте `b.Details.Description != null`.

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

## Обновление внутри документа без его загрузки

Запись в JSON-столбец имеет два режима. Знакомый -- отслеживание изменений: вы загружаете сущность, изменяете вложенное свойство, вызываете `SaveChanges`. EF сериализует обновлённый документ и записывает столбец. Для одной строки это нормально.

Сохраните этот пример в отдельном файле. Вызов метода с настроенным подключением увеличит `Viewers` на единицу **для всех блогов**. В примере без подключения метод только компилируется.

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

Следующий `UPDATE` иллюстрирует применение `json.modify()` в SQL Server 2025. Метод `ExecuteUpdateAsync` выполняет обновление сразу при вызове, поэтому этот SQL не получен через `ToQueryString()`. Возможность обновления на месте зависит от значения.

```sql
UPDATE [b]
SET [Details].modify('$.Viewers', JSON_VALUE([b].[Details], '$.Viewers' RETURNING int) + 1)
FROM [Blogs] AS [b]
```

Одно жёсткое требование: `ExecuteUpdate` в JSON работает только тогда, когда тип сопоставлен как *комплексный тип*. Он не работает для owned-типов сущностей. Это самая конкретная причина предпочитать комплексные типы для нового кода, и более широкий компромисс между [`ExecuteUpdate` и загрузкой сущностей с последующим вызовом SaveChanges](/ru/2026/06/ef-core-executeupdate-vs-loading-entities-and-savechanges/) применим и здесь.

## JSON-столбцы теперь работают с наследованием TPT и TPC

До EF Core 11 комплексные типы и JSON-столбцы нельзя было использовать на типах сущностей, которые применяли наследование «таблица на тип» (TPT) или «таблица на конкретный тип» (TPC). Это ограничение исчезло в 11. Вы можете сопоставить JSON-свойство на базовом типе и использовать его по всей иерархии:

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

Если вы поддерживаете доменную модель с настоящей иерархией наследования, это то изменение, которое позволяет сохранить TPT/TPC и при этом моделировать как документ общие, структурированные части каждой сущности.

## Краевые случаи, которые кусаются

**Общий экземпляр.** У `BlogDetails` в EF нет собственной идентичности, но в C# это класс. Если присвоить двум блогам один экземпляр, оба будут ссылаться на него. Используйте отдельные экземпляры или [неизменяемые записи](/ru/2026/04/how-to-use-records-with-ef-core-11-correctly/), чтобы избежать случайных изменений.

**Комплексные типы-структуры пока не могут быть в коллекциях.** EF Core 10 добавил поддержку `struct` и `record struct` для комплексных типов, что хорошо подходит к их семантике значения. Но *коллекция* комплексных типов-структур в настоящее время не поддерживается. Используйте класс, если вложенный тип живёт в списке.

**Допустимость null.** Свойство `Details` обязательно, поэтому столбец имеет ограничение `NOT NULL`. Свойство `Description` внутри документа допускает `null`, но это не делает столбец необязательным.

**Миграции.** Если повысить целевой уровень совместимости EF до 170, следующая миграция может изменить тип существующих JSON-столбцов с `nvarchar(max)` на `json`. Проверьте миграцию перед применением.

**Индексы.** SQL Server 2025 поддерживает `CREATE JSON INDEX` для столбцов нативного типа `json`. Прежде чем судить о производительности, проверьте фактический план выполнения на репрезентативных данных. См. также [планы запросов при переходе с EF Core 6 на 11](/ru/2026/06/migrate-ef-core-6-to-ef-core-11-breaking-changes/).

Различайте столбец и путь внутри него. Передайте `b.Details` как документ и укажите путь от его корня, например `$.Viewers`. Для отдельного массива используйте `b.Tags`.

## Источники

- [What's New in EF Core 11: complex types and JSON with TPT/TPC, JsonPathExists, JSON_CONTAINS](https://learn.microsoft.com/en-us/ef/core/what-is-new/ef-core-11.0/whatsnew)
- [What's New in EF Core 10: native json data type, complex types ToJson, ExecuteUpdate for JSON](https://learn.microsoft.com/en-us/ef/core/what-is-new/ef-core-10.0/whatsnew)
- [SQL Server json data type and the modify() method](https://learn.microsoft.com/en-us/sql/t-sql/data-types/json-data-type)
- [JSON_CONTAINS (Transact-SQL)](https://learn.microsoft.com/en-us/sql/t-sql/functions/json-contains-transact-sql)
- [JSON_PATH_EXISTS (Transact-SQL)](https://learn.microsoft.com/en-us/sql/t-sql/functions/json-path-exists-transact-sql)
