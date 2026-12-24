---
title: "What is the .cxx folder in a Flutter Android project, and can you delete it?"
description: "The .cxx folder holds CMake and Ninja files the Android Gradle Plugin generates. Gitignore it, delete it freely (about 1.3 s to rebuild in our test), and know why flutter clean sometimes leaves it behind."
pubDate: 2026-12-24
tags:
  - "flutter"
  - "android"
  - "gradle"
  - "ndk"
---

`.cxx` is generated build output. The Android Gradle Plugin (AGP) writes CMake and Ninja files there whenever a module has a native build configured, and Flutter 3.29 and later can configure one for you even if your app contains no C or C++ code. Add `.cxx/` to `android/.gitignore`, never commit it, and delete it whenever you like: the next build recreates it. The one catch is that `flutter clean` removes `build/.cxx` but not `android/app/.cxx`, nor the copy inside an FFI plugin.

The builds below ran on Flutter 3.44.8 (Dart 3.12.2) with AGP 9.0.1, CMake 3.22.1 and NDK 28.2.13676358 on an Apple silicon Mac. Statements about other Flutter versions come from reading the source at each release tag, and are marked as such.

## Why a pure Dart app gets a CMake folder

The [Stack Overflow question](https://stackoverflow.com/questions/79559246) behind this post is from someone on Flutter 3.29.2 who found `android/app/.cxx` after a normal build. A common explanation is that some plugin must contain native code. That can be true, but it is not required. An empty `flutter create` app with no plugins produces the folder too.

The cause is the Flutter Gradle plugin. AGP needs the NDK to strip debug symbols from native libraries such as `libflutter.so`, but it only downloads the NDK by itself when it thinks there is native code to compile. So [flutter/flutter#160260](https://github.com/flutter/flutter/pull/160260) points AGP at a `CMakeLists.txt` that contains nothing but a comment:

```cmake
# Flutter 3.44.8: packages/flutter_tools/gradle/src/main/scripts/CMakeLists.txt
# Empty file to trick the Android Gradle Plugin to download the NDK. This is because AGP requires
# the NDK in order to strip debug symbols from native libraries, does not download it in that case
# (instead, AGP only downloads it when AGP thinks it needs the NDK to build a native library).
```

AGP takes the bait, installs the NDK, and also runs the CMake configure step for that empty project. The output of that step is `.cxx`. A Flutter team member [confirmed it as an expected side effect](https://github.com/flutter/flutter/issues/163220) of the debug symbols work. It is the same mechanism behind the [NDK download that fails with "not in GZIP format"](/2026/08/fix-an-error-occurred-while-preparing-sdk-package-ndk-not-in-gzip-format/).

## Where the folder is depends on your Flutter version

This is the part most answers miss. The location has changed since the question was asked:

| Flutter version | Location for an app with no native code | `.cxx/` in the new-app `.gitignore` |
| --- | --- | --- |
| 3.27.4 and earlier | not created by Flutter | no |
| 3.29.x | `android/app/.cxx` | yes |
| 3.32.0 to 3.44.8 | `build/.cxx` | yes |
| 3.47.0 and later | normally not created; `build/.cxx` as a fallback | yes |

I built only the 3.44.8 case. The other rows come from the Gradle plugin source and app template at the 3.27.4, 3.29.0, 3.29.2, 3.29.3, 3.32.0, 3.35.0, 3.38.0, 3.41.0, 3.44.0 and 3.47.0 tags, plus current stable.

Two pull requests explain the changes:

- [#166277](https://github.com/flutter/flutter/pull/166277) moved the staging directory out of the source tree, next to the rest of Flutter's build output.
- [#186337](https://github.com/flutter/flutter/pull/186337) lets the `flutter` tool tell Gradle which NDKs are installed. If the version you need is already there, or `sdkmanager` can install it, the empty CMake project is skipped. Its description lists "no unexpected `.cxx` output in the fast path" as a result.

If you run Gradle directly, for example `./gradlew assembleDebug` or a sync from Android Studio, those tool properties are not passed. The 3.47 source then takes the old fallback path, so seeing `build/.cxx` occasionally on a new Flutter version is not a sign of a broken setup.

## What is inside .cxx

After one `flutter build apk --debug` on the empty app, the folder was 948 KB:

```text
build/.cxx/
  debug/
    5l444y4v/                  <- hash of the CMake configuration
      hash_key.txt
      arm64-v8a/
        CMakeCache.txt
        build.ninja
        metadata_generation_command.txt
        android_gradle_build.json
        CMakeFiles/...
      armeabi-v7a/
      x86_64/
```

- **The build type** is the first level. Running a release build afterwards added `release/2p2o1i37` next to the debug folder.
- **The hash** identifies the configuration. `hash_key.txt` lists the inputs, which include the AGP, NDK and CMake versions, the minimum SDK and the CMake arguments. Changing one of them gives a new hash, and therefore a new folder beside the old one.
- **The ABI** is the last level. All three were configured here even though I passed `--target-platform android-arm64`.

The only `.o` files in this tree were the tiny probes CMake compiles to identify the compiler. There were no `.so` files. AGP sends compiled libraries to `build/app/intermediates/cxx/`, so `.cxx` contains nothing that ships to users.

The files also embed absolute paths. These lines are from `hash_key.txt`, with the project path shortened:

```text
-H/opt/homebrew/share/flutter/packages/flutter_tools/gradle/src/main/scripts
-DANDROID_ABI=$ABI
-B/path/to/app/build/.cxx/debug/$HASH/$ABI
```

Those paths make the folder useless on a colleague's machine, which is reason enough not to commit it.

## Gitignore it, and untrack it if it is already committed

Projects created with Flutter 3.29 or later already have the rule. Flutter does not add it to an existing project when you upgrade, so older apps need it by hand:

```text
# android/.gitignore
.cxx/
```

A pattern without a leading slash matches at any depth below that file, so this covers `android/app/.cxx`. You can check it:

```bash
git check-ignore -v android/app/.cxx/x
```

With the template rule in place, that printed `android/.gitignore:8:.cxx/`. After I removed the line, `git status` reported 103 untracked files from a single debug build.

`build/.cxx` needs no extra rule, because Flutter's root `.gitignore` already excludes `/build/`.

An ignore rule has no effect on files Git already tracks. If the folder was committed, remove it from the index and keep the local copy:

```bash
git rm -r --cached android/app/.cxx
```

Then commit that together with the `.gitignore` change.

## Deleting it is safe, and cheap

I deleted `build/.cxx` between builds of the empty app and compared that with rebuilding when nothing had changed. These are wall-clock times for `flutter build apk --debug`, three runs each, with a warm Gradle daemon:

| Before the build | Run 1 | Run 2 | Run 3 | Median |
| --- | --- | --- | --- | --- |
| nothing changed | 1.96 s | 1.78 s | 2.23 s | 1.96 s |
| `build/.cxx` deleted | 3.54 s | 3.20 s | 3.20 s | 3.20 s |

One build after a full `flutter clean` took 11.24 s. So if you only want to reset the CMake state, delete that folder alone instead of cleaning everything. An app with a large C++ codebase will take longer to reconfigure than this empty project.

There is little reason to delete it routinely. It is worth doing when:

- CMake errors mention an NDK, CMake or SDK path that no longer exists.
- Old hash folders have piled up after several NDK or AGP upgrades.
- You upgraded from Flutter 3.29 and have an orphaned `android/app/.cxx` that newer versions no longer use.

It will not fix a genuinely wrong toolchain. For that, see [No suitable NDK found for target architecture](/2026/10/fix-no-suitable-ndk-found-for-target-architecture-in-flutter/).

## Why flutter clean leaves some .cxx folders behind

`flutter clean` deletes `build/`. Whether `.cxx` goes with it depends on where it was written:

| `.cxx` location | Removed by `flutter clean` |
| --- | --- |
| `build/.cxx` | yes |
| `android/app/.cxx` | **no** |
| `<ffi_plugin>/android/.cxx` | **no** |

That second row matches AGP's own design. The [`buildStagingDirectory` reference](https://developer.android.com/reference/tools/gradle-api/8.3/null/com/android/build/api/dsl/Cmake) says the default is `<project_dir>/<module>/.cxx/`, and that it holds files that should persist across clean builds. To remove it, delete it explicitly from the project root:

```bash
rm -rf android/app/.cxx build/.cxx
```

### FFI plugins write into their own source folder

I created a plugin with `flutter create --template=plugin_ffi`, added it to an app as a path dependency, and built. The app got its usual `build/.cxx`, and the plugin got a 1.0 MB `native_add/android/.cxx`. Neither `flutter clean` nor `./gradlew clean` in the app touched the plugin's copy. After I deleted it by hand, the next build recreated it and `libnative_add.so` was still in the APK.

For a plugin from pub.dev, "its own source folder" means your pub cache. On the test machine, `~/.pub-cache/hosted/pub.dev/jni-1.0.3/android/.cxx` had reached 90 MB. To see yours on macOS or Linux:

```bash
du -sh ~/.pub-cache/hosted/pub.dev/*/android/.cxx
```

Only the `.cxx` folders are disposable here. Leave the rest of the package directory alone.

### Apps with their own CMakeLists.txt

If you compile C++ in the app module, the folder has a real job, since it holds the Ninja state for incremental native builds. It is still generated and still safe to delete.

Its location can be surprising. On 3.44.8, I set `externalNativeBuild.cmake.path` in `android/app/build.gradle.kts` and expected AGP's default of `android/app/.cxx`. The files went to `build/.cxx` instead. The Flutter plugin is applied before your `android {}` block runs, so it sets both the empty CMake path and the staging directory, and your block then overrides only the path.

From the 3.47 source, a build through the `flutter` tool no longer sets the staging directory in that situation, so expect AGP's default `android/app/.cxx`. Keep the ignore rule even if you do not see the folder today.

If you want one location regardless of Flutter version, set it yourself:

```kotlin
// android/app/build.gradle.kts, Flutter 3.44.8, AGP 9.0.1
android {
    externalNativeBuild {
        cmake {
            path = file("src/main/cpp/CMakeLists.txt")
            buildStagingDirectory = file(".cxx")
        }
    }
}
```

That moved the output to `android/app/.cxx`, where it survived `flutter clean`.

## Can you stop Flutter from creating it?

Upgrading to Flutter 3.47 or later is the clean way, for the reasons above. On older versions I would leave it alone: it is under 1 MB for an empty app, is ignored by Git, and exists so that symbol stripping works. Removing the NDK setup to avoid the folder trades a cosmetic issue for a larger or failing release build. The effects of that symbol handling are covered in [why a Flutter app bundle can exceed 100 MB](/2026/12/why-is-my-flutter-app-bundle-over-100-mb-with-debugsymbollevel-full/).

## Related

- [Fix: An error occurred while preparing SDK package NDK: not in GZIP format](/2026/08/fix-an-error-occurred-while-preparing-sdk-package-ndk-not-in-gzip-format/)
- [Fix: No suitable NDK found for target architecture in Flutter](/2026/10/fix-no-suitable-ndk-found-for-target-architecture-in-flutter/)
- [Fix: Could not read workspace metadata from metadata.bin](/2026/12/fix-could-not-read-workspace-metadata-from-metadata-bin-in-a-flutter-android-build/), for a Gradle cache that does need deleting
- [Migrate a Flutter Android project to AGP 9 with built-in Kotlin](/2026/09/migrate-a-flutter-android-project-to-agp-9-with-built-in-kotlin/)

## Sources

- [flutter/flutter#163220: .cxx folder created when building for Android](https://github.com/flutter/flutter/issues/163220)
- [flutter/flutter#161069: add `.cxx` to the app template `.gitignore`](https://github.com/flutter/flutter/pull/161069)
- [flutter/flutter#166277: move `.cxx` out of `android/app`](https://github.com/flutter/flutter/pull/166277)
- [flutter/flutter#186337: provision the NDK in the main Gradle invocation](https://github.com/flutter/flutter/pull/186337)
- [`FlutterPluginUtils.kt` at 3.44.8](https://github.com/flutter/flutter/blob/3.44.8/packages/flutter_tools/gradle/src/main/kotlin/FlutterPluginUtils.kt)
- [AGP `Cmake` DSL reference](https://developer.android.com/reference/tools/gradle-api/8.3/null/com/android/build/api/dsl/Cmake)
