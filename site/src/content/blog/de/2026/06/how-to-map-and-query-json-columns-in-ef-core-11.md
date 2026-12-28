---
title: "JSON-Spalten in EF Core 11 mappen und abfragen"
description: "Mappen Sie einen verschachtelten Typ mit ComplexProperty(...).ToJson() auf eine einzelne JSON-Spalte, lassen Sie EF Core 11 ihn im nativen json-Datentyp von SQL Server 2025 speichern und fragen Sie ihn dann mit LINQ ab, das zu JSON_VALUE, JSON_CONTAINS und JSON_PATH_EXISTS übersetzt wird."
pubDate: 2026-06-23
template: how-to
tags:
  - "how-to"
  - "ef-core"
  - "ef-core-11"
  - "json"
  - "sql-server"
  - "dotnet-11"
lang: "de"
translationOf: "2026/06/how-to-map-and-query-json-columns-in-ef-core-11"
translatedBy: "claude"
translationDate: 2026-06-23
---

Ordnen Sie `Blog.Details` mit `ComplexProperty(b => b.Details, d => d.ToJson())` einer Spalte zu. EF Core speichert `Viewers` und `Description` gemeinsam in `Details` und das `string[]` aus `Tags` als separates JSON-Array. Mit `b.Details.Viewers > 3` filtern Sie nach einem Zahlenwert, mit `b.Tags.Contains("ef-core")` suchen Sie im Array und mit `EF.Functions.JsonPathExists` prüfen Sie, ob ein Schlüssel vorhanden ist.

Die Beispiele verwenden `Microsoft.EntityFrameworkCore.SqlServer` 11.0.0 in einem .NET-11-Konsolenprojekt mit C# 14, aktivierten Nullable-Verweistypen und impliziten `using`-Direktiven. Die vier `SELECT`-Anweisungen und die Tabellendefinition wurden offline erzeugt. Es wurde kein SQL ausgeführt und keine Leistung gemessen.

## Zwei Wege, eine Spalte auf JSON zu mappen, und warum nun einer bevorzugt wird

EF Core kann seit einiger Zeit ein verschachteltes .NET-Objekt in eine einzelne JSON-Spalte legen, aber historisch war der einzige Weg über *Owned-Entity-Typen*: `OwnsOne(...).ToJson()`. Das funktioniert weiterhin. Das Problem ist, dass Owned-Typen unter der Haube Entity-Typen sind, also Identität und Referenzsemantik mit sich tragen, was auf überraschende Weise in Ihren Code durchsickert.

Ab EF Core 10 und in 11 weiter stabilisiert ist das empfohlene Modellierungswerkzeug der *komplexe Typ*. Ein komplexer Typ hat keinen Schlüssel, keine Identität und Wertsemantik, was genau das ist, was ein JSON-Dokument innerhalb einer Zeile darstellt. Markieren Sie den Typ mit `[ComplexType]` (oder konfigurieren Sie ihn fluent) und rufen Sie `ToJson()` auf:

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

Zwei Dinge landen hier in JSON. `Details` wird zu einer JSON-Spalte, weil Sie es mit `ToJson()` angefordert haben. `Tags` wird automatisch zu einer JSON-Spalte: EF mappt primitive Sammlungen (`string[]`, `List<int>` und so weiter) ohne jegliche Konfiguration auf eine JSON-Array-Spalte, ein Verhalten, das es seit EF Core 8 gibt.

## Der native json-Datentyp und wann Sie ihn bekommen

Beginnen Sie `Program.cs` mit dem folgenden Code. Mit `UseCompatibilityLevel(170)` erzeugt EF SQL für SQL Server 2025. Die Einstellung prüft weder die Serverversion noch ändert sie die Kompatibilitätsebene der Datenbank. Um das SQL anzusehen, brauchen Sie keine Verbindungszeichenfolge.

```csharp
// Program.cs
using Microsoft.EntityFrameworkCore;

var options = new DbContextOptionsBuilder<BlogsContext>()
    .UseSqlServer(sql => sql.UseCompatibilityLevel(170))
    .Options;
using var context = new BlogsContext(options);
Console.WriteLine(context.Database.GenerateCreateScript());
```

`GenerateCreateScript()` zeigt das Schema, das EF für dieses Modell anlegen würde.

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

Auf Ebene 170 verwendet der Anbieter für beide Spalten den nativen Typ `json`. Auf Ebene 160 ergab dasselbe Modell `nvarchar(max)`-Spalten und die Abfrage nach einem Tag verwendete `OPENJSON`. Prüfen Sie vor der Ausführung, welche Funktionen Ihr Server unterstützt.

## Das Mapping konfigurieren, Schritt für Schritt

1. Speichern Sie Modell und Kontext in `Blog.cs`. Verwenden Sie `ComplexProperty` für ein einzelnes Objekt und `ComplexCollection` für eine Sammlung komplexer Objekte. Für das Array primitiver Werte `Tags` benötigen Sie keines von beiden.
2. Prüfen Sie mit `GenerateCreateScript()` die Spaltennamen und Datentypen. Dabei wird keine Migration angewendet.
3. Hängen Sie die vier Abfragen an `Program.cs` an und geben Sie das SQL mit `dotnet run` aus.

## Abfragen innerhalb des Dokuments mit LINQ

Jede Abfrage bleibt ein `IQueryable<Blog>`. Mit `ToQueryString()` sehen Sie die Übersetzung, ohne Zeilen abzurufen. Um in einer Anwendung Ergebnisse abzurufen, konfigurieren Sie eine Verbindung und verwenden für die erste Abfrage beispielsweise `await popular.ToListAsync()`.

Das Filtern über einen verschachtelten Skalar liest über `JSON_VALUE` mit einer typisierten `RETURNING`-Klausel:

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

`RETURNING int` entspricht dem Typ von `Viewers`. Der Vergleich erfolgt also numerisch.

### Eine primitive Sammlung durchsuchen: Contains wird zu JSON_CONTAINS

Für dieses Zeichenfolgenliteral, das nicht `null` ist, erzeugt EF Core 11 auf Ebene 170 `JSON_CONTAINS`.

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

EF übergibt hier zwei Argumente. Microsoft nennt in der Referenz zu `JSON_CONTAINS` weiterhin einen Pfad als Pflichtargument und verlangt für einen Arraypfad einen Platzhalter. Prüfen Sie, ob Ihre SQL-Server-Version die gezeigte Form akzeptiert. Wann EF auf `OPENJSON` zurückgreift, erläutert der [Artikel über EF Core 11 und JSON_CONTAINS](/de/2026/04/efcore-11-json-contains-sql-server-2025/).

### Pfad- und modusspezifische Suche: EF.Functions.JsonContains

Übergeben Sie `Details`, um am Pfad `$.Viewers` nach der Zahl `8` zu suchen. Die SQL-Server-Erweiterung `JsonContains` liefert in C# einen `int`, den Sie mit `1` vergleichen. Microsoft führt `JSON_CONTAINS` für SQL Server 2025 als allgemein verfügbar. Die API von EF Core 11.0.0 ist noch experimentell und löst den Compilerfehler `EF9106` aus. Die beiden Pragmas unterdrücken ihn nur für diese Abfrage.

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

Für diesen skalaren Vergleich genügt auch `b.Details.Viewers == 8` ohne die experimentelle API. Der direkte Funktionsaufruf ist sinnvoll, wenn Sie den Pfad oder Suchmodus angeben möchten.

### Existiert dieser Pfad überhaupt: EF.Functions.JsonPathExists

`JsonPathExists` liefert in C# einen `bool`. SQL Server unterstützt `JSON_PATH_EXISTS` seit Version 2022. Auch in `{"Description":null}` ist der Schlüssel vorhanden. Wenn Sie einen Wert ungleich `null` benötigen, verwenden Sie `b.Details.Description != null`.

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

## Innerhalb des Dokuments aktualisieren, ohne es zu laden

Das Schreiben in eine JSON-Spalte hat zwei Modi. Der vertraute ist die Änderungsverfolgung: Sie laden die Entität, mutieren die verschachtelte Eigenschaft, rufen `SaveChanges` auf. EF serialisiert das aktualisierte Dokument und schreibt die Spalte. Das ist für eine Zeile in Ordnung.

Speichern Sie dieses Beispiel in einer eigenen Datei. Ein Aufruf mit einem verbundenen Kontext würde `Viewers` für **alle Blogs** erhöhen. Im Offlinebeispiel wird die Methode nur kompiliert.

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

Das folgende `UPDATE` veranschaulicht `json.modify()` in SQL Server 2025. `ExecuteUpdateAsync` führt die Änderung beim Aufruf sofort aus. Das gezeigte SQL ist daher keine Ausgabe von `ToQueryString()`. Ob der Wert direkt am Speicherort geändert werden kann, hängt vom Wert ab.

```sql
UPDATE [b]
SET [Details].modify('$.Viewers', JSON_VALUE([b].[Details], '$.Viewers' RETURNING int) + 1)
FROM [Blogs] AS [b]
```

Eine feste Anforderung: `ExecuteUpdate` in JSON funktioniert nur, wenn der Typ als *komplexer Typ* gemappt ist. Es funktioniert nicht für Owned-Entity-Typen. Dies ist der konkreteste Grund, komplexe Typen für neuen Code zu bevorzugen, und der breitere Kompromiss zwischen [`ExecuteUpdate` und dem Laden von Entitäten mit anschließendem SaveChanges](/de/2026/06/ef-core-executeupdate-vs-loading-entities-and-savechanges/) gilt auch hier.

## JSON-Spalten funktionieren jetzt mit TPT- und TPC-Vererbung

Bis EF Core 11 konnten komplexe Typen und JSON-Spalten nicht auf Entity-Typen verwendet werden, die Table-per-Type (TPT)- oder Table-per-Concrete-Type (TPC)-Vererbung nutzten. Diese Einschränkung ist in 11 verschwunden. Sie können eine JSON-Eigenschaft auf einem Basistyp mappen und sie über die gesamte Hierarchie verwenden:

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

Wenn Sie ein Domänenmodell mit einer echten Vererbungshierarchie pflegen, ist dies die Änderung, die es Ihnen erlaubt, TPT/TPC beizubehalten und dennoch die gemeinsamen, strukturierten Teile jeder Entität als Dokument zu modellieren.

## Randfälle, die beißen

**Gemeinsam genutzte Objekte.** `BlogDetails` hat in EF keine eigene Identität, ist aber eine C#-Klasse. Wenn Sie zwei Blogs dieselbe Instanz zuweisen, teilen sich beide eine Referenz. Verwenden Sie getrennte Instanzen oder [unveränderliche Records](/de/2026/04/how-to-use-records-with-ef-core-11-correctly/), um unbeabsichtigte Änderungen zu vermeiden.

**Struct-komplexe Typen können noch nicht in Sammlungen sein.** EF Core 10 fügte `struct`- und `record struct`-Unterstützung für komplexe Typen hinzu, was gut zu ihrer Wertsemantik passt. Aber eine *Sammlung* von Struct-komplexen Typen wird derzeit nicht unterstützt. Verwenden Sie eine Klasse, wenn der verschachtelte Typ in einer Liste lebt.

**Nullwerte.** `Details` ist erforderlich, daher ist die Spalte `NOT NULL`. Dass `Description` im Dokument `null` sein darf, macht die Spalte nicht optional.

**Migrationen.** Wenn Sie die Zielebene in EF auf 170 erhöhen, kann die nächste Migration bestehende JSON-Spalten von `nvarchar(max)` auf `json` umstellen. Prüfen Sie die Migration vor der Anwendung.

**Indizierung.** SQL Server 2025 unterstützt `CREATE JSON INDEX` für native `json`-Spalten. Prüfen Sie den tatsächlichen Ausführungsplan mit repräsentativen Daten, bevor Sie die Leistung beurteilen. Siehe auch [Abfragepläne bei der Migration von EF Core 6 auf 11](/de/2026/06/migrate-ef-core-6-to-ef-core-11-breaking-changes/).

Entscheidend ist die Trennung von Spalte und Pfad. Übergeben Sie `b.Details` als Dokument und beginnen Sie den Pfad an dessen Wurzel, etwa mit `$.Viewers`. Das separate Array erreichen Sie über `b.Tags`.

## Quellen

- [What's New in EF Core 11: complex types and JSON with TPT/TPC, JsonPathExists, JSON_CONTAINS](https://learn.microsoft.com/en-us/ef/core/what-is-new/ef-core-11.0/whatsnew)
- [What's New in EF Core 10: native json data type, complex types ToJson, ExecuteUpdate for JSON](https://learn.microsoft.com/en-us/ef/core/what-is-new/ef-core-10.0/whatsnew)
- [SQL Server json data type and the modify() method](https://learn.microsoft.com/en-us/sql/t-sql/data-types/json-data-type)
- [JSON_CONTAINS (Transact-SQL)](https://learn.microsoft.com/en-us/sql/t-sql/functions/json-contains-transact-sql)
- [JSON_PATH_EXISTS (Transact-SQL)](https://learn.microsoft.com/en-us/sql/t-sql/functions/json-path-exists-transact-sql)
