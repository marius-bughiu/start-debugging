---
title: "EF Core 11 が SQL Server 2025 で Contains を JSON_CONTAINS に翻訳"
description: "EF Core 11 は JSON コレクションに対する LINQ Contains を SQL Server 2025 の新しい JSON_CONTAINS 関数に自動翻訳し、JSON インデックスを利用できるパス指定・モード指定クエリ向けに EF.Functions.JsonContains を追加します。"
pubDate: 2026-04-20
tags:
  - "dotnet-11"
  - "ef-core-11"
  - "sql-server"
  - "json"
  - "linq"
lang: "ja"
translationOf: "2026/04/efcore-11-json-contains-sql-server-2025"
translatedBy: "claude"
translationDate: 2026-04-24
---

タグの JSON 配列を検索するには、`b.Tags.Contains("ef-core")` を使います。互換性レベル 170 では、EF Core 11 はこの条件を SQL Server 2025 の [`JSON_CONTAINS`](https://learn.microsoft.com/en-us/sql/t-sql/functions/json-contains-transact-sql) 関数に変換します。別のドキュメントの `$.Rating` に数値の `8` があるかどうかを調べるには、`EF.Functions.JsonContains` を使います。

`EF.Functions.JsonContains` は [EF Core 11 Preview 3](https://github.com/dotnet/core/blob/main/release-notes/11.0/preview/preview3/efcore.md) のリリースノートで紹介されました。以下の例では、.NET 11 のコンソールプロジェクトで安定版の `Microsoft.EntityFrameworkCore.SqlServer` 11.0.0 を使います。C# 14 を使用し、null 許容参照型と暗黙的な `using` を有効にしています。このバージョンでも、関数を直接呼び出す API は実験段階です。

## SQL Server 2025 の互換性レベルへのオプトイン

同じクエリを互換性レベル 160 と 170 で比較できるように、`Program.cs` の先頭で 2 つのコンテキストを作成します。`UseCompatibilityLevel` は EF が生成する SQL の対象レベルを指定します。サーバーへの接続やデータベースの互換性レベルの変更は行いません。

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

`ToQueryString()` で SQL をオフラインで生成します。この例では接続文字列は不要で、SQL も実行しません。

## Contains は今どう見えるか

次のモデルとコンテキストを `Blog.cs` に保存します。`Tags` には文字列のリストを、`JsonData` には `{"Rating":8}` のような別の JSON ドキュメントを格納します。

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

`Tags` のマッピングは EF の規約に任せます。このモデルでは、EF はレベル 160 で `nvarchar(max)`、レベル 170 で `json` を選択しました。`.Property(b => b.Tags).HasColumnType("json")` を指定すると、EF Core 11.0.0 はどちらのレベルでも次の条件を SQL に変換できませんでした。

次のコードを `Program.cs` の末尾に追加し、`dotnet run` を実行します。

```csharp
static IQueryable<Blog> WithTag(BlogsContext context)
    => context.Blogs.Where(b => b.Tags.Contains("ef-core"));

Console.WriteLine(WithTag(context160).ToQueryString());
Console.WriteLine(WithTag(context170).ToQueryString());
```

レベル 160 では、EF は `OPENJSON` で配列の要素を読み取ります。

```sql
SELECT [b].[Id], [b].[JsonData], [b].[Name], [b].[Tags]
FROM [Blogs] AS [b]
WHERE N'ef-core' IN (
    SELECT [t].[value]
    FROM OPENJSON([b].[Tags]) WITH ([value] nvarchar(max) '$') AS [t]
)
```

レベル 170 では、EF は配列と Unicode 文字列リテラル `N'ef-core'` を `JSON_CONTAINS` に直接渡します。

```sql
SELECT [b].[Id], [b].[JsonData], [b].[Name], [b].[Tags]
FROM [Blogs] AS [b]
WHERE JSON_CONTAINS([b].[Tags], N'ef-core') = 1
```

ここで EF が生成した関数呼び出しの引数は 2 つです。一方、Microsoft の `JSON_CONTAINS` リファレンスの「Limitations」には、パスが必須で、配列を指す場合はワイルドカードも必要だと記載されています。お使いの SQL Server が引数 2 つの形式に対応しているか確認してください。生成された SQL だけでは、オプティマイザーが [JSON インデックス](https://learn.microsoft.com/en-us/sql/t-sql/statements/create-json-index-transact-sql) を使うかどうかは判断できません。

## パスや検索モードが必要なとき

関数を直接呼び出す場合は、ドキュメントと検索値を渡し、必要に応じてパスと検索モードを指定します。C# での戻り値は `int` なので、`== 1` で一致を判定します。ここでは `Rating` の値が数値の `8` かどうかを調べます。

次のコードを `Program.cs` の末尾に追加します。バージョン 11.0.0 で `EF.Functions.JsonContains` を呼び出すと、コンパイルエラー `EF9106` が発生します。2 つの `#pragma` ディレクティブで、このクエリに限って診断を抑制します。先ほどの LINQ の `Contains` には抑制は不要です。

```csharp
#pragma warning disable EF9106
var ratedEights = context170.Blogs
    .Where(b => EF.Functions.JsonContains(b.JsonData, 8, "$.Rating") == 1);
#pragma warning restore EF9106
Console.WriteLine(ratedEights.ToQueryString());
```

もう一度 `dotnet run` を実行すると、3 つ目のクエリも表示されます。

```sql
SELECT [b].[Id], [b].[JsonData], [b].[Name], [b].[Tags]
FROM [Blogs] AS [b]
WHERE JSON_CONTAINS([b].[JsonData], 8, N'$.Rating') = 1
```

値に関係なくキーが存在するかどうかを調べるには、[`EF.Functions.JsonPathExists`](https://learn.microsoft.com/en-us/ef/core/what-is-new/ef-core-11.0/whatsnew) を使います。値が `null` になり得る場合に EF が `OPENJSON` に切り替える条件については、[EF Core 11 の新機能](https://learn.microsoft.com/en-us/ef/core/what-is-new/ef-core-11.0/whatsnew) を参照してください。
