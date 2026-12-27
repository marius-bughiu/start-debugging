---
title: ".NET MAUI Android のリリースビルドで R8 の縮小と難読化を有効にする方法"
description: ".NET MAUI の Android Release ビルドで R8 を有効にし、.NET 10 と 11 の AndroidR8ObfuscationMode の違いと、生成されたルールやメタデータを確認します。"
pubDate: 2026-09-13
template: how-to
tags:
  - "dotnet-maui"
  - "android"
  - "r8"
  - "dotnet-11"
  - "dotnet-10"
  - "google-play"
lang: "ja"
translationOf: "2026/09/how-to-enable-r8-shrinking-and-obfuscation-for-a-dotnet-maui-android-release-build"
translatedBy: "claude"
translationDate: 2026-09-13
---

**Android の Release ビルド**では、MAUI アプリの `.csproj` で `AndroidLinkTool` を `r8` に設定します。.NET 10 で Android パック [36.1.118](https://github.com/dotnet/android/releases/tag/36.1.118) を使う場合は、最適化と選択的な難読化のために `AndroidR8ObfuscationMode` も `private-members` に設定します。.NET 11 の [37.2.31](https://github.com/dotnet/android/releases/tag/37.2.31) ではこのモードが既定です。どちらのパックでもマネージドコードのトリミングは有効のままにします。

モードの指定だけでは R8 は有効になりません。`private-members` と表示されていても、実際には D8 を使っている場合があります。Android を対象に両方のプロパティを調べ、同じビルドの出力も確認します。

## MAUI アプリで R8 が扱うもの、扱わないもの

MAUI の Android パッケージには 2 種類のコードが含まれており、それぞれ別のツールで縮小されます。

- **マネージドコード** (C#、MAUI、BCL) は、`PublishTrimmed` が `true` のときに ILLink によってトリミングされます。R8 はこれを一切扱いません。C# の難読化は別の問題であり、R8 では解決できません。
- ライブラリや自動生成された Java ラッパーの **Java と Kotlin のバイトコード**は `classes*.dex` に変換されます。標準的な MAUI ビルドでは D8 がコードを縮小せずに DEX を生成します。R8 は未使用コードを削除し、最適化やルールの範囲内でのメンバー名の変更を行えます。

## 最小限のプロジェクト変更

**.NET 10** で .NET for Android 36.1.118 を使う場合、既定のモードは `disabled` です。既存の `Project` 要素内に次のグループを追加します。すでにここで `AndroidLinkTool` を `r8` に設定している場合は、モードだけを追加します。

```xml
<PropertyGroup Condition="'$(Configuration)' == 'Release' And
    $([MSBuild]::GetTargetPlatformIdentifier('$(TargetFramework)')) == 'android'">
  <AndroidLinkTool>r8</AndroidLinkTool>
  <AndroidR8ObfuscationMode>private-members</AndroidR8ObfuscationMode>
</PropertyGroup>
```

**.NET 11** で .NET for Android 37.2.31 を使う場合は、次のグループだけで十分です。既定の `private-members` を使うには、プロジェクトやビルドパイプラインで `disabled` に上書きしている箇所を削除します。

```xml
<PropertyGroup Condition="'$(Configuration)' == 'Release' And
    $([MSBuild]::GetTargetPlatformIdentifier('$(TargetFramework)')) == 'android'">
  <AndroidLinkTool>r8</AndroidLinkTool>
</PropertyGroup>
```

## AndroidLinkTool を設定したときに SDK が行うこと

どちらのパックでも R8 を選ぶと `Xamarin.Android.Common.targets` が `AndroidEnableProguard` を設定します。`EnableProguard` は指定しません。`Xamarin.Android.D8.targets` は multidex のためだけに R8 を呼ぶこともあるので、タスクの `EnableShrinking` を確認します。R8 を選んでも `AndroidDexTool` の値は `d8` になることがあります。

R8 を使うと `AndroidCreateProguardMappingFile` の既定値は `True` になります。ビルド時に `$(OutputPath)` に出力される `mapping.txt` は、Java のスタックトレースを復元するためにビルドごとに保存します。ファイルの存在だけでは名前が変わったかどうかは分かりません。

## マネージドコードのトリミングが Java バインディングを保護する仕組み

通常の Android Release ビルドの既定値は `PublishTrimmed=true` と `TrimMode=partial` です。36.1.118 では ILLink の処理中に `proguard_project_references.cfg` が生成されます。37.2.31 の CoreCLR ビルドではリンク後のアセンブリからルールを生成し、マネージドバインディングから呼び出す Java コードを保護します。

この 2 つのパックで `PublishTrimmed=false` にすると、ルールが欠けたまま R8 が実行されることがあります。XA4304 が参照ファイルの欠落を示していれば、トリミングを再度有効にします。ルールが欠けると実行時に `ClassNotFoundException` が発生する可能性があります。[Microsoft の MAUI ガイド](https://learn.microsoft.com/en-us/dotnet/maui/android/deployment/google-play-requirements?view=net-maui-10.0) は最新のサービス更新の適用を勧めています。.NET 10 では [36.1.135](https://github.com/dotnet/android/releases/tag/36.1.135) でバインドされた Java フィールドの保持に関する修正が入りました。.NET 11 でトリミングなしにルールを生成する必要がある場合は [37.2.65](https://github.com/dotnet/android/releases/tag/37.2.65) 以降を使います。

## R8 が実際に受け取る構成ファイル

`$(ProguardConfigFiles)` は空のままにします。値を指定すると `_CalculateProguardConfigurationFiles` の既定の一覧が**置き換わります**。ルールの追加には `@(ProguardConfiguration)` を使います。

- パックは後述の表に従って基本構成を選択します。`proguard_xamarin.cfg` はランタイムと名前に関するルールを追加し、`proguard_project_references.cfg` はバインディングを、`proguard_project_primary.cfg` は Java ラッパーを保護します。
- 実際の `--pg-conf` 入力で、アプリのルールとライブラリが提供するコンシューマールールを確認します。統合後の構成に `-dontobfuscate` があれば名前の変更が、`-dontoptimize` があれば最適化がアプリ全体で無効になります。

## 古いパックで Java の名前が保持された理由

2026 年 9 月 13 日の公開時に扱ったパックは 36.1.69 (.NET 10) と 37.0.0-rc.1.2257 (.NET 11 RC 1) です。どちらも `proguard_xamarin.cfg` に `-dontobfuscate` を挿入し、モードの選択には対応していませんでした。対応するパックを使ってください。インストール済みの SDK を書き換えたり、生成された keep ルールを削除したりすると、JNI による名前検索に失敗するおそれがあります。

## AndroidR8ObfuscationMode と R8 の動作

どちらのモードでも未使用の Java コードは削除されます。`disabled` は難読化を無効にし、`-dontoptimize` を含む基本構成を使います。`private-members` は最適化を有効にします。`AndroidLinkTool=r8` のとき、無効なモードを指定すると XA1050 が発生します。

| モード | 難読化 | 最適化のベースライン | デフォルト |
|---|---|---|---|
| `disabled` | なし、Java の名前はすべて保持 | `proguard-android.txt` | .NET 10 (36.1.118) |
| `private-members` | private および package-private メンバーの名前を変更可能 | `proguard-android-optimize.txt` | .NET 11 (37.2.31) |

`private-members` モードでは、R8 タスクが `-dontobfuscate` の代わりに次のルールを書き出します。

```proguard
-keep,allowshrinking,allowoptimization class **
-keepclassmembers,allowshrinking,allowoptimization class ** {
   public protected *;
}
-keep,allowoptimization interface ** {
   public protected *;
}
-keep,allowshrinking class * implements **
```

JNI のためにクラス名とインターフェイス名、public および protected メンバーの名前が保持されます。他の keep ルールによって、名前を変更できる範囲がさらに狭まることもあります。生成されたルールは残してください。

## 本当に意味のある keep ルールの書き方

Android の既定の項目が有効なら、両パックとも `proguard.cfg` を自動的に取り込みます。[keep ルールを追加](https://developer.android.com/topic/performance/app-optimization/keep-rules-best-practices)する前にライブラリのルールを確認します。Android の Release ビルドにだけ別ファイルを含める場合は `Platforms/Android/r8-custom.cfg` を作成し、次の項目を追加します。

```xml
<ItemGroup Condition="'$(Configuration)' == 'Release' And
    $([MSBuild]::GetTargetPlatformIdentifier('$(TargetFramework)')) == 'android'">
  <ProguardConfiguration Include="Platforms/Android/r8-custom.cfg" />
</ItemGroup>
```

たとえばリフレクションで `com.example.Probe` を読み込み、引数のない public コンストラクターを呼ぶ場合は、そのクラスとコンストラクターだけを保持します。

```proguard
-keep class com.example.Probe {
    public <init>();
}
```

調整中は、診断用のルールを 2 つ一時的に追加しておく価値があります。ご自身の `ProguardConfiguration` ファイルはアプリケーションの構成として扱われるため、グローバルオプションを使用できるからです。

```proguard
-printusage r8-usage.txt
-printconfiguration r8-merged.txt
```

`r8-merged.txt` で対象が広すぎる keep ルールとグローバルオプションを、`r8-usage.txt` で削除されたコードを確認します。調査が終わったら診断用の 2 行を削除します。

## 実際にハマりやすい注意点

- `AndroidR8IgnoreWarnings` の既定値は `True` です。警告の抑制を検討する前に、詳細ログで不足しているクラスを調べ、依存関係を解決します。
- `EnableR8` でも `AndroidLinkMode=r8` でも R8 は選択されません。`AndroidLinkMode` はマネージドコードのリンクを制御します。XA4304 が出たら、`ProguardConfiguration` のパスの綴りと大文字小文字も確認します。
- .NET 11 の [XA4322](https://learn.microsoft.com/en-us/dotnet/android/messages/xa4322) は、グローバルオプションが原因でライブラリの `proguard.txt` 全体が除外されたことを示します。ライブラリを更新するか、グローバルオプションを除いて必要な keep ルールをアプリに追加します。
- **R8 はビルド時間を消費します。** R8 は AndroidX と Play services のすべてのバイトコードに対してプログラム全体の解析を行うため、Release ビルドは目に見えて長くなると考えてください。Release だけで使うようにしてください。

## R8 が本当に実行されたかの確認

実際のターゲットフレームワークを指定してアプリのプロジェクトを調べます (.NET 10 では `net10.0-android`)。`NETCoreSdkVersion` は .NET SDK のバージョン、`AndroidNETSdkVersion` は Android パックのバージョンです。

```bash
dotnet msbuild MyApp.csproj -p:TargetFramework=net11.0-android -p:Configuration=Release \
  -getProperty:NETCoreSdkVersion,AndroidNETSdkVersion,PublishTrimmed,TrimMode \
  -getProperty:AndroidLinkTool,AndroidR8ObfuscationMode
```

1. 上の例では最後の 4 項目は順に `true`、`partial`、`r8`、`private-members` です。`disabled` と表示されたら、プロジェクトのインポートとコマンドラインの上書き設定を確認します。
2. 新しい Release ビルドのバイナリログ (`-bl`) で `_CompileToDalvik` 配下の `R8` タスクを探し、`EnableShrinking=True`、`ObfuscationMode=private-members`、`proguard-android-optimize.txt` を確認します。`D8` だけが実行された場合は条件とターゲットフレームワークを見直します。
3. `obj/Release` 以下で同じフレームワークとランタイムの `proguard/proguard_xamarin.cfg` を上のブロックと比較し、参照ファイルも生成されているか調べます。統合後のルールでグローバルオプションも確認します。`disabled` の場合はこのブロックの代わりに `-dontobfuscate` が入ります。
4. AAB を ZIP として開き、`BUNDLE-METADATA/com.android.tools/r8.json` の `options` にある `isShrinkingEnabled`、`isOptimizationsEnabled`、`isObfuscationEnabled` を調べます。ここでは 3 つとも `true` になるはずです。フラグから分かるのは各処理の有効・無効だけです。既定のマッピングの場所は `BUNDLE-METADATA/com.android.tools.build.obfuscation/proguard.map` です。

[Google Play の要件のプレビュー](https://support.google.com/googleplay/android-developer/answer/18852573) では、2027 年 2 月 15 日から DEX がアプリで 10 MB、ゲームで 50 MB を超える場合、取得できる指標 (最適化、縮小、難読化) ごとに 25% 以上を求めています。[Android vitals](https://developer.android.com/google/play/vitals/code-optimization) では非圧縮 DEX の下限値ちょうども対象に含めています。境界に当たる場合は Play Console で該当のバンドルを確認してください。

Play は `r8.json` の有効な統計情報を利用できます。統計情報がなければマッピングや DEX から難読化率を推定する場合があります。利用できる環境では `android analyze MyApp.aab` でローカルでも確認できます。AAB のサイズ削減やローカルの測定値だけでは承認は保証されません。Release で起動、バインディング、リフレクションをテストし、App Bundle Explorer でスコアと通知を確認します。

## 関連記事

- Play がネイティブライブラリのアラインメントを理由にバンドルを拒否した場合の対処法は、[16 KB ページサイズを理由に Google Play が MAUI アプリを拒否する問題](/ja/2026/08/fix-google-play-rejects-flutter-or-maui-app-for-16-kb-page-size/) で解説しています。
- ランタイムを切り替えると R8 が扱う APK の内容も変わります。[.NET 11 で MAUI Android アプリを Mono から CoreCLR に移行する](/ja/2026/09/migrate-a-dotnet-maui-android-app-from-mono-to-coreclr-in-dotnet-11/) を参照してください。
- 今回のサイクルで期限を迎えるもう 1 つの Play の要件は、[.NET MAUI から Android API レベル 36 をターゲットにする](/ja/2026/09/migrate-a-dotnet-maui-android-app-to-target-android-api-level-36/) で扱っています。
- Release ビルドが黙って進むのではなく Java ツールチェーン内で失敗する場合は、[MAUI Android で Gradle build failed to produce an .apk file が発生する問題](/ja/2026/05/fix-gradle-build-failed-to-produce-an-apk-file-in-maui-android/) から始めてください。
- 上記の `-printusage` の手法は、[Flutter Android のリリースビルドで Firebase Auth のサインインが保持されない問題](/ja/2026/08/fix-firebase-auth-sign-in-does-not-persist-in-a-flutter-android-release-build/) で R8 を原因から除外するのに使ったものと同じです。

## 参考資料

- [.NET for Android のビルドプロパティ](https://learn.microsoft.com/en-us/dotnet/android/building-apps/build-properties) (`AndroidLinkTool`, `AndroidR8ObfuscationMode`、`AndroidCreateProguardMappingFile`、`AndroidProguardMappingFile`、`AndroidR8IgnoreWarnings`)
- [.NET for Android のビルドアイテム](https://learn.microsoft.com/en-us/dotnet/android/building-apps/build-items) (`ProguardConfiguration`、`AndroidAppBundleMetaDataFile`)
- [dotnet/android #6612: .NET リンカーなしの R8](https://github.com/dotnet/android/issues/6612) と [#12535: 無条件の -dontobfuscate と Play の要件](https://github.com/dotnet/android/issues/12535)
- [dotnet/android #12668: 構成可能な private メンバーの難読化と最適化](https://github.com/dotnet/android/pull/12668) と [.NET 10 へのバックポート #12752](https://github.com/dotnet/android/pull/12752)
