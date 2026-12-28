---
title: "EF Core 11 übersetzt Contains zu JSON_CONTAINS auf SQL Server 2025"
description: "EF Core 11 übersetzt LINQ Contains über JSON-Collections automatisch in die neue SQL Server 2025 JSON_CONTAINS-Funktion und ergänzt EF.Functions.JsonContains für pfad- und modus-spezifische Queries, die einen JSON-Index treffen können."
pubDate: 2026-04-20
tags:
  - "dotnet-11"
  - "ef-core-11"
  - "sql-server"
  - "json"
  - "linq"
lang: "de"
translationOf: "2026/04/efcore-11-json-contains-sql-server-2025"
translatedBy: "claude"
translationDate: 2026-04-24
---

Mit `b.Tags.Contains("ef-core")` suchen Sie in einem JSON-Array nach einem Tag. Auf Kompatibilitätsebene 170 übersetzt EF Core 11 dieses Prädikat in die SQL Server 2025-Funktion [`JSON_CONTAINS`](https://learn.microsoft.com/en-us/sql/t-sql/functions/json-contains-transact-sql). Um in einem separaten Dokument unter `$.Rating` nach der Zahl `8` zu suchen, verwenden Sie `EF.Functions.JsonContains`.

Die Versionshinweise zu [EF Core 11 Preview 3](https://github.com/dotnet/core/blob/main/release-notes/11.0/preview/preview3/efcore.md) kündigten `EF.Functions.JsonContains` an. Die Beispiele verwenden das stabile Paket `Microsoft.EntityFrameworkCore.SqlServer` 11.0.0 in einem .NET 11-Konsolenprojekt mit C# 14, aktivierten Nullable-Verweistypen und impliziten Usings. Der direkte Funktionsaufruf ist in dieser Version weiterhin experimentell.

## Die SQL Server 2025 Compatibility Level einschalten

Legen Sie in `Program.cs` zwei Kontexte an, um dieselbe Abfrage auf den Ebenen 160 und 170 zu vergleichen. `UseCompatibilityLevel` legt fest, welches SQL EF generiert. Die Methode stellt keine Verbindung zum Server her und ändert die Kompatibilitätsebene der Datenbank nicht.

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

`ToQueryString()` erzeugt den SQL-Text offline. Die Beispiele kommen ohne Verbindungszeichenfolge aus und führen kein SQL aus.

## Wie Contains jetzt aussieht

Speichern Sie Modell und Kontext in `Blog.cs`. `Tags` enthält eine Liste von Zeichenfolgen und `JsonData` ein separates JSON-Dokument wie `{"Rating":8}`.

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

Überlassen Sie EF die Zuordnung von `Tags` per Konvention. Für dieses Modell wählte EF auf Ebene 160 `nvarchar(max)` und auf Ebene 170 `json`. Mit `.Property(b => b.Tags).HasColumnType("json")` konnte EF Core 11.0.0 das folgende Prädikat auf keiner der beiden Ebenen übersetzen.

Fügen Sie diesen Code am Ende von `Program.cs` ein und führen Sie `dotnet run` aus.

```csharp
static IQueryable<Blog> WithTag(BlogsContext context)
    => context.Blogs.Where(b => b.Tags.Contains("ef-core"));

Console.WriteLine(WithTag(context160).ToQueryString());
Console.WriteLine(WithTag(context170).ToQueryString());
```

Auf Ebene 160 liest EF die Arrayelemente mit `OPENJSON`.

```sql
SELECT [b].[Id], [b].[JsonData], [b].[Name], [b].[Tags]
FROM [Blogs] AS [b]
WHERE N'ef-core' IN (
    SELECT [t].[value]
    FROM OPENJSON([b].[Tags]) WITH ([value] nvarchar(max) '$') AS [t]
)
```

Auf Ebene 170 übergibt EF das Array und das Unicode-Zeichenfolgenliteral `N'ef-core'` direkt an `JSON_CONTAINS`.

```sql
SELECT [b].[Id], [b].[JsonData], [b].[Name], [b].[Tags]
FROM [Blogs] AS [b]
WHERE JSON_CONTAINS([b].[Tags], N'ef-core') = 1
```

EF erzeugt hier einen Aufruf mit zwei Argumenten. Unter *Limitations* verlangt Microsofts Referenz zu `JSON_CONTAINS` einen Pfad und bei einem Array zusätzlich einen Platzhalter. Prüfen Sie, ob Ihre SQL Server-Version diese Form akzeptiert. Aus dem generierten SQL allein lässt sich nicht ableiten, ob der Optimierer einen [JSON-Index](https://learn.microsoft.com/en-us/sql/t-sql/statements/create-json-index-transact-sql) verwendet.

## Wenn Sie einen Pfad oder einen Suchmodus brauchen

Der direkte Aufruf erwartet das Dokument, den Suchwert und optional einen Pfad und einen Suchmodus. Die Methode gibt in C# einen `int` zurück. Mit `== 1` prüfen Sie, ob es einen Treffer gibt. Hier suchen Sie unter `Rating` nach der Zahl `8`.

Fügen Sie diesen Block am Ende von `Program.cs` ein. In Version 11.0.0 führt der Aufruf von `EF.Functions.JsonContains` zum Compilerfehler `EF9106`. Die beiden `#pragma`-Direktiven unterdrücken ihn nur für diese Abfrage. Für das LINQ-Beispiel mit `Contains` ist das nicht nötig.

```csharp
#pragma warning disable EF9106
var ratedEights = context170.Blogs
    .Where(b => EF.Functions.JsonContains(b.JsonData, 8, "$.Rating") == 1);
#pragma warning restore EF9106
Console.WriteLine(ratedEights.ToQueryString());
```

Führen Sie `dotnet run` erneut aus, um auch die dritte Abfrage auszugeben.

```sql
SELECT [b].[Id], [b].[JsonData], [b].[Name], [b].[Tags]
FROM [Blogs] AS [b]
WHERE JSON_CONTAINS([b].[JsonData], 8, N'$.Rating') = 1
```

Mit [`EF.Functions.JsonPathExists`](https://learn.microsoft.com/en-us/ef/core/what-is-new/ef-core-11.0/whatsnew) prüfen Sie unabhängig vom Wert, ob der Schlüssel vorhanden ist. Die [Neuerungen in EF Core 11](https://learn.microsoft.com/en-us/ef/core/what-is-new/ef-core-11.0/whatsnew) erläutern auch, wann EF bei möglichen `null`-Werten auf `OPENJSON` zurückgreift.
