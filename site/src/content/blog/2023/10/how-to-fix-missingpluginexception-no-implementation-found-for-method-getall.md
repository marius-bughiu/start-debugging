---
title: "How to fix: MissingPluginException – No implementation found for method getAll"
description: "In Flutter, distinguish a missing getAll handler from a binding error or an empty shared_preferences store without overwriting saved settings."
pubDate: 2023-10-30
updatedDate: 2026-12-27
tags:
  - "flutter"
---

**If you just added `shared_preferences` to a running app, stop it completely and rebuild the same target.** If the error occurs only in a test or background task, check where that code runs first.

`MissingPluginException(No implementation found for method getAll on channel plugins.flutter.io/shared_preferences)`

On its first read, the legacy `SharedPreferences.getInstance()` API can call [`getAll` over a method channel](https://pub.dev/documentation/shared_preferences_platform_interface/2.4.2/method_channel_shared_preferences/MethodChannelSharedPreferencesStore/getAll.html). This [exception](https://api.flutter.dev/flutter/services/MissingPluginException-class.html) means no plugin handled that call on this engine. Other implementations can use different channels.

**Don’t save defaults after a failed read.** Keep the app and its data in place. Capture the error and stack trace, fix the failing call and retry the read. Check a known key before resuming writes.

## Check the first read at startup

If you need preferences before `runApp`, [initialize the binding](https://api.flutter.dev/flutter/widgets/WidgetsFlutterBinding/ensureInitialized.html) before the first plugin call. Otherwise `runApp` initializes it for you. This diagnostic `main.dart` displays only the number of visible keys. A failed read propagates the error before `runApp`.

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

- **`FlutterError` with `Binding has not yet been initialized`** occurred in a debug test with the binding line omitted. Check for an earlier read, including one in a service constructor.
- **`MissingPluginException` after initialization** means the call still has no handler. Initializing the binding gives Dart a messenger. It cannot add native code to the running app.
- **`0` on screen** means the read succeeded with no visible keys. If you expected data, check the app ID, build flavor, key prefix and storage backend before writing. Switching to `SharedPreferencesAsync` can change the Android store to DataStore.

## Check the native build

In a standard Flutter app, declare `shared_preferences` in `pubspec.yaml`. Flutter includes the Android and iOS implementations automatically. After adding or changing native plugin code, stop the app, run `flutter pub get`, then rebuild and launch the same flavor. [Hot reload and hot restart](https://docs.flutter.dev/packages-and-plugins/using-packages) only update Dart. Check the build and startup logs for the first plugin error.

If Gradle reports a `minSdk` conflict, check the resolved version in `pubspec.lock`. [The Android plugin at 2.5.5](https://github.com/flutter/packages/blob/shared_preferences_android-v2.5.5/packages/shared_preferences/shared_preferences_android/android/build.gradle.kts) declares `minSdk = 24`. That minimum applies at build time. Changing `minSdk` won’t register a handler in a running app.

For a release-only failure, compare the entry point, flavor and registration logs with debug. Leave the R8 settings alone. Investigate [a targeted keep rule](https://developer.android.com/topic/performance/app-optimization/keep-rules-best-practices) only if you can identify code the optimizer removed or renamed.

## Check which engine made the call

If preferences load on the main screen but fail on a second `FlutterEngine`, check the generated plugin registrant for `SharedPreferencesPlugin`. Verify that registration succeeded on the failing engine. Calling `registerWith()` in Dart cannot install a missing native handler.

- On Android, if [`FlutterActivity`](https://api.flutter.dev/javadoc/io/flutter/embedding/android/FlutterActivity.html#configureFlutterEngine(io.flutter.embedding.engine.FlutterEngine)) creates the engine and you override `configureFlutterEngine`, keep the call to `super.configureFlutterEngine(flutterEngine)`. For an externally supplied engine, check its creation code.
- In an [iOS add-to-app host](https://docs.flutter.dev/add-to-app/ios/add-flutter-screen), verify that `GeneratedPluginRegistrant` runs for the engine used by that screen. Avoid registering plugins twice.

## Check background execution

For a headless task such as `background_fetch`, follow the scheduler’s callback setup and check the engine it starts. For [an isolate you spawn yourself](https://docs.flutter.dev/perf/isolates#using-platform-plugins-in-isolates), pass the root isolate’s `RootIsolateToken` to the worker and call `BackgroundIsolateBinaryMessenger.ensureInitialized(token)` there before using platform channels.

## Test empty and failed reads separately

[Unit and widget tests](https://docs.flutter.dev/testing/plugins-in-tests) run without the app’s native plugins. To test an empty store, call [`SharedPreferences.setMockInitialValues({})`](https://pub.dev/documentation/shared_preferences/2.5.6/shared_preferences/SharedPreferences/setMockInitialValues.html) before the first read in that test. In a separate test, make the read throw and assert that the app makes no writes. Check native registration in an integration test.

**Verified on macOS arm64** with `dart analyze` and `flutter test --no-pub`. The host tests reproduced the three outcomes above. After a failed call, a retry with a simulated handler returned one existing key. No Android or iOS build was run.

Flutter 3.44.8, Dart 3.12.2, [`shared_preferences` 2.5.6](https://pub.dev/packages/shared_preferences/versions/2.5.6), [`shared_preferences_android` 2.5.5](https://pub.dev/packages/shared_preferences_android/versions/2.5.5), [`shared_preferences_foundation` 2.5.7](https://pub.dev/packages/shared_preferences_foundation/versions/2.5.7), [`shared_preferences_platform_interface` 2.4.2](https://github.com/flutter/packages/blob/shared_preferences_platform_interface-v2.4.2/packages/shared_preferences/shared_preferences_platform_interface/lib/method_channel_shared_preferences.dart), `jni` 1.1.2.
