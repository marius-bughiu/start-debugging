---
title: "Why is my Flutter app bundle over 100 MB with ndk debugSymbolLevel 'FULL'?"
description: "Since Flutter 3.32 the engine's libflutter.so ships unstripped and AGP copies its full DWARF into BUNDLE-METADATA when debugSymbolLevel is FULL. A counter app goes from 42.8 MB to 130.1 MB, but the bytes users download do not change. Use SYMBOL_TABLE, not NONE."
pubDate: 2026-12-18
tags:
  - "flutter"
  - "android"
  - "gradle"
  - "app-size"
---

If your Flutter `.aab` jumped from about 20 MB to well over 100 MB after a Flutter upgrade, and your release build type contains `ndk { debugSymbolLevel 'FULL' }`, the extra size is native debug information for the Flutter engine, stored in the bundle's `BUNDLE-METADATA` folder. Since Flutter 3.32.0 the engine's `libflutter.so` arrives unstripped (about 164 MB with DWARF for arm64), and the Android Gradle Plugin (AGP) copies all of that DWARF into the bundle when you ask for `FULL`. Google Play uses it to symbolicate crashes and never ships it to devices, so your users' download size does not change. Delete the line or set it to `SYMBOL_TABLE`. Do not set it to `NONE`: `flutter build appbundle` then fails its own strip check.

Everything below was measured on Flutter 3.44.8 (Dart 3.12.2, engine `0cd610717b`), AGP 9.0.1, Gradle 9.1.0, NDK 28.2.13676358 and OpenJDK 17 on macOS, with a freshly created counter app.

## The numbers for one counter app

The question that prompted this post ([Stack Overflow 79707141](https://stackoverflow.com/questions/79707141)) reports a bundle going from 19.4 MB to 139.6 MB between Flutter 3.22.5 and 3.32.5, with no new assets, while the arm64 APK stayed near 20 MB. That is reproducible with the default `flutter create` template and nothing else. Same project, same code, only the `debugSymbolLevel` line changed:

| `ndk { debugSymbolLevel = ... }` in `release` | AAB size | Symbols in `BUNDLE-METADATA` (compressed) | `base/lib/` native code (compressed) | `flutter build` result |
| --- | --- | --- | --- | --- |
| not set (template default) | 42.8 MB | 22.9 MB (`.sym` files) | 19.2 MB | succeeds |
| `"SYMBOL_TABLE"` | 42.8 MB | 22.9 MB (`.sym` files) | 19.2 MB | succeeds |
| `"FULL"` | **130.1 MB** | 110.2 MB (`.dbg` files) | 19.2 MB | succeeds |
| `"NONE"` | 19.9 MB | none | 19.2 MB | **fails, exit code 1** |

Two things stand out. The "not set" bundle and the `SYMBOL_TABLE` bundle are byte-identical (same SHA-1), so AGP 9.0.1 already extracts a symbol table for this project without being told to. And the `base/lib/` folder, which is what Play turns into the APKs that devices install, is identical across all four builds: hashing every file under `base/lib/` gives the same digest for `NONE`, the default and `FULL`.

The split APKs confirm it from the other side. `flutter build apk --release --split-per-abi` produced `app-arm64-v8a-release.apk` at exactly 14,883,060 bytes with `FULL` and with `NONE`.

## Where the 110 MB comes from

List the bundle with `unzip -lv` and the big entries are obvious:

```bash
# Flutter 3.44.8, AGP 9.0.1 - FULL build, entries over 200 KB
unzip -lv build/app/outputs/bundle/release/app-release.aab | awk '$1>200000 {print $1, $3, $NF}'
```

```text
152098528 36326370 BUNDLE-METADATA/com.android.tools.build.debugsymbols/arm64-v8a/libflutter.so.dbg
141448552 36180363 BUNDLE-METADATA/com.android.tools.build.debugsymbols/armeabi-v7a/libflutter.so.dbg
151475472 36618577 BUNDLE-METADATA/com.android.tools.build.debugsymbols/x86_64/libflutter.so.dbg
  1224008   363266 BUNDLE-METADATA/com.android.tools.build.debugsymbols/arm64-v8a/libapp.so.dbg
  ...
 11581856  5409718 base/lib/arm64-v8a/libflutter.so
  2884496  1129274 base/lib/arm64-v8a/libapp.so
```

(Columns: uncompressed bytes, compressed bytes, path.) Each `libflutter.so.dbg` is about 150 MB of DWARF, 36 MB compressed, and there is one per ABI. Three ABIs times 36 MB is the jump.

That DWARF comes straight from the engine artifact Gradle downloads. The release engine jar for arm64 (`io.flutter:arm64_v8a_release:1.0.0-<engine hash>` in the Gradle cache) contains a `libflutter.so` of 163,774,472 bytes:

```bash
# NDK 28.2.13676358 on macOS
NDK_BIN=$ANDROID_SDK/ndk/28.2.13676358/toolchains/llvm/prebuilt/darwin-x86_64/bin
file -b lib/arm64-v8a/libflutter.so
# ELF 64-bit LSB shared object, ARM aarch64, ... with debug_info, not stripped
$NDK_BIN/llvm-readelf -S lib/arm64-v8a/libflutter.so | grep -E 'debug|symtab'
```

It has `.debug_info`, `.debug_line`, `.debug_loc`, `.debug_ranges`, `.debug_str` and a `.symtab`. During `bundleRelease`, AGP strips that file down to the 11.6 MB copy in `base/lib/arm64-v8a/` and, depending on `debugSymbolLevel`, saves what it removed:

- `SYMBOL_TABLE` keeps only the symbol table, written as `libflutter.so.sym` (18.5 MB uncompressed for arm64). The Android docs describe this level as enough for function names in Play Console's symbolicated stack traces.
- `FULL` keeps the symbol table plus all DWARF sections, written as `libflutter.so.dbg` (152 MB for arm64). That adds file names and line numbers to the stack traces.

The same applies to your Dart code in `libapp.so`, but that is small (around 1 to 3 MB per ABI) and not the problem.

## Why it started with a Flutter upgrade

Before Flutter 3.32 the engine team stripped `libflutter.so` before publishing it. With nothing left to extract, `debugSymbolLevel 'FULL'` added almost nothing for the engine, which is why the line could sit in a `build.gradle` for years without anyone noticing.

Two changes in the Flutter repository moved stripping into your build:

1. [flutter/flutter#160260](https://github.com/flutter/flutter/pull/160260) (first in stable 3.29.0) makes the Flutter Gradle plugin force AGP to download the NDK, through an empty `CMakeLists.txt` whose comment says AGP "requires the NDK in order to strip debug symbols from native libraries".
2. [flutter/flutter#161546](https://github.com/flutter/flutter/pull/161546) (first in stable 3.32.0) stops stripping the Android engine builds, because AGP now does it when the NDK is installed. The same PR adds a release-only check to `flutter build appbundle` that runs `apkanalyzer files list` on the bundle and fails unless `libflutter.so.sym` or `.dbg` and `libapp.so.sym` or `.dbg` are present.

So on 3.32 and later, the full engine DWARF is in your build for the first time, and `FULL` faithfully copies it into the bundle. Flutter 3.44 later did the same for `libapp.so`; the [unobfuscated DWARF warning post](/2026/11/fix-unobfuscated-dwarf-debugging-information-warning-in-flutter-android-builds/) covers that side.

## The fix

Remove the `ndk` block from your `release` build type, or make it explicit:

```kotlin
// android/app/build.gradle.kts - Flutter 3.44.8, AGP 9.0.1
android {
    buildTypes {
        release {
            signingConfig = signingConfigs.getByName("debug")
            ndk {
                debugSymbolLevel = "SYMBOL_TABLE"
            }
        }
    }
}
```

The Groovy equivalent for an older `build.gradle`:

```groovy
// android/app/build.gradle - Groovy DSL
android {
    buildTypes {
        release {
            ndk {
                debugSymbolLevel 'SYMBOL_TABLE'
            }
        }
    }
}
```

Then rebuild:

```bash
flutter build appbundle --release
# ✓ Built build/app/outputs/bundle/release/app-release.aab (42.8MB)
```

No `flutter clean` is needed. In the runs for this post the level changed between consecutive builds without cleaning, and each bundle matched its clean size.

You keep function names in Play Console's native crash and ANR stack traces, which is what most teams actually read. You lose engine file names and line numbers, which are mainly useful if you are debugging the Flutter engine's C++ itself. If you need them for a specific investigation, switch to `FULL` for that release only.

If the bundle stays large after removing the line, look for a second `ndk { debugSymbolLevel ... }` block. Play's own help shows it under `defaultConfig`, which applies to every build type, so a copy-pasted snippet may live there instead of under `release`.

## Why `NONE` is the wrong fix

`NONE` gives the smallest bundle, 19.9 MB, but Flutter refuses it:

```text
Release app bundle failed to strip debug symbols from native libraries.
Please run flutter doctor and ensure that the Android toolchain does not
report any issues.
```

`flutter build appbundle` exits with code 1 even though Gradle wrote the `.aab`. The check cannot tell "you turned symbols off" apart from "AGP could not strip the engine", and the second case would mean shipping 164 MB engine libraries to users, so Flutter treats a bundle without `.sym` or `.dbg` files as broken. In CI that exit code fails the job.

You also gain nothing from `NONE`. Users never download `BUNDLE-METADATA`, so the 23 MB of symbol tables cost you only upload time, and in exchange Play Console can show function names instead of raw addresses for native crashes.

## Does the AAB size matter at all?

Mostly no. Google Play's size limits are measured on the compressed download that each device receives, not on the size of the file you upload ([Play Console Help: Optimize your app's size](https://support.google.com/googleplay/android-developer/answer/9859372)). Bundle metadata is for tools and the store, and the [Android App Bundle format](https://developer.android.com/guide/app-bundle/app-bundle-format) keeps it outside the modules that become APKs. The test above shows the same thing locally: the native libraries under `base/lib/` and the split APKs are bit-for-bit the same with and without symbols.

Where it does matter:

- **Upload time and CI artifacts.** A 130 MB artifact per build adds up in artifact storage and in the upload step to Play.
- **Symbol file limits.** The Android docs list a size limit for native debug symbols ([Include native debug symbols](https://developer.android.com/build/include-native-symbols)). FULL engine DWARF for three ABIs is 448 MB uncompressed in this test, and a larger app with native plugins adds to it.
- **Hand-off of the bundle.** If you send the `.aab` to a third-party store or tester, the size is real for them.

## Reducing the bundle further without losing anything users need

If you only target physical devices, drop the x86_64 ABI from the bundle. The emulator ABI is the third copy of every engine library and symbol file:

```bash
# Flutter 3.44.8 - arm and arm64 only
flutter build appbundle --release --target-platform android-arm,android-arm64
```

| Level | All three ABIs | arm + arm64 only |
| --- | --- | --- |
| `SYMBOL_TABLE` | 42.8 MB | 28.3 MB |
| `FULL` | 130.1 MB | 86.4 MB |

Do this only if you are sure no supported device needs x86_64 (some Chromebooks do). It changes what Play can serve, unlike the symbol level.

Dart-level symbols are a separate setting. `--split-debug-info` and `--obfuscate` move Dart symbol data out of `libapp.so` into files you keep for `flutter symbolize` ([Flutter docs: Obfuscate Dart code](https://docs.flutter.dev/deployment/obfuscate)). They do not touch the engine DWARF and will not fix a 130 MB bundle.

## Checking your own bundle in one minute

```bash
# Sizes of everything over 1 MB, compressed column second
unzip -lv build/app/outputs/bundle/release/app-release.aab \
  | awk '$1>1000000 {printf "%8.1f MB %8.1f MB  %s\n", $1/1e6, $3/1e6, $NF}'
```

If the large lines are under `BUNDLE-METADATA/com.android.tools.build.debugsymbols/` and end in `.dbg`, you have `FULL` somewhere. If they are under `base/lib/` and the `libflutter.so` there is over 100 MB, stripping failed, and Flutter's strip check should already have stopped the build; run `flutter doctor -v` and check the NDK.

## Related

- [Fix: The generated ELF library contains unobfuscated DWARF debugging information](/2026/11/fix-unobfuscated-dwarf-debugging-information-warning-in-flutter-android-builds/) covers the same stripping pipeline for `libapp.so` in Flutter 3.44.
- [Fix: Could not create Dart VM instance in a Flutter release build](/2026/09/fix-could-not-create-dart-vm-instance-in-a-flutter-release-build/) explains another way the "failed to strip debug symbols" error shows up.
- [Migrating a Flutter Android project to AGP 9](/2026/09/migrate-a-flutter-android-project-to-agp-9-with-built-in-kotlin/) covers the AGP version used for these builds.
- [Google Play's 16 KB page size requirement for Flutter apps](/2026/08/fix-google-play-rejects-flutter-or-maui-app-for-16-kb-page-size/) is the other native-library check to run before a Play upload.

## Sources

- [Stack Overflow 79707141: My Flutter app bundle size suddenly increase to 139MB from 19.4MB](https://stackoverflow.com/questions/79707141)
- [flutter/flutter#161546: don't strip by default on android, add AAB strip check](https://github.com/flutter/flutter/pull/161546)
- [flutter/flutter#160260: Force automatic NDK download when building for Android](https://github.com/flutter/flutter/pull/160260)
- [Android Developers: Include native debug symbols](https://developer.android.com/build/include-native-symbols)
- [Android Developers: Android App Bundle format](https://developer.android.com/guide/app-bundle/app-bundle-format)
- [Play Console Help: Deobfuscate or symbolicate crash stack traces](https://support.google.com/googleplay/android-developer/answer/9848633)
- [Play Console Help: Optimize your app's size and stay within Google Play app size limits](https://support.google.com/googleplay/android-developer/answer/9859372)
- [Flutter docs: Obfuscate Dart code](https://docs.flutter.dev/deployment/obfuscate)
