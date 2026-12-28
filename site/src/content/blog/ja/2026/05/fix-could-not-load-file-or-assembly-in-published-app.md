---
title: "修正: System.IO.FileNotFoundException: Could not load file or assembly が発行済みアプリで発生する"
description: "dotnet run では動くのに dotnet publish 後に失敗するケースです。原因はランタイムではなく発行フォルダーに DLL がないことです。deps.json、ProjectReference の Private、トリミングを確認してください。"
pubDate: 2026-05-12
template: error-page
tags:
  - "errors"
  - "csharp"
  - "dotnet"
  - "dotnet-11"
  - "msbuild"
  - "publish"
  - "trimming"
lang: "ja"
translationOf: "2026/05/fix-could-not-load-file-or-assembly-in-published-app"
translatedBy: "claude"
translationDate: 2026-05-12
---

空の出力フォルダーを用意し、`dotnet run -c Release` と発行したアプリの実行結果を比べます。両方とも失敗する場合は、まず Release の設定を確認します。通常のフォルダー発行では、エラーに表示された DLL が出力先と `MyApp.deps.json` にあるかを調べます。

```text
Unhandled exception. System.IO.FileNotFoundException: Could not load file or assembly 'Contoso.Shared, Version=1.0.0.0, Culture=neutral, PublicKeyToken=null'. The system cannot find the file specified.
File name: 'Contoso.Shared, Version=1.0.0.0, Culture=neutral, PublicKeyToken=null'
   at MyApp.Program.Main(String[] args)

--- End of stack trace from previous location ---
   at System.Runtime.ExceptionServices.ExceptionDispatchInfo.Throw()
   at System.Runtime.CompilerServices.TaskAwaiter.ThrowForNonSuccess(Task task)
```

macOS arm64、SDK 11.0.100、ランタイム 11.0.0 で次の例を実行すると、Debug では `Hello world` と表示されます。Release では DLL が欠落します。1 行削除すると、Release ビルドも発行したアプリも動作します。

## なぜランタイムはアセンブリを見つけられないのか

ホストはアプリの依存関係マニフェストと選択したフレームワークを使って、[既定のアセンブリ検索](https://learn.microsoft.com/en-us/dotnet/core/dependency-loading/default-probing)を設定します。マニフェストに依存関係がない場合、ホストのトレースにも名前が出ないことがあります。条件付きの参照、ビルドターゲット、パッケージの設定を確認してください。

## 最小再現

空のディレクトリに 2 つのプロジェクトを作成します。以降のコマンドも同じディレクトリから実行します。

```bash
dotnet new classlib -n Contoso.Shared -f net11.0 --no-restore
dotnet new console -n MyApp -f net11.0 --no-restore
```

次の 3 ファイルの内容をそれぞれ置き換えます。

**`Contoso.Shared/Class1.cs`**

```csharp
namespace Contoso.Shared;

public sealed class Greeter
{
    public string Hello(string name) => $"Hello {name}";
}
```

**`MyApp/MyApp.csproj`**

```xml
<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <OutputType>Exe</OutputType>
    <TargetFramework>net11.0</TargetFramework>
  </PropertyGroup>
  <ItemGroup>
    <ProjectReference Include="../Contoso.Shared/Contoso.Shared.csproj">
      <Private Condition="'$(Configuration)' == 'Release'">false</Private>
    </ProjectReference>
  </ItemGroup>
</Project>
```

**`MyApp/Program.cs`**

```csharp
using System;
using Contoso.Shared;

Console.WriteLine(new Greeter().Hello("world"));
```

Debug でアプリを実行し、次に Release ビルドを新しいフォルダーに発行して、そのコピーを実行します。

```bash
dotnet run --project MyApp -c Debug
dotnet publish MyApp -c Release -o ./out
dotnet ./out/MyApp.dll
```

最後のコマンドは `FileNotFoundException` で失敗します。`out/` にも `out/MyApp.deps.json` にも `Contoso.Shared.dll` がありません。`dotnet run --project MyApp -c Release` も失敗します。条件式があるため、問題は Release に限られます。条件式を外すと Debug でも失敗します。

## 修正 1: コピーの抑止をやめる

プロジェクト参照は残し、`<Private ...>false</Private>` の行全体を削除します。[Private](https://learn.microsoft.com/en-us/visualstudio/msbuild/common-msbuild-project-items#projectreference) はローカルコピーの設定です。古いファイルの影響を避けるため、別の空のフォルダーに再度発行します。

```bash
dotnet publish MyApp -c Release -o ./out-fixed
dotnet ./out-fixed/MyApp.dll
```

`out-fixed/Contoso.Shared.dll` が存在し、コマンドの実行結果が `Hello world` になることを確認します。

NuGet の `PrivateAssets=all` は、親プロジェクトに何を引き渡すかを制御します。パッケージを直接参照するプロジェクトはそのアセットを引き続き使えます。`IncludeAssets` や `ExcludeAssets` で `runtime` が制限されていないか確認してください。

MS Learn の [Controlling dependency assets](https://learn.microsoft.com/en-us/nuget/consume-packages/package-references-in-project-files#controlling-dependency-assets) には、`PrivateAssets` が受け付けるすべての値と、それぞれが何を無効化するかが一覧されています。

## 修正 2: ホストトレースを有効にして探索ログを読む

.NET 10 以降では、[ホストのトレース](https://learn.microsoft.com/en-us/dotnet/core/tools/dotnet-environment-variables#dotnet_host_trace)を有効にして問題のあるコピーを実行します。別の PowerShell セッションで次のコマンドを実行します。

```powershell
$env:DOTNET_HOST_TRACE = "1"
$env:DOTNET_HOST_TRACEFILE = "host-trace.log"
dotnet ./out/MyApp.dll
```

Bash ではこのコマンドにだけ環境変数を設定します。

```bash
DOTNET_HOST_TRACE=1 DOTNET_HOST_TRACEFILE=host-trace.log dotnet ./out/MyApp.dll
```

選択されたランタイムと `MyApp.deps.json` のパスを調べます。この例ではトレースに `Contoso.Shared` は出現しませんでした。同じ結果なら、両方のマニフェストとプロジェクト参照を比較してください。

## 修正 3: トリミングが黙ってアセンブリを削っているとき

self-contained な .NET 11 アプリをトリミングすると、トリマーが静的解析で到達可能と証明できないアセンブリはすべて削除されます。`Assembly.Load("Plugins.Foo")`、`Type.GetType("Some.Type, Some.Assembly")`、そしてリフレクションベースの DI コンテナーの多くは、トリマーから見えません。アセンブリは発行出力から除外され、実行時に `FileNotFoundException` として現れます。

トリミングが原因か確認するには、トリマーの警告を致命的エラーに昇格させて一度発行します。

```xml
<!-- .NET 11 -->
<PropertyGroup>
  <PublishTrimmed>true</PublishTrimmed>
  <TrimmerSingleWarn>false</TrimmerSingleWarn>
  <SuppressTrimAnalysisWarnings>false</SuppressTrimAnalysisWarnings>
  <TreatWarningsAsErrors>true</TreatWarningsAsErrors>
</PropertyGroup>
```

これで `IL2026` や `IL3050` がリフレクションの呼び出し箇所を指して発行が失敗するなら、原因はトリミングです。修正は、トリマーが残してくれるようアセンブリをルートとして固定することです。

```xml
<!-- .NET 11 -->
<ItemGroup>
  <TrimmerRootAssembly Include="Plugins.Foo" />
</ItemGroup>
```

特定の型だけが対象なら、読み込みを引き起こすメソッドに `DynamicDependencyAttribute` を付けます。

```csharp
// .NET 11, C# 14
using System;
using System.Diagnostics.CodeAnalysis;

public static class PluginLoader
{
    [DynamicDependency(DynamicallyAccessedMemberTypes.PublicConstructors, "Plugins.Foo.Entry", "Plugins.Foo")]
    public static object Load() => Activator.CreateInstance(Type.GetType("Plugins.Foo.Entry, Plugins.Foo")!)!;
}
```

トリマーのルートと依存関係属性の一覧は [Prepare .NET libraries for trimming](https://learn.microsoft.com/en-us/dotnet/core/deploying/trimming/prepare-libraries-for-trimming) にあります。ランタイム側のより深い解説は、[ASP.NET Core 最小 API での Native AOT](/ja/2026/04/how-to-use-native-aot-with-aspnetcore-minimal-apis/) の記事が同じトリマー警告をより攻めた形で扱っています。

## 修正 4: ランタイムと発行先の RID を確認する

このメッセージだけでは、実行先に互換性のある .NET ランタイムがインストールされているかどうかは判断できません。

```text
Could not load file or assembly 'System.Runtime, Version=11.0.0.0, Culture=neutral, PublicKeyToken=b03f5f7f11d50a3a'
```

フレームワーク依存のアプリでホストから .NET のインストールまたは更新を求められたら、`MyApp.runtimeconfig.json` のフレームワークと実行先での `dotnet --list-runtimes` の出力を比較します。互換性のあるランタイムをインストールするか、対象の RID を指定して自己完結型で発行します。Windows x64 向けに発行する場合は、両プロジェクトの親ディレクトリから次のコマンドを実行します。出力先には空のフォルダーを使ってください。

```bash
# .NET 11
dotnet publish MyApp -c Release -r win-x64 --self-contained true -o ./out-win-x64
```

親ディレクトリにはプロジェクトファイルもソリューションファイルもないため、`MyApp` を省略すると `MSB1003` になります。自己完結型の発行では `MyApp.exe` と .NET ランタイムが出力されます。Release で `Private=false` の設定が残っていると、`Contoso.Shared.dll` は引き続きコピーされません。修正 1 と同じようにこの行を削除し、空のフォルダーに再度発行します。そのフォルダーに DLL があり、`MyApp.deps.json` にも記載されていることを確認します。

対応する記事 [.NET 11 の AWS Lambda のコールドスタート時間を短縮する方法](/ja/2026/04/how-to-reduce-cold-start-time-for-a-dotnet-11-aws-lambda/) では、発行のトレードオフ (サイズ vs ポータビリティ vs コールドスタート) をより深く扱っています。

もうひとつの RID 由来の失敗は、一部の RID 向けにしかネイティブバイナリを同梱しない NuGet パッケージです。`osx-arm64` 向けに発行しても、パッケージが `win-x64` と `linux-x64` のネイティブしか含んでいなければ、パッケージの `runtimes/win-x64/native/foo.dll` は発行から除外され、マネージドのラッパーが `FileNotFoundException` を投げます。修正は、パッケージのオーナーに不足を報告するか、必要な RID を同梱しているバージョンに固定することです。パッケージの `runtimes/` フォルダーが真実の源です。

## 落とし穴とよく似たケース

**`Could not load file or assembly 'X' or one of its dependencies`。** この文言だけでは、どの DLL が欠落しているかは判断できません。指定されたアセンブリとその依存関係を調べます。

**`FileLoadException` であって `FileNotFoundException` ではないケース。** `FileLoadException: Could not load file or assembly 'X, Version=2.0.0.0'` は、ファイルは存在するもののバージョン、カルチャー、または public key token が要求されたものと一致しないという意味です。これはアセンブリのバインディングリダイレクトの問題で、推移的依存がトップレベルだけで更新された場合によく起こります。修正は、解決グラフが単一バージョンに収束するよう、トップレベルの `PackageReference` に一致するバージョンを追加することです。.NET (Core) のランタイムは `app.config` のバインディングリダイレクトをもう読みません。読んでいたのは .NET Framework のランタイムだけです。`app.config` から移行した場合、リダイレクトは今は無視され、`deps.json` で解決されたバージョンがロードされます。

**`TypeLoadException` と `MissingMethodException`。** これらはアセンブリ未検出のエラーではありません。アセンブリはロードできたが、その中の型やメソッドが呼び出し側の期待するシグネチャと違うという意味で、ほぼ確実にバージョンの不一致です。修正の形は `FileLoadException` と同じで、バージョングラフをそろえます。

**`BadImageFormatException`。** ファイルはディスク上にあり名前も正しいが、アーキテクチャが間違っている (`x64` プロセスに `x86` の DLL を読み込んだ、ネイティブとしてマネージド DLL を読み込んだ、など) ケースです。両側の RID と `Platform` を確認してください。これは姉妹カテゴリーであり、`FileNotFoundException` の偽装ではありません。

**Single-file 発行。** 通常、マネージドアセンブリはバンドルから直接読み込まれます。この場合、`Assembly.Location` が空になることがあります。アプリと同じディレクトリに配置した外部ファイルには `AppContext.BaseDirectory` を使います。

**ASP.NET Core の IIS へのデプロイ。** 発行ではファイルがあるのに IIS では例外が出る場合、アプリプールの `Identity` に発行フォルダーへの読み取り権限があるか、`aspnetcorev2.dll` が現在のバージョン (`%programfiles%\IIS\Asp.Net Core Module\V2\aspnetcorev2.dll`) になっているかを確認してください。古い ANCM は古い `deps.json` を読み込みます。これはデプロイの問題で、ビルドの問題ではありません。

**プラグイン / 動的ロードコンテキスト。** `AssemblyLoadContext` 経由でプラグインを読み込む場合、プラグインのコンテキストはデフォルトコンテキストのアセンブリを継承しません。`Newtonsoft.Json` を呼び出すプラグインには、プラグインの横に独自の `Newtonsoft.Json.dll` か、プラグインのパスから構築した `AssemblyDependencyResolver` が必要です。修正 1 と同じ形ですが、対象はアプリフォルダーではなくプラグインフォルダーです。MS Learn のチュートリアル [Create a .NET application with plugins](https://learn.microsoft.com/en-us/dotnet/core/tutorials/creating-app-with-plugin-support) には、リゾルバーパターンのひととおりが書かれています。

**ビルドはコピーしたが発行はしなかった。** コンテンツファイルについては、`CopyToPublishDirectory` の評価後の値を確認します。必要に応じて `<None Update="settings.json" CopyToPublishDirectory="PreserveNewest" />` のように明示します。

## 関連記事

- [修正: プロジェクト参照を追加したあとに型または名前空間名が見つからない](/ja/2026/05/fix-the-type-or-namespace-name-could-not-be-found-after-project-reference/) はこの例外のコンパイル時のいとこで、同じ `Private` と `TargetFramework` のずれがビルドでは `CS0246`、実行時には `FileNotFoundException` として現れます。
- [修正: MSBuild MSB3027 could not copy exceeded retry count](/ja/2026/05/fix-msbuild-msb3027-could-not-copy-exceeded-retry-count/) は、発行フォルダーが中途半端に残る発行時のコピー失敗を扱います。
- [修正: Native AOT での PlatformNotSupportedException](/ja/2026/05/fix-platformnotsupportedexception-in-native-aot/) は、アセンブリは存在するのにコードパスが存在しない、似た形のトリム＆発行ケースです。
- [.NET 11 の AWS Lambda のコールドスタート時間を短縮する方法](/ja/2026/04/how-to-reduce-cold-start-time-for-a-dotnet-11-aws-lambda/) は同じ発行ステップにおける self-contained vs framework-dependent のトレードオフを論じています。
- [ASP.NET Core 最小 API で Native AOT を使う方法](/ja/2026/04/how-to-use-native-aot-with-aspnetcore-minimal-apis/) は、この種のバグをビルド時に捕まえるトリマー警告を、より深く扱う記事です。

## ソース

- [Understand dependency loading in .NET](https://learn.microsoft.com/en-us/dotnet/core/dependency-loading/overview) (MS Learn)
- [Host tracing in the .NET runtime host](https://learn.microsoft.com/en-us/dotnet/core/tools/dotnet-environment-variables#dotnet_host_trace) (Microsoft Learn)
- [Controlling dependency assets with PackageReference](https://learn.microsoft.com/en-us/nuget/consume-packages/package-references-in-project-files#controlling-dependency-assets) (MS Learn)
- [Prepare .NET libraries for trimming](https://learn.microsoft.com/en-us/dotnet/core/deploying/trimming/prepare-libraries-for-trimming) (MS Learn)
- [`DynamicDependencyAttribute` API reference](https://learn.microsoft.com/en-us/dotnet/api/system.diagnostics.codeanalysis.dynamicdependencyattribute) (MS Learn)
- [Create a .NET application with plugins](https://learn.microsoft.com/en-us/dotnet/core/tutorials/creating-app-with-plugin-support) (MS Learn)
- [`AppContext.BaseDirectory` API reference](https://learn.microsoft.com/en-us/dotnet/api/system.appcontext.basedirectory) (MS Learn)
