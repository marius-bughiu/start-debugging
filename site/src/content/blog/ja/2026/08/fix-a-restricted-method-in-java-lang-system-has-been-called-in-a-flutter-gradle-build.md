---
title: "解決: Flutter の Gradle ビルドで A restricted method in java.lang.System has been called が出る"
description: "Flutter の Android ビルドで JDK 24 以降のネイティブアクセス警告が出たら、呼び出し元クラス、JAR のパス、JVM を特定し、Gradle のビルドスクリプトの依存関係を調べます。"
pubDate: 2026-08-22
updatedDate: 2026-12-28
template: error-page
tags:
  - "errors"
  - "flutter"
  - "android"
  - "gradle"
  - "jdk"
lang: "ja"
translationOf: "2026/08/fix-a-restricted-method-in-java-lang-system-has-been-called-in-a-flutter-gradle-build"
translatedBy: "claude"
translationDate: 2026-08-22
---

[JEP 472](https://openjdk.org/jeps/472) のこの警告は、ネイティブアクセスが許可されていないモジュールが `System.load` または `System.loadLibrary` を呼び出したことを示します。`warn` モードでは JVM は呼び出しを許可します。ビルドが失敗した場合は、処理を止めたエラーを別途探してください。まず **2 行目の呼び出し元クラスと JAR のパス** を確認し、どの JVM が警告を出したかを調べます。

当初のテストでは、Windows 11 上で Flutter 3.44.2 stable (リビジョン `c9a6c48423`)、Gradle 9.1.0、JDK 26.0.2 (`26.0.2+10-55`)、Microsoft OpenJDK 21.0.11 を使用しました。

## エラーの実際の出力

```text
WARNING: A restricted method in java.lang.System has been called
WARNING: java.lang.System::load has been called by net.rubygrapefruit.platform.internal.NativeLibraryLoader in an unnamed module (file:/C:/Users/mariu/.gradle/wrapper/dists/gradle-9.1.0-all/7wzd0jkjit61aq2p43wpjgij9/gradle-9.1.0/lib/native-platform-0.22-milestone-28.jar)
WARNING: Use --enable-native-access=ALL-UNNAMED to avoid a warning for callers in this module
WARNING: Restricted methods will be blocked in a future release unless native access is enabled
```

この例では、Gradle 9.1.0 に同梱の `native-platform` JAR にある `net.rubygrapefruit.platform.internal.NativeLibraryLoader` が `System::load` を呼び出しています。ライブラリ名を指定した場合は `System::loadLibrary` と表示されます。`com.sun.jna.Native` とあれば、呼び出し元は JNA です。JNA を読み込むツールは複数あります。

## "a restricted method in java.lang.System has been called" は何を意味しますか?

JDK 24 で導入された JEP 472 により、`System::load`、`System::loadLibrary`、`Runtime::load`、`Runtime::loadLibrary` は制限付きメソッドになり、JNI の `native` メソッドのバインドも制限付き操作になりました。制限付きとは、コードがランタイムの外へ出る前に JVM が明示的な同意を求めるという意味です。不良なネイティブライブラリは、JVM が報告できない形でヒープを破壊しうるためです。

JVM は呼び出し元モジュールにネイティブアクセスが許可されているかを確認します。許可がない場合、`warn` モードでは警告を出します。

警告は同じ JVM 内で**呼び出し元モジュールごとに 1 回**表示されます。このループは同じライブラリの読み込みを 3 回試みます。

```java
// JDK 26.0.2, plain javac, no flags
public class MultiProbe {
    public static void main(String[] args) {
        for (int i = 0; i < 3; i++) {
            try { System.load("C:/Windows/System32/winhttp.dll"); }
            catch (Throwable t) { /* ignore */ }
        }
        System.out.println("DONE-MULTI");
    }
}
```

このテストでは警告が 1 回表示され、その後に `DONE-MULTI` と出力されました。JAR のパスが同じでも、別のモジュールや JVM からの警告がビルドログに繰り返し現れることがあります。

JDK 26.0.2 では `--illegal-native-access=warn` を指定したときとデフォルト設定での出力が一致しました。

そして最後の行は予告であって、あなたのコードに対する非推奨通知ではありません。"Blocked in a future release" が指しているのは将来の JDK であり、将来の Gradle や Flutter ではありません。

## どの JDK バージョンでこれが出て、なぜ JDK 21 では出ないのですか?

下限は JDK 24 です。この警告は JDK 21 や 17 には存在しません。同じ検証コードを Microsoft OpenJDK 21.0.11 で実行すると `DONE-MULTI` だけが表示されます。

ここは正確に押さえておく価値があります。制限は 2 段階で入ってきたからです。JDK 22 と 23 は Foreign Function and Memory API の制限付きメソッドについて警告するため、メッセージには `java.lang.foreign.Linker` などが現れます。JNI 側、つまりここで扱っている `java.lang.System::load` の形は JDK 24 で入りました。警告に `java.lang.System` が出ているなら、使用中の JDK は 24 以降です。

これが Flutter で重要なのは、Flutter がマシン上で最も新しい JDK を選ぶわけではないからです。`packages/flutter_tools/lib/src/android/java.dart` に従い、次の順序で 1 つを解決します。

1. `flutter config --jdk-dir` で保存されたパス。
2. Android Studio に同梱された JBR。
3. `JAVA_HOME`。
4. `PATH` 上の最初の `java`。

`flutter doctor --verbose` で Flutter が選んだ Java の実行ファイルとバージョンを確認します。Gradle デーモンやワーカーは別の JDK を使っている場合があります。

## Gradle はすでにデーモンへ --enable-native-access を渡していますか?

Gradle 8.14 と 9.1.0 では、対象の JDK とネイティブサービスの設定によって決まります。`gradle-base-services-8.14.jar` と `gradle-base-services-9.1.0.jar` の `org.gradle.internal.jvm.JpmsConfiguration` のバイトコードでは、処理は同じでした。`forDaemonProcesses(int, boolean)` と `forWorkerProcesses(int, boolean)` が対象の Java バージョンを `24` と比較し、24 以上でブール値が真のときに `--enable-native-access=ALL-UNNAMED` を含むリストを返します。呼び出し側の `DefaultDaemonStarter` と `DefaultWorkerProcessBuilder` は、そのブール値として `NativeServices.NativeServicesMode.isPotentiallyEnabled()` を渡します。

ビルドの実行中に、ログのプロセス ID を `jps -l` の出力と照合します。`<pid>` をその番号に置き換えて、JVM のバージョンと起動引数を手元で確認してください。

```bash
# JDK 26.0.2 jcmd against a running Gradle 9.1.0 daemon
jps -l
jcmd <pid> VM.version
jcmd <pid> VM.command_line
```

JDK 26.0.2 上で動く Gradle 9.1.0 のデーモンでは、`--add-opens` の各項目に混じって `--enable-native-access=ALL-UNNAMED` が 1 つだけ表示されます。ここから分かることが 2 つあります。

- 独自の `org.gradle.jvmargs` を設定しても上書きされません。`gradle.properties` に `org.gradle.jvmargs=-Xmx4G -XX:MaxMetaspaceSize=2G` を置いても、デーモンのコマンドラインには `-Xmx4G`、`-XX:MaxMetaspaceSize=2G` に加えて `--enable-native-access=ALL-UNNAMED` が**そのまま**残ります。これは Flutter で特に重要です。アプリのテンプレートが既定で空でない `org.gradle.jvmargs` 行を持っているためです。
- 一方で `org.gradle.native=false` を設定するとフラグは消えます。`isPotentiallyEnabled()` が偽を返すからです。これは対処ではなく、Gradle がネイティブ統合そのものを丸ごと止める設定で、ファイルシステム監視も一緒に失われます。

この結果は調べたデーモンについてのものです。Gradle 8.14 のリリースノートにもあるように、IDE などの Tooling API クライアントは独自の JVM で動作し、JNI を使うことがあります。

## ビルド内のどの JVM が警告を出しているのですか?

**警告を出したプロセスを特定します。** 詳細なビルドログで警告の前後にあるプロセスの起動やタスクの実行に関するメッセージを確認します。PID またはプロセスごとのログを使って、Gradle クライアント、デーモン、別プロセスで動くワーカーを区別してください。出力が混在している場合、2 行目だけでは JVM を特定できません。

**JAR のフルパスを確認します。** Gradle 9.1.0 自体に `gradle-9.1.0/lib/plugins/jna-5.17.0.jar` が含まれています。`~/.gradle/caches/modules-2/` 配下のパスは Gradle が成果物をキャッシュした場所を示します。JNA のファイル名やキャッシュのパスだけでは、プラグインが読み込んだとは断定できません。

**ビルドスクリプトのクラスパスを調べます。** Android アプリには `runtimeClasspath` という構成が存在しない場合があります。`debugRuntimeClasspath` が示すのはアプリのデバッグ版の実行時依存関係です。どのビルドプラグインが JNA を使うかは分かりません。Gradle のガイド「[Viewing Dependencies](https://docs.gradle.org/current/userguide/viewing_debugging_dependencies.html#sec:listing-dependencies)」では、選択したプロジェクトの `buildscript` ブロックの `classpath` 構成に宣言された依存関係を `buildEnvironment` で表示する方法を説明しています。

`android/` ディレクトリでラッパーを実行します。macOS または Linux では次のコマンドを使います。

```bash
./gradlew :app:buildEnvironment
```

Windows PowerShell では同じディレクトリでバッチファイルを実行します。

```powershell
.\gradlew.bat :app:buildEnvironment
```

**`net.java.dev.jna:jna` が表示された場合**は、ツリーをたどって JNA を取り込んだ依存関係を調べます。選択されたバージョンを警告にある JAR のパスと照合してください。一致しても、その JAR を読み込んだ JVM までは特定できません。

**JNA が表示されない場合**は、警告のパスを Gradle の配布物のパスと照合します。レポートの対象は `:app` だけです。ログがほかのプロジェクトや別途組み込んだビルドを指している場合は、そちらのビルドスクリプトの依存関係を確認します。別の JVM で動くワーカーなら、起動コマンドとクラスパスを調べます。レポートを生成する前に構成段階で失敗した場合は、そのエラーから調べてください。

## どうすれば警告を消せますか?

**まず互換性を確認します。** Gradle の実行には Java 24 なら Gradle 8.14 以降、Java 25 なら 9.1.0 以降、Java 26 なら 9.4.0 以降が必要です。Flutter 3.44.2 のプロジェクトでは Gradle 9.1.0、AGP 9.0.1、Kotlin 2.3.20 を使いました。`android/gradle/wrapper/gradle-wrapper.properties` を変更する前に、ほかのツールがそのバージョンに対応しているか確認してください。Gradle 9.4.0 の場合、ラッパーで指定する URL は次のとおりです。

```properties
# Flutter 3.44.2 default is gradle-9.1.0-all; 9.4.0+ is required for JDK 26
distributionUrl=https\://services.gradle.org/distributions/gradle-9.4.0-all.zip
```

当初の Gradle 9.1.0 と JDK 26.0.2 の組み合わせでは、次のエラーでビルドが失敗しました。このエラーは警告とは別の問題です。

```text
BUG! exception in phase 'semantic analysis' in source unit '_BuildScript_' Unsupported class file major version 70
```

Flutter はこのケースを認識します。`gradle_errors.dart` が `Unsupported class file major version\s+\d+` に一致し、Gradle のバージョンが Flutter の使う Java のバージョンと非互換であることを伝えるボックスを、`flutter doctor --verbose` への案内とともに表示します。

**その JVM を起動したツールを確認します。** 互換性のある更新版や開発元の案内を探してください。Flutter が想定外の JDK を選んだ場合は、上記の選択順序を確認します。デーモンの引数を変更しても、別プロセスのクライアント JVM には反映されません。

ネイティブアクセスの制限は維持してください。`--enable-native-access=ALL-UNNAMED` は、その JVM のクラスパス上のすべてのコードにネイティブアクセスを許可します。警告を消すためにこのオプションを `org.gradle.jvmargs`、`kotlin.daemon.jvmargs`、`GRADLE_OPTS` に追加しないでください。

## --illegal-native-access=allow を gradle.properties に入れても安全ですか?

いいえ。ほかのメンバーの JVM が起動できなくなるおそれもあります。

`--illegal-native-access` は JEP 472 とともに JDK 24 で導入されました。JDK 21 には存在せず、未知の `-` オプションは JVM 起動時に致命的です。

```text
Unrecognized option: --illegal-native-access=deny
Error: Could not create the Java Virtual Machine.
Error: A fatal exception has occurred. Program will exit.
```

共有設定に `--illegal-native-access` を追加しないでください。`allow` モードは制限を緩めるもので、JEP 472 では一時的な措置とされています。

## 警告がエラーになると何が起きますか?

JDK 26.0.2 で `--illegal-native-access=deny` を指定したテストでは、Gradle のネイティブライブラリを読み込むと次の例外が発生しました。

```text
Exception in thread "main" net.rubygrapefruit.platform.NativeException: Failed to load native library 'native-platform.dll' for Windows 11 amd64.
	at net.rubygrapefruit.platform.internal.NativeLibraryLoader.load(NativeLibraryLoader.java:67)
	at net.rubygrapefruit.platform.Native.init(Native.java:60)
Caused by: java.lang.IllegalCallerException: Illegal native access from an unnamed module (file:/C:/.../gradle-9.1.0/lib/native-platform-0.22-milestone-28.jar)
	at java.base/java.lang.Module.ensureNativeAccess(Module.java:311)
	at java.base/java.lang.System$1.ensureNativeAccess(System.java:2110)
```

ライブラリは DLL の読み込み失敗を報告しました。`Caused by` をたどって `IllegalCallerException` を探すと、JDK が呼び出しを拒否した理由が分かります。

## 関連記事

- [Toolchain installation does not provide the required capabilities: \[JAVA_COMPILER\]](/ja/2026/08/fix-toolchain-installation-does-not-provide-the-required-capabilities-in-flutter/) は、Gradle が JDK ではなく JRE を解決してしまうという、Flutter の JDK 事情のもう半分を扱っています。
- [Gradle task assembleDebug failed with exit code 1](/ja/2026/07/fix-gradle-task-assembledebug-failed-with-exit-code-1-in-flutter/) では、Flutter の Android ビルドログから本当のエラーを取り出す手順を追っています。
- [flutter doctor が cmdline-tools コンポーネントの不足を報告する](/ja/2026/08/fix-flutter-doctor-cmdline-tools-component-is-missing/) は、`flutter doctor --verbose` 自体が不満を訴えている場合の対になる記事です。
- [SDK 35 をターゲットにした後に Flutter の UI が Android のナビゲーションバーに重なる](/ja/2026/08/fix-flutter-ui-overlaps-the-android-navigation-bar-after-targeting-sdk-35/) も、Android プラットフォーム側の変更が Flutter プロジェクトに遅れて現れる事例です。

## 参考資料

- [JEP 472: Prepare to Restrict the Use of JNI](https://openjdk.org/jeps/472)。制限付きメソッドと `--enable-native-access` による同意を定義しています。
- Inside Java の [JDK 24: Prepares Restricted Native Access](https://inside.java/2024/12/09/quality-heads-up/)。JDK 24 の変更に関する Quality Outreach の告知です。
- [Gradle の Java 互換性マトリクス](https://docs.gradle.org/current/userguide/compatibility.html)。各 Java リリースに必要な Gradle バージョンが載っています。
- [Gradle 8.14 リリースノート](https://docs.gradle.org/8.14/release-notes.html)。Java 24 のデーモン対応を追加し、Tooling API 自体の JNI 要件に触れています。
- Flutter 3.44.2 のソース: JDK の解決順は `packages/flutter_tools/lib/src/android/java.dart`、class file バージョンのハンドラーは `packages/flutter_tools/lib/src/android/gradle_errors.dart`。
