---
title: ".NET 8 から .NET 11 への移行: 完全チェックリスト"
description: "安定版 SDK で .NET 8 から .NET 11 に移行するためのチェックリスト。破壊的変更の確認、発行した ASP.NET Core アプリの動作確認、ロールバックの準備を扱います。"
pubDate: 2026-05-28
updatedDate: 2026-11-02
template: migration
tags:
  - "migration"
  - "dotnet-8"
  - "dotnet-11"
  - "csharp-14"
  - "ef-core-11"
lang: "ja"
translationOf: "2026/05/migrate-from-dotnet-8-to-dotnet-11-full-checklist"
translatedBy: "claude"
translationDate: 2026-05-28
---

**訂正 — 2026年11月2日:** .NET 11 をリリース済み LTS として説明していた誤りを訂正しました。SDK 固定、パッケージ、ホスティング、シリアライズ、EF クエリ、ロック、ロールバックも見直しました。以前の移行実績に関する記述には記録されたテストの裏付けがありませんでした。

.NET 8 のサポートは **2026年11月10日** に終了しました。[Microsoft のサポート方針](https://dotnet.microsoft.com/en-us/platform/support/policy/dotnet-core)によると、.NET 10 LTS と .NET 11 STS はどちらも **2028年11月14日** にサポートが終了します。ランタイムに最新のパッチを適用し、アプリを再配置してください。SDK のインストールだけでは配備済みのアプリは更新されません。

## 1. 基準を記録し SDK を選ぶ

配備中のランタイム、ビルド SDK、OS、依存関係、テスト結果、代表的な動作を記録します。移行前の成功は回帰調査に役立ちますが、その後のすべての失敗が移行原因だと証明するものではありません。

```bash
dotnet --info
dotnet --list-sdks
dotnet --version
dotnet restore
dotnet list package --include-transitive
dotnet test -c Release
```

SDK を切り替える前にソリューションのディレクトリで上のコマンドを実行します。ローカルと CI に [安定版の .NET 11 SDK](https://dotnet.microsoft.com/en-us/download/dotnet/11.0) をインストールし、ソリューションのルートに次の `global.json` を置いて [SDK を選択](https://learn.microsoft.com/en-us/dotnet/core/tools/global-json)します。ターゲットフレームワークはプロジェクトファイルで指定します。

```json
{
  "sdk": {
    "version": "11.0.100",
    "rollForward": "latestFeature",
    "allowPrerelease": false
  }
}
```

同じディレクトリで `dotnet --version` を実行してください。`latestFeature` はインストール済みの安定版 11.0 SDK のうち、11.0.100 以降で最も新しいものを選びます。依存関係をロックして SDK も固定する場合は、両方の環境にインストールした完全なバージョンを `version` に指定し、`rollForward` を `disable` にします。古い RC 版に固定したまま安定版だけをインストールすると「A compatible .NET SDK was not found」と表示されます。

## 2. ターゲットと依存関係を個別に見直す

サンプルだけで動作を確認するには、空のディレクトリに `global.json` をコピーし、次の内容を同じ場所に `Smoke.csproj` として保存します。

```xml
<Project Sdk="Microsoft.NET.Sdk.Web">
  <PropertyGroup>
    <TargetFramework>net11.0</TargetFramework>
    <Nullable>enable</Nullable>
    <ImplicitUsings>enable</ImplicitUsings>
  </PropertyGroup>
</Project>
```

言語バージョンを固定する必要がなければ、SDK と TFM の既定値を使います。C# 14 は .NET 10 とともにリリースされました。

**すべての `Microsoft.*` パッケージを11へ上げてはいけません。** 製品ごとにバージョン系列が異なります。対応 TFM、依存関係、プロバイダー、リリース状態を確認してください。EF Core、本体プロバイダー、Design パッケージ、ツールは各ドキュメントに従って揃えます。集中管理なら `Directory.Packages.props` も確認します。`net8.0` パッケージはそのまま互換性を持つ場合があり、NuGet が新しいターゲットだからという理由だけで古い .NET Standard アセットを優先するわけではありません。

## 3. 途中の全バージョンを確認する

[.NET 9](https://learn.microsoft.com/en-us/dotnet/core/compatibility/9.0)、[.NET 10](https://learn.microsoft.com/en-us/dotnet/core/compatibility/10.0)、[.NET 11](https://learn.microsoft.com/en-us/dotnet/core/compatibility/11) の互換性一覧と、使用するフレームワーク／プロバイダーの注意事項を読みます。.NET 11 の一覧は明示的に作成途中とされています。

- **BinaryFormatter:** .NET 9 以降は組み込み実装が例外を投げますが、API の型は残っています。別形式を優先してください。[移行ガイド](https://learn.microsoft.com/en-us/dotnet/standard/serialization/binaryformatter-migration-guide/)は任意のシリアライズ型を生成せず NRBF を読む方法も説明しています。変換が必ず古い .NET 8 アプリの実行を必要とするわけではありません。
- **ホスティング:** `WebHostBuilder`、`IWebHost`、`WebHost` は [.NET 10 で非推奨になりました](https://learn.microsoft.com/en-us/aspnet/core/breaking-changes/10/webhostbuilder-deprecated?view=aspnetcore-10.0)。すべての `IWebHostBuilder`／`ConfigureWebHostDefaults` コードが削除された根拠ではありません。新規コードでは `WebApplication.CreateBuilder` を優先し、実際の診断に対応します。
- **EF クエリ:** SQL Server では EF8 がコレクションの JSON パラメーター化を導入し、[EF10 の新しい既定はスカラーパラメーターです](https://learn.microsoft.com/en-us/ef/core/what-is-new/ef-core-10.0/whatsnew#improved-translation-for-parameterized-collection)。実際の DB／プロバイダーで SQL と実行計画を確認します。無差別な `ToList()` は処理をメモリに移す可能性があり、万能な修正ではありません。
- **シリアライズとコンパイル:** 実際の JSON 契約、日付、数値、enum、多態性をテストします。span 変換など具体的な診断を調べ、span オーバーロードが常に配列に勝つとは仮定しません。
- **ロック:** `System.Threading.Lock` と Monitor は両方とも再入可能です。静的に `Lock` 型の式と、`object` にキャストした参照では別の仕組みを使います。同じ状態の保護に混在させないでください。ロック変更はリターゲットの必須条件ではありません。
- [**Azure Functions 4.x**](https://learn.microsoft.com/en-us/azure/azure-functions/dotnet-isolated-process-guide#supported-versions) は分離ワーカーモデルで .NET 11 をサポートしています。`Azure.Functions.Sdk` 1.0.1 以降と `Microsoft.Azure.Functions.Worker` への明示的な参照が必要です。移行前に言語とホスティングプランの対応状況も確認してください。

## 4. 配備する成果物を検証する

次は簡単なスモークテスト用エンドポイントを提供する完全な `Program.cs` です。本番の認証、コントローラー、DB は構成しません。

```csharp
var builder = WebApplication.CreateBuilder(args);
var app = builder.Build();
app.MapGet("/health", () => Results.Ok(new { status = "ok" }));
app.Run();
```

```bash
dotnet restore
dotnet build -c Release --no-restore
dotnet test -c Release --no-build
dotnet publish -c Release --self-contained false
dotnet bin/Release/net11.0/publish/Smoke.dll --urls http://127.0.0.1:5080
```

別のターミナルから発行済みのアプリにアクセスします。この例にはテストプロジェクトがないので、`dotnet test` が成功してもエンドポイントの動作は確認できません。

```bash
curl -i http://127.0.0.1:5080/health
```

macOS arm64、SDK 11.0.101、ASP.NET Core 11.0.1 での応答は HTTP 200 で、本文は `{"status":"ok"}` でした。Ctrl+C でサーバーを停止します。フレームワーク依存の配備ではホストに対応するランタイムが必要です。自己完結型では対象の RID と `--self-contained true` を指定し、対象 OS でテストします。

staging では認証、認可、読み書き契約、トランザクション、バックグラウンド処理、ロールバックも確認します。合意した負荷で性能を測定してください。trimming／AOT を使うなら実際の発行警告に対応して発行物を実行します。注釈だけで任意の動的コード生成が Native AOT 対応になるわけではありません。

## 5. ロールバック互換性を保つ

旧成果物と設定を保管します。DB スキーマ、保存データ、メッセージ、認証状態が新旧の共存可否を決めます。最初の書き込みで自動的にロールバック不能になるわけではなく、SDK 変更だけで DB マイグレーションが生じることもありません。互換性のある変更を使い、切り替え前にトラフィックを戻す手順を練習してください。

ローカルで確認したのはこの最小構成の Web アプリです。本番環境の移行、EF やデータベースの更新、Azure への配備、性能測定は行っていません。

## 追加の一次資料

- [System.Threading.Lock](https://learn.microsoft.com/en-us/dotnet/api/system.threading.lock?view=net-10.0)
- [C# 14 span overload resolution](https://learn.microsoft.com/en-us/dotnet/core/compatibility/core-libraries/10.0/csharp-overload-resolution)
- [.NET application publishing](https://learn.microsoft.com/en-us/dotnet/core/deploying/)
