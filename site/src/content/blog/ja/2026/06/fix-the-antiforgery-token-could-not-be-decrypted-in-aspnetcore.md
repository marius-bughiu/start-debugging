---
title: "解決: ASP.NET Core で The antiforgery token could not be decrypted"
description: "ASP.NET Core が偽造防止トークンを拒否したら、Data Protection のキーリングとアプリケーション名を確認します。フォームの偽造防止検証は有効なままにします。"
pubDate: 2026-06-12
template: error-page
tags:
  - "errors"
  - "aspnetcore"
  - "dotnet"
  - "dotnet-11"
lang: "ja"
translationOf: "2026/06/fix-the-antiforgery-token-could-not-be-decrypted-in-aspnetcore"
translatedBy: "claude"
translationDate: 2026-06-12
---

Data Protection がトークンを読み取れないと、ASP.NET Core は `The antiforgery token could not be decrypted` というエラーを出します。デプロイ後に発生した場合は、POST を受け取ったインスタンスがトークンの保護に使ったキーとアプリケーション名を引き続き使えるか確認してください。

以下の例は ASP.NET Core 10 と 11 が対象です。

## コンテキスト内のエラー

デプロイ、スケールアウト、コンテナーの置き換えの後に POST すると、サーバーログに次のような例外が記録されることがあります。

```
Microsoft.AspNetCore.Antiforgery.AntiforgeryValidationException: The antiforgery token could not be decrypted.
 ---> System.Security.Cryptography.CryptographicException: The key {0cf0e637-...} was not found in the key ring.
   at Microsoft.AspNetCore.DataProtection.KeyManagement.KeyRingBasedDataProtector.UnprotectCore(...)
   at Microsoft.AspNetCore.Antiforgery.DefaultAntiforgeryTokenSerializer.Deserialize(String serializedToken)
```

`The key {guid} was not found in the key ring` は、そのインスタンスで該当のキーが利用できないことを示します。`The payload was invalid` は、アプリケーション名の不一致やデータの破損でも発生します。どちらのメッセージもレスポンスには含めません。

## なぜ発生するのか

Data Protection は偽造防止トークンを暗号化し、整合性を検証します。次のような変更で発行済みのトークンを読み取れなくなることがあります。

- **保存先が変わった。** 既定の動作はホストによって異なります。永続化したキーは再起動後も再利用できます。メモリ内のキーはプロセスの終了時に失われ、コンテナーの書き込み可能なレイヤーにあるキーはコンテナーの置き換え時に失われることがあります。
- **スケールアウトした。** インスタンス A が発行したトークンがインスタンス B に届いても、B のキーリングに A のキーがないと読み取れません。
- **実行アカウントが変わった。** 新しいサービスアカウントからは、保存先やキーを保護する証明書にアクセスできない場合があります。
- **アプリケーション名が変わった。** 既定ではコンテンツルートのパスからアプリケーション識別子が決まることがあり、アプリを移動すると識別子も変わります。

[キーの既定の有効期間](https://learn.microsoft.com/en-us/aspnet/core/security/data-protection/implementation/key-management?view=aspnetcore-11.0)は 90 日です。これはキーのローテーションに関する期間で、フォームが 90 日後に自動的に無効になるわけではありません。期限が切れたキーでも、読み取れる状態で保存され、失効処理を受けていなければ、以前のトークンを復号できます。

## 最小限の再現

`dotnet new web` で作成したプロジェクトの `Program.cs` を置き換えます。このローカルデモでは、再起動の影響を確認するためにキーを明示的にメモリ内だけに保持します。架空のテストデータだけを使ってください。

```csharp
using System.Text.Encodings.Web;
using Microsoft.AspNetCore.Antiforgery;
using Microsoft.AspNetCore.DataProtection;

var builder = WebApplication.CreateBuilder(args);
builder.Services.AddAntiforgery();
// Local demo only. A restart invalidates old forms.
builder.Services.AddDataProtection()
    .UseEphemeralDataProtectionProvider();
var app = builder.Build();

app.MapGet("/", (HttpContext ctx, IAntiforgery af) =>
{
    var tokens = af.GetAndStoreTokens(ctx);
    var name = HtmlEncoder.Default.Encode(tokens.FormFieldName);
    var value = HtmlEncoder.Default.Encode(tokens.RequestToken!);
    return Results.Content($"""
        <form action="/submit" method="post">
          <input type="hidden" name="{name}" value="{value}">
          <label>Message <input name="message" required></label>
          <button type="submit">Submit</button>
        </form>
        """, "text/html");
});

app.MapPost("/submit", async (HttpContext ctx, IAntiforgery af) =>
{
    if (!ctx.Request.HasFormContentType)
        return Results.BadRequest();

    try
    {
        await af.ValidateRequestAsync(ctx);
    }
    catch (AntiforgeryValidationException)
    {
        return Results.BadRequest();
    }

    var form = await ctx.Request.ReadFormAsync();
    if (string.IsNullOrWhiteSpace(form["message"]))
        return Results.BadRequest();

    return Results.Text("OK");
});

app.Run();
```

`dotnet run --no-launch-profile -- --urls http://127.0.0.1:5000` を実行し、`/` を開きます。`GetAndStoreTokens` は必要に応じて Cookie を設定します。フォームには HTML エンコードしたリクエストトークンが入ります。メッセージを送信すると `200 OK` が返ります。隠しフィールドがない場合、同じ POST には詳細を含まない `400` が返ります。ハンドラーはメッセージの処理に先立ってトークンのペアを検証します。

新しいフォームを開いたまま同じアドレスでデモを再起動してから送信すると、以前のペアは検証に失敗します。ページを再読み込みして新しいフォームを取得してください。

## 解決策の詳細

デプロイ時は `builder.Build()` の前にあるデモ用の一時プロバイダーの登録を、以下のいずれかに置き換えます。永続化したキーリングを共有するのは、同じ環境にある同一アプリの信頼できるレプリカだけに限ります。各レプリカで `SetApplicationName` を明示的に呼び出し、同じ固定名を指定します。

読み書きの権限はアプリだけに付与します。保存先を指定すると既定のポリシーが置き換わるので、保存時の暗号化も明示的に設定してください。以下の `certificate` はアプリ用に安全に用意した `X509Certificate2` 型の RSA 証明書です。各レプリカがキーリングを読むには、その証明書の秘密キーへのアクセス権が必要です。

### 1. ファイル共有（UNC またはマウントされたボリューム）: VM とベアメタルに最もシンプル

```csharp
// .NET 11, ASP.NET Core 11
builder.Services.AddDataProtection()
    .PersistKeysToFileSystem(new DirectoryInfo(@"\\fileserver\dpkeys\myapp"))
    .ProtectKeysWithCertificate(certificate)
    .SetApplicationName("MyApp");
```

Kubernetes では、共有 `PersistentVolume`（ReadWriteMany）をマウントし、`PersistKeysToFileSystem` をマウントパスに向けます。これにより、キーは個々の pod よりも長く存続します。共有ストレージが既にある場合、これが最も摩擦の少ない解決策です。

### 2. EF Core 経由のデータベース: データベースが既にある場合は追加のインフラが不要

[`Microsoft.AspNetCore.DataProtection.EntityFrameworkCore`](https://www.nuget.org/packages/Microsoft.AspNetCore.DataProtection.EntityFrameworkCore/) パッケージと、`IDataProtectionKeyContext` を実装するコンテキストを追加します。

```csharp
// .NET 11, EF Core 11
public class KeysDbContext : DbContext, IDataProtectionKeyContext
{
    public KeysDbContext(DbContextOptions<KeysDbContext> options) : base(options) { }
    public DbSet<DataProtectionKey> DataProtectionKeys => Set<DataProtectionKey>();
}
```

```csharp
// Program.cs
builder.Services.AddDbContext<KeysDbContext>(o =>
    o.UseSqlServer(builder.Configuration.GetConnectionString("Keys")));

builder.Services.AddDataProtection()
    .PersistKeysToDbContext<KeysDbContext>()
    .ProtectKeysWithCertificate(certificate)
    .SetApplicationName("MyApp");
```

アプリから `DataProtectionKeys` テーブルにアクセスできるようにします。この例では EF Core の SQL Server プロバイダーを使います。

### 3. Azure Blob Storage: App Service と Azure Container Apps にクリーンな選択肢

[`Azure.Extensions.AspNetCore.DataProtection.Blobs`](https://www.nuget.org/packages/Azure.Extensions.AspNetCore.DataProtection.Blobs) を追加します。接続文字列ではなくマネージド ID を使用してください。

```csharp
// .NET 11, ASP.NET Core 11
var credential = new ManagedIdentityCredential(ManagedIdentityId.SystemAssigned);
builder.Services.AddDataProtection()
    .PersistKeysToAzureBlobStorage(blobUri, credential)
    .ProtectKeysWithAzureKeyVault(keyUri, credential)
    .SetApplicationName("MyApp");
```

[`Azure.Extensions.AspNetCore.DataProtection.Keys`](https://www.nuget.org/packages/Azure.Extensions.AspNetCore.DataProtection.Keys) と `Azure.Identity` を追加します。Blob の URI（`blobUri`）と、バージョンを含まない Key Vault のキー URI（`keyUri`）を指定します。既存のキーを読み取るために必要なバージョンは保持してください。

### 4. 永続化を有効にした Redis

`Microsoft.AspNetCore.DataProtection.StackExchangeRedis` を使う場合は永続化を有効にし、キーリングがメモリ不足による追い出しや有効期限切れで失われないようにします。一時的なキャッシュではキーリングが失われることがあります。

```csharp
// .NET 11, ASP.NET Core 11
var redis = ConnectionMultiplexer.Connect(builder.Configuration.GetConnectionString("Redis")!);
builder.Services.AddDataProtection()
    .PersistKeysToStackExchangeRedis(redis, "DataProtection-Keys")
    .ProtectKeysWithCertificate(certificate)
    .SetApplicationName("MyApp");
```

## 落とし穴とバリエーション

**デプロイスロット。** 本番とステージングでキー、資格情報、アプリケーション名を分けます。信頼境界を越えてシークレットを共有してはいけません。アプリケーション名を変えるだけでは共有ストアを保護できません。

**デプロイ後。** 既存の保存先、元の保護機構へのアクセス権、実際に使っていたアプリケーション名を維持します。同じ名前でも、新しいキーリングでは以前のトークンを復号できません。

**偽造防止の検証は有効なままにします。** 検証に失敗したら詳細を含まない `400` を返し、フォームの再読み込みを促します。例外の詳細を返したり、トークンをログに記録したりしないでください。

## 関連記事

- [.NET 10.0.7 が ASP.NET Core Data Protection の CVE-2026-40372 を修正するために帯域外でリリース](/ja/2026/04/dotnet-10-0-7-oob-cve-2026-40372-dataprotection/) は、同じスタックの HMAC 検証の欠陥と、キーリングをパッチ適用しておきたい理由を扱っています。
- [ASP.NET Core Identity で refresh トークンを実装する方法](/ja/2026/04/how-to-implement-refresh-tokens-in-aspnetcore-identity/) は、同じ暗号化パイプラインのために Data Protection に依存しています。
- [Blazor の静的 SSR フォームが .NET 11 Preview 5 でクライアント側検証を取得](/ja/2026/06/blazor-static-ssr-client-side-validation-dotnet-11-preview-5/) は、静的にレンダリングされた Blazor フォームで antiforgery トークンが現れる場所です。
- [.NET 11 で Blazor の静的から対話的へのレンダリング境界をまたいで状態を保持する方法](/ja/2026/06/how-to-persist-state-across-the-blazor-static-to-interactive-render-boundary-in-dotnet-11/) は、「境界をまたいで状態が失われる」という関連するクラスのバグを扱っています。

## ソース

- [ASP.NET Core の偽造防止](https://learn.microsoft.com/en-us/aspnet/core/security/anti-request-forgery?view=aspnetcore-11.0)
- [Configure ASP.NET Core Data Protection](https://learn.microsoft.com/en-us/aspnet/core/security/data-protection/configuration/overview?view=aspnetcore-11.0) - 正確な `PersistKeysTo*`、`ProtectKeysWith*`、`SetApplicationName` の API とパッケージ名。
- [Key storage providers in ASP.NET Core](https://learn.microsoft.com/en-us/aspnet/core/security/data-protection/implementation/key-storage-providers?view=aspnetcore-11.0) - ファイルシステム、Azure Blob、Redis、EF Core のプロバイダー。
- [Data Protection key management and lifetime](https://learn.microsoft.com/en-us/aspnet/core/security/data-protection/configuration/default-settings?view=aspnetcore-11.0) - デフォルトの 90 日の有効期間とデフォルトのストレージの場所。
- [dotnet/aspnetcore #47185: The antiforgery token could not be decrypted](https://github.com/dotnet/aspnetcore/issues/47185) - 実際の報告とメンテナーのガイダンス。
