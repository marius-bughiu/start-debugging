---
title: "修正方法: MissingPluginException: No implementation found for method getAll"
description: "Flutter のバインディングの初期化漏れ、getAll のハンドラが見つからない場合、shared_preferences のストアが空の場合を、保存済みの設定を上書きせずに見分けます。"
pubDate: 2023-10-30
updatedDate: 2026-12-27
tags:
  - "flutter"
lang: "ja"
translationOf: "2023/10/how-to-fix-missingpluginexception-no-implementation-found-for-method-getall"
translatedBy: "claude"
translationDate: 2026-05-01
---

**アプリの実行中に `shared_preferences` を追加した場合は、アプリを完全に停止して同じターゲットをビルドし直します。** テストやバックグラウンドタスクだけで失敗する場合は、まずそのコードの実行環境を確認してください。

`MissingPluginException(No implementation found for method getAll on channel plugins.flutter.io/shared_preferences)`

従来の API である `SharedPreferences.getInstance()` は、初回の読み込みで[メソッドチャネル経由で `getAll` を呼び出す](https://pub.dev/documentation/shared_preferences_platform_interface/2.4.2/method_channel_shared_preferences/MethodChannelSharedPreferencesStore/getAll.html)ことがあります。この[例外](https://api.flutter.dev/flutter/services/MissingPluginException-class.html)は、そのエンジン上で呼び出しを処理したプラグインがなかったことを示します。実装によっては別のチャネルを使います。

**読み込みに失敗したら、デフォルト値を書き込まないでください。** アプリとデータはそのまま残します。エラーとスタックトレースを記録し、原因を修正してから再度読み込みます。保存済みのキーを一つ確認してから書き込みを再開してください。

## 起動時の最初の読み込みを確認する

`runApp` より前に設定が必要な場合は、プラグインを呼び出す前に[バインディングを初期化します](https://api.flutter.dev/flutter/widgets/WidgetsFlutterBinding/ensureInitialized.html)。それ以外の場合は `runApp` が初期化します。次の診断用の `main.dart` は、取得できたキーの数だけを表示します。読み込みに失敗すると、`runApp` に到達する前にエラーが呼び出し元に伝わります。

```dart
import 'package:flutter/widgets.dart';
import 'package:shared_preferences/shared_preferences.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  final prefs = await SharedPreferences.getInstance();
  final count = prefs.getKeys().length;
  runApp(Text('$count', textDirection: TextDirection.ltr));
}
```

- **`FlutterError` で `Binding has not yet been initialized` と表示される**場合は、初期化の順序を確認します。デバッグモードのテストで初期化の行を省くと再現しました。サービスのコンストラクタなどで先に読み込んでいないか確認してください。
- **初期化後も `MissingPluginException` が出る**場合は、呼び出しを処理するハンドラが見つかっていません。バインディングの初期化で Dart からメッセージを送れるようになりますが、実行中のアプリにネイティブコードは追加されません。
- **画面に `0` が表示される**場合は、読み込みに成功し、取得できたキーが 0 件だったという意味です。保存したはずのデータが見つからなければ、書き込む前にアプリ ID、ビルドのフレーバー、キーの接頭辞、保存先を確認します。Android で `SharedPreferencesAsync` に切り替えると、読み込み先が DataStore に変わることがあります。

## ネイティブ側のビルドを確認する

通常の Flutter アプリでは `pubspec.yaml` に `shared_preferences` を指定すると、Android と iOS の実装が自動的に組み込まれます。プラグインのネイティブコードを追加または変更したら、アプリを停止し、`flutter pub get` を実行して、同じフレーバーでビルドし直して起動します。[ホットリロードとホットリスタート](https://docs.flutter.dev/packages-and-plugins/using-packages)で更新されるのは Dart コードだけです。ビルド時と起動時のログで、プラグインに関する最初のエラーを探してください。

Gradle が `minSdk` の競合を報告した場合は `pubspec.lock` でバージョンを確認します。[Android プラグインの 2.5.5](https://github.com/flutter/packages/blob/shared_preferences_android-v2.5.5/packages/shared_preferences/shared_preferences_android/android/build.gradle.kts) では `minSdk = 24` と指定されています。これはビルド時の要件です。`minSdk` を変更しても、実行中のアプリにハンドラは登録されません。

リリースビルドだけで失敗する場合は、エントリポイント、フレーバー、プラグイン登録時のログをデバッグビルドと比較します。R8 の設定はそのままにします。最適化で削除または改名されたコードを特定できた場合に限り、[対象を絞った keep ルール](https://developer.android.com/topic/performance/app-optimization/keep-rules-best-practices)を検討してください。

## 呼び出し元のエンジンを特定する

メイン画面では設定を読み込めるのに別の `FlutterEngine` で失敗する場合は、自動生成されたプラグイン登録コードで `SharedPreferencesPlugin` を探します。失敗した側のエンジンで登録が成功したかを確認してください。Dart から `registerWith()` を呼んでも、不足しているネイティブ側のハンドラは追加されません。

- Android で [`FlutterActivity`](https://api.flutter.dev/javadoc/io/flutter/embedding/android/FlutterActivity.html#configureFlutterEngine(io.flutter.embedding.engine.FlutterEngine)) がエンジンを生成し、`configureFlutterEngine` をオーバーライドしている場合は、`super.configureFlutterEngine(flutterEngine)` の呼び出しを残します。外部からエンジンを渡す場合は、その生成元を確認します。
- [既存の iOS アプリに Flutter を組み込む](https://docs.flutter.dev/add-to-app/ios/add-flutter-screen)場合は、該当の画面が使うエンジンに対して `GeneratedPluginRegistrant` が実行されているか確認します。プラグインの二重登録は避けてください。

## バックグラウンドでの実行を確認する

`background_fetch` などで画面を伴わないタスクを実行する場合は、スケジューラの手順に沿ってコールバックを設定し、起動されるエンジンを確認します。[自分で isolate を生成する](https://docs.flutter.dev/perf/isolates#using-platform-plugins-in-isolates)場合は、ルート isolate の `RootIsolateToken` を渡します。生成した isolate でプラットフォームチャネルを使う前に `BackgroundIsolateBinaryMessenger.ensureInitialized(token)` を呼び出します。

## 空のストアと読み込み失敗を別々にテストする

[ユニットテストとウィジェットテスト](https://docs.flutter.dev/testing/plugins-in-tests)では、アプリのネイティブプラグインは動作しません。空のストアを再現するには、テスト内の最初の読み込みの前に [`SharedPreferences.setMockInitialValues({})`](https://pub.dev/documentation/shared_preferences/2.5.6/shared_preferences/SharedPreferences/setMockInitialValues.html) を呼び出します。別のテストで読み込み時に例外を発生させ、書き込みが行われないことを確認します。ネイティブ側の登録は統合テストで確認してください。

**macOS arm64 で検証しました。** `dart analyze` と `flutter test --no-pub` を実行し、ホスト上のテストで上記の 3 通りの結果を再現しました。失敗後に模擬ハンドラを設定して再度読み込むと、既存のキーを 1 件取得できました。Android と iOS のビルドは実行していません。

Flutter 3.44.8, Dart 3.12.2, [`shared_preferences` 2.5.6](https://pub.dev/packages/shared_preferences/versions/2.5.6), [`shared_preferences_android` 2.5.5](https://pub.dev/packages/shared_preferences_android/versions/2.5.5), [`shared_preferences_foundation` 2.5.7](https://pub.dev/packages/shared_preferences_foundation/versions/2.5.7), [`shared_preferences_platform_interface` 2.4.2](https://github.com/flutter/packages/blob/shared_preferences_platform_interface-v2.4.2/packages/shared_preferences/shared_preferences_platform_interface/lib/method_channel_shared_preferences.dart), `jni` 1.1.2.
