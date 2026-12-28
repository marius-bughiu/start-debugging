---
title: "EF Core 11 で JSON カラムをマッピングしてクエリする方法"
description: "ComplexProperty(...).ToJson() でネストした型を単一の JSON カラムにマッピングし、EF Core 11 に SQL Server 2025 のネイティブ json データ型で保存させ、JSON_VALUE・JSON_CONTAINS・JSON_PATH_EXISTS に変換される LINQ でクエリします。"
pubDate: 2026-06-23
template: how-to
tags:
  - "how-to"
  - "ef-core"
  - "ef-core-11"
  - "json"
  - "sql-server"
  - "dotnet-11"
lang: "ja"
translationOf: "2026/06/how-to-map-and-query-json-columns-in-ef-core-11"
translatedBy: "claude"
translationDate: 2026-06-23
---

`ComplexProperty(b => b.Details, d => d.ToJson())` で `Blog.Details` をマッピングします。EF Core は `Viewers` と `Description` を `Details` にまとめ、`Tags` の `string[]` を別の JSON 配列として保存します。数値で絞り込むには `b.Details.Viewers > 3`、配列内を検索するには `b.Tags.Contains("ef-core")`、キーの有無を調べるには `EF.Functions.JsonPathExists` を使います。

例では .NET 11 のコンソールプロジェクトで C# 14 と `Microsoft.EntityFrameworkCore.SqlServer` 11.0.0 を使い、null 許容参照型と暗黙の `using` を有効にしています。4 つの `SELECT` 文とテーブル定義はオフラインで生成しました。SQL の実行や性能測定は行っていません。

## カラムを JSON にマッピングする 2 つの方法と、なぜ今は一方が好まれるのか

EF Core はしばらく前から、ネストした .NET オブジェクトを単一の JSON カラムに格納できましたが、歴史的には唯一の方法は *所有エンティティ型* (owned): `OwnsOne(...).ToJson()` でした。これは今でも機能します。問題は、所有型は内部的にはエンティティ型であるため、ID と参照セマンティクスを持ち込み、それが予想外の形でコードに漏れ出すことです。

EF Core 10 から始まり 11 でさらに安定化された、推奨されるモデリングツールは *複合型* です。複合型はキーを持たず、ID を持たず、値セマンティクスを持ちます。これはまさに、行の中の JSON ドキュメントそのものです。型を `[ComplexType]` でマークする (または fluent に設定する) か、`ToJson()` を呼び出します。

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

ここでは 2 つのものが JSON になります。`Details` は `ToJson()` で要求したため JSON カラムになります。`Tags` は自動的に JSON カラムになります。EF はプリミティブのコレクション (`string[]`、`List<int>` など) を設定なしで JSON 配列カラムにマッピングします。これは EF Core 8 から存在する動作です。

## ネイティブの json データ型と、それが得られる条件

`Program.cs` の先頭に次のコードを記述します。`UseCompatibilityLevel(170)` は、SQL Server 2025 向けの SQL を生成するよう EF に指示します。サーバーのバージョンを確認したり、データベースの互換性レベルを変更したりする機能はありません。SQL の確認に接続文字列は不要です。

```csharp
// Program.cs
using Microsoft.EntityFrameworkCore;

var options = new DbContextOptionsBuilder<BlogsContext>()
    .UseSqlServer(sql => sql.UseCompatibilityLevel(170))
    .Options;
using var context = new BlogsContext(options);
Console.WriteLine(context.Database.GenerateCreateScript());
```

`GenerateCreateScript()` で、このモデルから EF が作成するスキーマを確認できます。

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

互換性レベル 170 では、プロバイダーは両方のカラムにネイティブの `json` 型を選びます。同じモデルで 160 に設定すると、カラムは `nvarchar(max)` になり、後述のタグ検索には `OPENJSON` が使われました。実行前にサーバーが対応している機能を確認してください。

## マッピングの設定、手順を追って

1. モデルとコンテキストを `Blog.cs` に保存します。単一のオブジェクトには `ComplexProperty`、複合型のコレクションには `ComplexCollection` を使います。プリミティブ型の配列 `Tags` にはどちらも不要です。
2. `GenerateCreateScript()` でカラム名と型を確認します。マイグレーションは適用されません。
3. `Program.cs` の末尾に 4 つのクエリ例を追加し、`dotnet run` で SQL を表示します。

## LINQ でドキュメント内をクエリする

各クエリは `IQueryable<Blog>` のままです。`ToQueryString()` を使えば、行を取得せずに変換結果を確認できます。アプリケーションで結果を取得する場合は接続を設定し、最初のクエリなら `await popular.ToListAsync()` を呼び出します。

ネストしたスカラーへのフィルタリングは、型付きの `RETURNING` 句を持つ `JSON_VALUE` を通して読み取ります。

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

`RETURNING int` は `Viewers` の型と一致するので、数値として比較されます。

### プリミティブのコレクションを検索する: Contains は JSON_CONTAINS になる

この例の文字列リテラルは null ではないため、EF Core 11 は互換性レベル 170 で `JSON_CONTAINS` を生成します。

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

EF が生成した SQL の引数は 2 つです。一方、Microsoft の `JSON_CONTAINS` リファレンスには、パスが必須で、配列を指すパスにはワイルドカードが必要と記載されています。お使いの SQL Server のビルドでこの形式が使えるか確認してください。EF が `OPENJSON` を使う条件については、[EF Core 11 と JSON_CONTAINS の記事](/ja/2026/04/efcore-11-json-contains-sql-server-2025/)を参照してください。

### パスとモードを指定した検索: EF.Functions.JsonContains

パス `$.Viewers` で数値 `8` を探すには、`Details` オブジェクトを渡します。SQL Server 用の拡張メソッド `JsonContains` の戻り値は C# では `int` なので、`1` と比較します。Microsoft によると、SQL Server 2025 の `JSON_CONTAINS` は一般提供されています。EF Core 11.0.0 の API はまだ実験段階で、使用するとコンパイルエラー `EF9106` が発生します。2 つの `#pragma` でこのクエリに限ってエラーを抑制します。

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

このようなスカラー値の比較なら、実験段階の API を使わずに `b.Details.Viewers == 8` とも書けます。パスや検索モードを指定したいときは関数を直接呼び出します。

### そもそもこのパスは存在するか: EF.Functions.JsonPathExists

C# での `JsonPathExists` の戻り値は `bool` です。SQL Server は 2022 から `JSON_PATH_EXISTS` をサポートしています。`{"Description":null}` でもキーは存在します。値が null でないことを確認するには `b.Details.Description != null` を使います。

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

## ドキュメントを読み込まずにその中を更新する

JSON カラムへの書き込みには 2 つのモードがあります。馴染みのあるものは変更追跡です。エンティティを読み込み、ネストしたプロパティを変更し、`SaveChanges` を呼び出します。EF は更新されたドキュメントをシリアライズしてカラムに書き込みます。1 行ならこれで問題ありません。

この例は別ファイルに保存してください。接続を設定したコンテキストでメソッドを呼び出すと、**すべてのブログ**の `Viewers` が 1 増えます。オフラインの例ではメソッドをコンパイルするだけです。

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

次の `UPDATE` は SQL Server 2025 の `json.modify()` の使用例です。`ExecuteUpdateAsync` は呼び出すとすぐに更新を実行するため、この SQL は `ToQueryString()` の出力ではありません。元の格納場所で更新できるかどうかは値によります。

```sql
UPDATE [b]
SET [Details].modify('$.Viewers', JSON_VALUE([b].[Details], '$.Viewers' RETURNING int) + 1)
FROM [Blogs] AS [b]
```

確固たる要件が 1 つあります。JSON への `ExecuteUpdate` は、型が *複合型* としてマッピングされている場合にのみ機能します。所有エンティティ型では機能しません。これは新しいコードで複合型を好むべき最も具体的な理由であり、[`ExecuteUpdate` とエンティティを読み込んでから SaveChanges を呼ぶこと](/ja/2026/06/ef-core-executeupdate-vs-loading-entities-and-savechanges/)の間のより広いトレードオフもここに当てはまります。

## JSON カラムが TPT および TPC 継承で機能するようになった

EF Core 11 までは、複合型と JSON カラムは、テーブル分離 (TPT) またはテーブル個別 (TPC) 継承を使うエンティティ型では使えませんでした。その制限は 11 でなくなりました。基底型に JSON プロパティをマッピングし、それを階層全体で使えます。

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

本物の継承階層を持つドメインモデルを維持しているなら、これは TPT/TPC を保ちつつ、各エンティティの共有された構造化部分をドキュメントとしてモデル化できるようにする変更です。

## 噛みついてくるエッジケース

**複合型のインスタンスの共有。** EF では `BlogDetails` に独立した識別子はありませんが、C# ではクラスです。2 つのブログに同じインスタンスを代入すると参照を共有します。意図しない変更を防ぐには、別々のインスタンスか[不変のレコード](/ja/2026/04/how-to-use-records-with-ef-core-11-correctly/)を使ってください。

**struct の複合型はまだコレクションに入れられません。** EF Core 10 は複合型に `struct` と `record struct` のサポートを追加しました。これはその値セマンティクスによく合います。しかし struct の複合型の *コレクション* は現在サポートされていません。ネストした型がリストの中にある場合はクラスを使ってください。

**null 許容性。** `Details` は必須なので、カラムは `NOT NULL` になります。ドキュメント内の `Description` が null を許容しても、カラム自体は必須です。

**マイグレーション。** EF の対象レベルを 170 に引き上げると、次のマイグレーションで既存の JSON カラムが `nvarchar(max)` から `json` に変更されることがあります。適用前に内容を確認してください。

**インデックス。** SQL Server 2025 ではネイティブの `json` カラムに `CREATE JSON INDEX` を使えます。性能を評価するときは、実際の利用状況に近いデータで実行プランを確認してください。[EF Core 6 から 11 への移行時のクエリプラン](/ja/2026/06/migrate-ef-core-6-to-ef-core-11-breaking-changes/)も参照してください。

カラムと、その中のパスを区別しましょう。ドキュメントとして `b.Details` を渡し、`$.Viewers` のようにルートからパスを指定します。別の配列には `b.Tags` を使います。

## 出典

- [What's New in EF Core 11: complex types and JSON with TPT/TPC, JsonPathExists, JSON_CONTAINS](https://learn.microsoft.com/en-us/ef/core/what-is-new/ef-core-11.0/whatsnew)
- [What's New in EF Core 10: native json data type, complex types ToJson, ExecuteUpdate for JSON](https://learn.microsoft.com/en-us/ef/core/what-is-new/ef-core-10.0/whatsnew)
- [SQL Server json data type and the modify() method](https://learn.microsoft.com/en-us/sql/t-sql/data-types/json-data-type)
- [JSON_CONTAINS (Transact-SQL)](https://learn.microsoft.com/en-us/sql/t-sql/functions/json-contains-transact-sql)
- [JSON_PATH_EXISTS (Transact-SQL)](https://learn.microsoft.com/en-us/sql/t-sql/functions/json-path-exists-transact-sql)
