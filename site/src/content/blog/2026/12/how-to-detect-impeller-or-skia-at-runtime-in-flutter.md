---
title: "How to detect at runtime whether a Flutter app is rendering with Impeller or Skia"
description: "ui.ImageFilter.isShaderFilterSupported returns the engine's own _impellerEnabled flag, so it is a reliable Impeller-or-Skia check on every native platform. Tested on Flutter 3.44.8 on macOS, the iOS 27.1 simulator and an Android 16 emulator, with a logcat channel for the Vulkan vs OpenGLES backend and FlutterVersion for the version string."
pubDate: 2026-12-14
tags:
  - "flutter"
  - "dart"
  - "impeller"
  - "skia"
  - "android"
  - "ios"
---

**Short answer:** read `ui.ImageFilter.isShaderFilterSupported` from `dart:ui`. It looks like a feature probe, but on native platforms it is literally `return _impellerEnabled;`, a private `dart:ui` field the engine sets to `true` at isolate startup when it runs Impeller. On Flutter 3.44.8 it returned `false` on macOS (Skia by default there), `true` on macOS with `FLTEnableImpeller`, `true` on the iOS simulator, `true` on an Android 16 emulator, and `false` on the same emulator after opting out in `AndroidManifest.xml`. On the web it is hard-coded to `false`. Dart cannot see which Impeller backend is active (Metal, Vulkan or OpenGLES); on Android a five-line platform channel can read it from the engine's own logcat line. For the "version X" part of an About screen, use `FlutterVersion` from `package:flutter/services.dart`: Impeller and Skia ship inside the engine, so the engine revision is their version.

Everything below was run on Flutter 3.44.8 (stable, engine `0cd610717b`, Dart 3.12) from Homebrew on an Apple silicon Mac, against a macOS debug build, an iOS 27.1 simulator, and the `PluginAdMob_API36` emulator (Android 16, arm64).

## Why there is no `isImpeller` API, and why this getter works anyway

The question comes up because Flutter never shipped a public "which renderer am I on" API. The framework talks to the engine through `dart:ui`, and the renderer is an engine detail. One answer on [the Stack Overflow question](https://stackoverflow.com/questions/79688193) says exactly that and stops. The other suggests `isShaderFilterSupported` with no evidence. The engine source settles it.

In `dart:ui` on 3.44.8, `lib/ui/natives.dart` declares:

```dart
// engine/src/flutter/lib/ui/natives.dart, Flutter 3.44.8
// Used internally to indicate whether the Engine is using Impeller for
// rendering.
@pragma('vm:entry-point')
bool _impellerEnabled = false;
```

and `lib/ui/painting.dart` exposes it, unchanged, through `ImageFilter`:

```dart
// engine/src/flutter/lib/ui/painting.dart, Flutter 3.44.8
static bool get isShaderFilterSupported => _impellerEnabled;
```

The field is written from C++ in `DartUI::InitForIsolate`, which runs for every root isolate:

```cpp
// engine/src/flutter/lib/ui/dart_ui.cc, Flutter 3.44.8
if (settings.enable_impeller) {
  result = Dart_SetField(dart_ui, ToDart("_impellerEnabled"), Dart_True());
}
```

So the getter is not "does this GPU happen to support shader filters". It reports `Settings::enable_impeller`, the same value that decides which rasterizer the shell creates. The framework itself relies on it: `StretchEffect` in `packages/flutter/lib/src/widgets/stretch_effect.dart` branches on `ui.ImageFilter.isShaderFilterSupported` to pick the Impeller-only stretch shader.

The name is a historical accident of why the field was exposed (`ImageFilter.shader` throws `UnsupportedError` on Skia). If a future release adds shader filters to another backend, the getter could stop meaning "Impeller", which is a good reason to wrap it in one function you own instead of sprinkling it around.

There is a second, tooling-only window onto the same field: `dart:ui` registers a VM service extension, `ext.ui.window.impellerEnabled`, in debug and profile builds (it is skipped when `dart.vm.product` is true). That is what DevTools reads. It is useful from a test harness, not from app code.

## A minimal About screen that names the renderer

```dart
// Flutter 3.44.8, Dart 3.12
import 'dart:ui' as ui;

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

const _channel = MethodChannel('dev.probe/renderer');

/// True when the engine runs Impeller. Always false on the web.
bool get isImpeller => ui.ImageFilter.isShaderFilterSupported;

/// Best-effort backend name. Only Android can answer, by reading the
/// engine's own startup line from logcat; everywhere else returns null.
Future<String?> rendererBackend() async {
  if (kIsWeb || defaultTargetPlatform != TargetPlatform.android) return null;
  try {
    return await _channel.invokeMethod<String>('backend');
  } on MissingPluginException {
    return null;
  }
}

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  debugPrint('RENDERER_PROBE impeller=$isImpeller web=$kIsWeb '
      'platform=$defaultTargetPlatform '
      'flutter=${FlutterVersion.version} engine=${FlutterVersion.engineRevision}');
  rendererBackend().then((b) => debugPrint('RENDERER_PROBE backend=$b'));
  runApp(const MaterialApp(home: AboutScreen()));
}

class AboutScreen extends StatelessWidget {
  const AboutScreen({super.key});

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('About')),
      body: Center(
        child: FutureBuilder<String?>(
          future: rendererBackend(),
          builder: (context, snapshot) {
            final engine =
                kIsWeb ? 'Web renderer' : (isImpeller ? 'Impeller' : 'Skia');
            final backend = snapshot.data;
            return Text(backend == null
                ? 'Rendered with $engine (Flutter ${FlutterVersion.version})'
                : 'Rendered with $engine, $backend (Flutter ${FlutterVersion.version})');
          },
        ),
      ),
    );
  }
}
```

The `kIsWeb` check matters. The web build of `dart:ui` (`flutter_web_sdk/lib/ui/painting.dart`) defines `static bool get isShaderFilterSupported => false;`, so without the guard a CanvasKit or skwasm app would label itself "Skia". CanvasKit is Skia compiled to WebAssembly, so that is half true, but skwasm is not something you want reported as plain Skia. If you need to tell those two apart, that is a different question, covered in [CanvasKit vs skwasm for Flutter web](/2026/09/canvaskit-vs-skwasm-for-flutter-web-in-2026/). I did not run the web build for this post; the web result comes from the 3.44.8 web SDK source.

## What each platform actually reported

The probe app above was built with `flutter create --platforms=android,ios,macos,web` and run unmodified on each target. The first line comes from the engine; the `RENDERER_PROBE` lines come from the app.

macOS, default `Info.plist` (Flutter 3.44.8 still renders macOS with Skia unless you opt in):

```text
flutter: RENDERER_PROBE impeller=false web=false platform=TargetPlatform.macOS flutter=3.44.8 engine=0cd610717b
flutter: RENDERER_PROBE backend=null
```

macOS with `<key>FLTEnableImpeller</key><true/>` added to the built app's `Info.plist`:

```text
[IMPORTANT:flutter/shell/platform/embedder/embedder_surface_metal_impeller.mm(52)] Using the Impeller rendering backend (Metal).
flutter: RENDERER_PROBE impeller=true web=false platform=TargetPlatform.macOS
```

Flutter 3.47 flipped the desktop default to Impeller, as described in [the 3.47 desktop Impeller post](/2026/08/flutter-3-47-impeller-default-renderer-on-desktop/), so on 3.47+ the first result becomes `true` without the plist key. That is exactly the kind of change a runtime check protects you from guessing about.

iOS 27.1 simulator (iPhone Duo), read with `xcrun simctl spawn <udid> log show --predicate 'process == "Runner"'`:

```text
(Flutter) flutter: RENDERER_PROBE impeller=true web=false platform=TargetPlatform.iOS
```

The same build with `FLTEnableImpeller` set to `false` in `Info.plist` still printed `impeller=true`. That matches the engine: in `common/settings.h`, `enable_impeller` is a `static constexpr` `true` on iOS and the iOS simulator, and `switches.cc` ignores the Impeller flags there. On iOS the check is always `true` and the backend is always Metal.

Android 16 emulator, debug and release APKs (`flutter build apk --target-platform android-arm64`), read with `adb logcat -s flutter`:

```text
I flutter : [IMPORTANT:flutter/shell/platform/android/android_context_gl_impeller.cc(104)] Using the Impeller rendering backend (OpenGLES).
I flutter : RENDERER_PROBE impeller=true web=false platform=TargetPlatform.android
I flutter : RENDERER_PROBE backend=OpenGLES
```

The emulator reports Impeller on OpenGLES, not Vulkan. That is deliberate: `GetActualRenderingAPIForImpeller` in `android_context_dynamic_impeller.cc` returns early for known emulators ("Avoid using Vulkan on known emulators"), and does the same for Huawei devices, MediaTek boards below API 31 and a list of known-bad SoCs. The fallback stays inside Impeller, so `isShaderFilterSupported` remains `true`.

Same emulator, debug APK with `<meta-data android:name="io.flutter.embedding.android.ImpellerBackend" android:value="vulkan" />` in the manifest:

```text
I flutter : [IMPORTANT:flutter/shell/platform/android/android_context_vk_impeller.cc(62)] Using the Impeller rendering backend (Vulkan).
I flutter : RENDERER_PROBE impeller=true web=false platform=TargetPlatform.android
I flutter : RENDERER_PROBE backend=Vulkan
```

Same emulator, debug APK with `<meta-data android:name="io.flutter.embedding.android.EnableImpeller" android:value="false" />`:

```text
I flutter : [IMPORTANT:flutter/shell/common/shell.cc(528)] [Action Required]: Impeller opt-out deprecated.
I flutter : RENDERER_PROBE impeller=false web=false platform=TargetPlatform.android
I flutter : RENDERER_PROBE backend=null
```

That last case is the one that matters most, because it is the only way a 3.44.8 Android app ends up on Skia that you can reproduce on demand.

## The Android Skia fallback is decided before Dart starts

The worry with any flag is that the engine might start with Impeller requested, fail, fall back to Skia, and leave the flag saying `true`. On Android 3.44.8 that cannot happen, and the reason is ordering. `FlutterMain::SelectedRenderingAPI` in `flutter_main.cc` picks the rendering API before any isolate exists:

```cpp
// engine/src/flutter/shell/platform/android/flutter_main.cc, Flutter 3.44.8
if (settings.enable_impeller &&
    api_level >= kMinimumAndroidApiLevelForImpeller && !IsVivante()) {
  return AndroidRenderingAPI::kImpellerAutoselect;
}
return AndroidRenderingAPI::kSkiaOpenGLES;
```

`kMinimumAndroidApiLevelForImpeller` is `29`. Right after, the caller rewrites `settings.enable_impeller` to `false` for `kSkiaOpenGLES` and `kSoftware`, and to `true` for every Impeller variant. Those settings are what `DartUI::InitForIsolate` later copies into `_impellerEnabled`. So the three real-world Skia paths on Android (API 28 and below, Vivante GPUs, and the manifest opt-out) all produce `false`, and the Vulkan-to-OpenGLES fallback, which happens later inside `AndroidContextDynamicImpeller`, never touches the flag. I only exercised the opt-out path; the API-level and Vivante paths are from the source, since no API 28 image or Vivante device was available.

## Reading the backend name on Android

Dart has no access to "Metal vs Vulkan vs OpenGLES". The engine logs it once at startup, at `IMPORTANT` level, and that line is printed in release builds too (it appeared in the release APK run above). An Android app may read its own process's logcat output without any permission, so the cheapest reliable way to surface the backend is to read that line back:

```kotlin
// android/app/src/main/kotlin/dev/probe/probe/MainActivity.kt
// Flutter 3.44.8, Kotlin 2.x
package dev.probe.probe

import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel
import kotlin.concurrent.thread

class MainActivity : FlutterActivity() {
    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "dev.probe/renderer")
            .setMethodCallHandler { call, result ->
                if (call.method != "backend") return@setMethodCallHandler result.notImplemented()
                thread {
                    // An app may read its own process's log lines without any permission.
                    val line = try {
                        ProcessBuilder("logcat", "-d", "-s", "flutter:I", "--pid=${android.os.Process.myPid()}")
                            .redirectErrorStream(true).start()
                            .inputStream.bufferedReader().readLines()
                            .lastOrNull { it.contains("rendering backend") }
                    } catch (e: Exception) { null }
                    val backend = line?.substringAfter("backend (")?.substringBefore(")")
                    runOnUiThread { result.success(backend) }
                }
            }
    }
}
```

Treat this as diagnostics, not as logic your app branches on. It parses a human-readable log message that the engine can reword in any release, the logcat buffer can rotate on a chatty device, and the Vulkan line is skipped when the engine runs with the `quiet` setting (checked in `android_context_vk_impeller.cc`; the OpenGLES line in `android_context_gl_impeller.cc` is unconditional). A `null` from the channel means "unknown", not "Skia"; the Skia decision still comes from `isShaderFilterSupported`. On Vulkan with validation layers enabled the line reads `Vulkan with Validation Layers`, which the `substringBefore(")")` handles.

On iOS and macOS there is nothing to read: Impeller on Apple platforms is Metal only, so `isImpeller ? 'Metal' : 'Skia'` is the whole answer there. On Windows and Linux, 3.47+ Impeller runs on OpenGL (ES), as covered in [migrating a Windows or Linux desktop app to Impeller](/2026/10/migrate-a-flutter-windows-or-linux-desktop-app-to-impeller/).

## The version string for an About screen

The question asked for "Impeller version X" or "Skia version Y". Neither renderer has a separate version: both are compiled into the engine, and the engine is pinned per Flutter release by `bin/internal/engine.version`. The closest honest answer is the Flutter version plus the engine revision, and since flutter_tools injects them as dart-defines on every `flutter run` and `flutter build`, `FlutterVersion` in `package:flutter/services.dart` exposes them as compile-time constants:

```dart
// Flutter 3.44.8
import 'package:flutter/services.dart';

final about = 'Flutter ${FlutterVersion.version} '
    '(engine ${FlutterVersion.engineRevision}, Dart ${FlutterVersion.dartVersion})';
// On this machine: "Flutter 3.44.8 (engine 0cd610717b, Dart ...)"
```

The values are `String?` and are `null` when the code was not built by flutter_tools (for example a plain `dart` test of a pure Dart package). You cannot override them: flutter_tools exits with "FLUTTER_VERSION is used by the framework and cannot be set using --dart-define" if you try.

## `flutter test` runs Skia unless you ask

One gotcha for anyone writing a test around this helper. The `flutter_tester` host used by `flutter test` defaults to Skia on 3.44.8:

```dart
// test/renderer_test.dart, Flutter 3.44.8
import 'dart:ui' as ui;
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('renderer under flutter test', () {
    print('TEST_PROBE impeller=${ui.ImageFilter.isShaderFilterSupported}');
  });
}
```

```text
$ flutter test test/renderer_test.dart
TEST_PROBE impeller=false
$ flutter test --enable-impeller test/renderer_test.dart
TEST_PROBE impeller=true
```

So a widget test that asserts on "Impeller" text passes or fails depending on a CLI flag, not on your code. Golden tests that use `ImageFilter.shader` hit the same split: on the default tester the shader constructor throws `UnsupportedError`, which is why [the progressive blur post](/2026/11/progressive-blur-in-flutter-when-shadermask-over-backdropfilter-fails/) falls back to a banded blur behind this same getter.

## Edge cases worth knowing

- **Opt-outs are on borrowed time.** The `[Action Required]: Impeller opt-out deprecated` message is printed from `shell/common/shell.cc` whenever `enable_impeller` is false and the platform sets `warn_on_impeller_opt_out` (Android and iOS do). When the opt-out disappears, `isShaderFilterSupported` will simply be `true` on Android 10+.
- **`ImpellerBackend` is a real manifest key.** `FlutterEngineFlags.java` declares `--impeller-backend=` as `ImpellerBackend`, allowed in release. `SelectedRenderingAPI` honors an explicit `vulkan` or `opengles` request only in non-release builds (`#ifndef FLUTTER_RELEASE`); release builds take the autoselect path.
- **Profile builds behave like release here.** The getter is a plain field read with no `assert` or `kDebugMode` involvement, so it is safe in every build mode. Only the `ext.ui.window.impellerEnabled` service extension is limited to debug and profile.
- **Add-to-app engines.** Each `FlutterEngine` builds its own `Settings`, so in a host app that creates engines with different flags, the answer is per engine, which is per isolate. Read it inside the Flutter UI you care about.
- **Do not use it to gate performance work.** If a screen janks only on one renderer, measure it with [DevTools' frame chart](/2026/05/how-to-profile-jank-in-a-flutter-app-with-devtools/) instead of branching on the renderer. The flag tells you what is running, not why it is slow.

## Sources

- [Stack Overflow: How to detect Impeller or Skia in Flutter app?](https://stackoverflow.com/questions/79688193)
- [`ImageFilter.isShaderFilterSupported` API docs](https://api.flutter.dev/flutter/dart-ui/ImageFilter/isShaderFilterSupported.html)
- [`FlutterVersion` API docs](https://api.flutter.dev/flutter/services/FlutterVersion-class.html)
- [`lib/ui/natives.dart` at 3.44.8](https://github.com/flutter/flutter/blob/3.44.8/engine/src/flutter/lib/ui/natives.dart)
- [`lib/ui/dart_ui.cc` at 3.44.8](https://github.com/flutter/flutter/blob/3.44.8/engine/src/flutter/lib/ui/dart_ui.cc)
- [`shell/platform/android/flutter_main.cc` at 3.44.8](https://github.com/flutter/flutter/blob/3.44.8/engine/src/flutter/shell/platform/android/flutter_main.cc)
- [`shell/platform/android/android_context_dynamic_impeller.cc` at 3.44.8](https://github.com/flutter/flutter/blob/3.44.8/engine/src/flutter/shell/platform/android/android_context_dynamic_impeller.cc)
- [Impeller rendering engine documentation](https://docs.flutter.dev/perf/impeller)
