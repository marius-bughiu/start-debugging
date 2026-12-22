---
title: "Fix: Could not get unknown property 'flutter' for extension 'android' in a Flutter plugin"
description: "The plugin reads flutter.compileSdkVersion, which plugins can only do since Flutter 3.27. Upgrade Flutter, or pin the last plugin version with a literal compileSdk."
pubDate: 2026-12-22
template: error-page
tags:
  - "errors"
  - "flutter"
  - "android"
  - "gradle"
---

A plugin's `android/build.gradle` reads `flutter.compileSdkVersion`, and your Flutter SDK is older than 3.27.0, the first stable release that gives plugins a `flutter` object. Upgrade Flutter to 3.27 or later. If you cannot, pin the plugin to its last version with a literal `compileSdk`; for the most common case, that is `geolocator_android: 4.6.1` under `dependency_overrides`. If you are already on 3.27 or later, the failing project is probably a native module rather than a plugin, and it needs a literal number.

Everything I ran used Flutter 3.44.8, AGP 9.0.1, Gradle 9.1.0 and OpenJDK 17 on macOS. I did not run Flutter 3.24 itself. To get its behaviour, I removed the one line that newer versions added, as described below.

## The error in context

This is `flutter build apk --debug` with `geolocator_android` 4.6.2, with the home folder shortened to `~`:

```text
FAILURE: Build completed with 2 failures.

1: Task failed with an exception.
-----------
* Where:
Build file '~/.pub-cache/hosted/pub.dev/geolocator_android-4.6.2/android/build.gradle' line: 29

* What went wrong:
A problem occurred evaluating project ':geolocator_android'.
> Could not get unknown property 'flutter' for extension 'android' of type com.android.build.gradle.LibraryExtension.
```

Older setups add a second failure for the same project, and it is often the one people search for:

```text
> Failed to notify project evaluation listener.
   > Cannot invoke method substring() on null object
   > com.android.builder.errors.EvalIssueException: compileSdkVersion is not specified. Please add it to build.gradle
```

Ignore that one. The script stopped on line 29, so `compileSdk` was never set. Adding a `compileSdkVersion` to your app will not help, because the project missing it is the plugin.

The `Where:` line has the two facts you need: the plugin's name and its exact version.

## Why the plugin cannot see the flutter object

`flutter` is not part of Gradle or the Android plugin. It is an object that Flutter's own Gradle plugin creates, holding defaults such as `compileSdkVersion` and `minSdkVersion`. Until late 2024, Flutter created it on your `:app` project only. That is why `flutter.compileSdkVersion` could work in `android/app/build.gradle` and fail in a plugin.

[flutter/flutter#151861](https://github.com/flutter/flutter/pull/151861) changed that by creating the object on every plugin project too. The [3.24.5 source](https://github.com/flutter/flutter/blob/3.24.5/packages/flutter_tools/gradle/src/main/groovy/flutter.groovy) has one `extensions.create("flutter", ...)` call, for the app. The [3.27.0 source](https://github.com/flutter/flutter/blob/3.27.0/packages/flutter_tools/gradle/src/main/groovy/flutter.groovy) has a second one, for plugins.

Plugin authors then started using it. This is the change between two patch releases of `geolocator_android`:

```groovy
// geolocator_android 4.6.1
compileSdk 34

// geolocator_android 4.6.2
compileSdk flutter.compileSdkVersion
```

### Why it broke when you changed nothing

Pub should have kept 4.6.2 away from old SDKs, but its pubspec declares `sdk: ^3.5.0` and `flutter: '>=2.17.0'`. Flutter 3.24.5 ships Dart 3.5.4, so it qualifies. Any `flutter pub upgrade`, or a `flutter pub get` without a committed `pubspec.lock`, can pick up the incompatible version. `geolocator` itself does not need to change, since `geolocator_android` is a transitive dependency.

The Flutter team made the same mistake. `flutter_plugin_android_lifecycle` 2.0.25 allowed Flutter 3.24 and used the new property. It was [reported as a regression](https://github.com/flutter/flutter/issues/164362), reverted in 2.0.26, and brought back in 2.0.27 with a minimum of Flutter 3.27.

## Minimal repro

You can get the exact message on a current Flutter version with a native Android module, because Flutter only creates the object on the app and on plugins:

```bash
# Flutter 3.44.8, AGP 9.0.1
flutter create --platforms=android -e app && cd app/android
mkdir -p nativelib/src/main
echo '<manifest/>' > nativelib/src/main/AndroidManifest.xml
echo 'include(":nativelib")' >> settings.gradle.kts
cat > nativelib/build.gradle <<'EOF'
plugins { id 'com.android.library' }
android {
    namespace 'com.example.nativelib'
    compileSdk flutter.compileSdkVersion
    defaultConfig { minSdk flutter.minSdkVersion }
}
EOF
cd .. && flutter build apk --debug
```

For the plugin case, I copied `packages/flutter_tools/gradle` out of the SDK, deleted this line from `PluginHandler.kt`, and pointed `includeBuild(...)` in the app's `settings.gradle.kts` at the copy:

```kotlin
// Flutter 3.44.8, plugins/PluginHandler.kt
pluginProject.extensions.create("flutter", FlutterExtension::class.java)
```

With the line, an app using `geolocator_android` 4.6.2 builds. Without it, the same app fails with the error above. "Without the line" in the results below means this setup.

## Fix 1: upgrade Flutter to 3.27 or later

This is the lasting fix, because more plugins adopt the property with every release. Check what the project really uses first, since an IDE or FVM can point at a different SDK from your terminal:

```bash
flutter --version
flutter upgrade
flutter clean && flutter pub get
flutter build apk --debug
```

3.27.0 is the minimum for this error, not a version to aim for. `geolocator_android` 5.0.0's changelog asks for 3.29 or later, and 5.3.0 requires 3.44. If `flutter upgrade` refuses to run, see [the local changes error](/2026/10/fix-flutter-upgrade-your-flutter-checkout-has-local-changes/). To move one project at a time, [test against several Flutter versions in CI](/2026/05/how-to-target-multiple-flutter-versions-from-one-ci-pipeline/) first.

## Fix 2: pin the last compatible plugin version

If you have to stay on 3.24 or older, override the package named in the error, not the one you import:

```yaml
# pubspec.yaml, for Flutter older than 3.27
dependencies:
  geolocator: ^13.0.2

dependency_overrides:
  geolocator_android: 4.6.1
```

With `geolocator` 13.0.2, this built without the line. Stay on `geolocator` 13: version 14 expects `geolocator_android` 5, and an override would force a mismatched pair together without any complaint from pub.

I checked 36 popular Android plugins for this trap by applying their pubspec constraints to Flutter 3.24.5 with Dart 3.5.4, then reading `android/build.gradle` in the newest version allowed. Eleven would fail:

| Package | Newest version pub allows on 3.24.5 | Last allowed version without `flutter.` |
| --- | --- | --- |
| `geolocator_android` | 5.2.1 | 4.6.1 |
| `share_plus` | 12.0.2 | 11.1.0 |
| `package_info_plus` | 9.0.1 | 8.3.1 |
| `connectivity_plus` | 7.3.2 | 6.1.5 |
| `battery_plus` | 7.1.2 | 6.2.3 |
| `wakelock_plus` | 1.4.0 | 1.3.3 |
| `file_picker` | 11.0.3 | 10.3.2 |
| `speech_to_text` | 7.4.0 | 7.1.0 |
| `flutter_blue_plus_android` | 9.0.5 | 5.0.2 |
| `app_links` | 6.4.1 | 6.4.0 |
| `record_android` | 1.5.2 | 1.3.3 |

This is a check of published files on 2026-12-22, not eleven builds. It looks at each package alone, so your other dependencies may lead pub to a different version. For a package you import directly, such as `share_plus`, put the version in `dependencies` instead of an override.

Then commit `pubspec.lock`, and run `flutter pub get --enforce-lockfile` in CI so it cannot drift again.

### Find every affected plugin at once

Gradle may stop at the first bad plugin, so fixing one can reveal another. This script lists all of them. Run it from the project root after `flutter pub get`:

```python
# find-flutter-ext.py, Python 3
import json, pathlib, re

data = json.load(open(".flutter-plugins-dependencies"))
for plugin in data["plugins"]["android"]:
    for name in ("build.gradle", "build.gradle.kts"):
        script = pathlib.Path(plugin["path"], "android", name)
        if script.exists() and re.search(
            r"^(?!\s*//).*\bflutter\.\w+Version", script.read_text(), re.M
        ):
            print(plugin["name"], script)
```

On my test app it printed only `geolocator_android`. On Flutter 3.27 or later, a match is normal and needs no action.

## Fix 3: supply the missing values yourself

If you can neither upgrade nor pin, define `flutter` as an extra property on the root project. Gradle subprojects inherit those, so every plugin finds it. Flutter 3.24 projects normally have a Groovy root script:

```groovy
// android/build.gradle, at the top level, above the subprojects blocks
ext.flutter = [
    compileSdkVersion: 36,
    minSdkVersion: 24,
    targetSdkVersion: 36,
    ndkVersion: "28.2.13676358"
]
```

```kotlin
// android/build.gradle.kts, same position
extra["flutter"] = mapOf(
    "compileSdkVersion" to 36,
    "minSdkVersion" to 24,
    "targetSdkVersion" to 36,
    "ndkVersion" to "28.2.13676358",
)
```

Those numbers are the Flutter 3.44 defaults. On an old project, use the `compileSdk` the plugin needs and your Android Gradle Plugin supports, and an NDK you have installed. Your app keeps its own `flutter` object, so its settings do not change.

I tested both without the line: the Groovy version built an APK, and with the Kotlin version the plugin compiled. The Groovy version also built on unmodified 3.44.8, so it will not break a later upgrade. Remove it then anyway, because a stale number here is confusing.

Many answers suggest `extensions.add("flutter", ...)` inside `subprojects`. That is a trap. On unmodified 3.44.8 it failed with:

```text
> Failed to apply plugin 'dev.flutter.flutter-gradle-plugin'.
   > Cannot add extension with name 'flutter', as there is an extension already registered with that name.
```

Flutter's tool then printed an unrelated hint about AGP 9 and `android.newDsl`. If you see that pair after upgrading, look for an old workaround in `android/build.gradle`.

This fix only supplies the values. A plugin version written for a newer Flutter may still fail later, in its Dart or Kotlin code.

## When you are already on Flutter 3.27 or later

Look at the project name in the message.

**It is your own Android module.** Flutter does not configure modules you add with `include(...)`. Use a literal, or read the app's value. Both built in my repro:

```groovy
// android/nativelib/build.gradle, Flutter 3.44.8
android {
    namespace 'com.example.nativelib'
    compileSdk project(":app").flutter.compileSdkVersion
    defaultConfig { minSdk 24 }
}
```

Reading from `:app` relies on the `evaluationDependsOn(":app")` block in Flutter's root script. If you removed that block, use the literal.

**It is a plugin.** Then the build is probably not using the SDK you think it is. Compare `flutter --version` with `flutter.sdk` in `android/local.properties`, which is the path Gradle uses.

## If you maintain the plugin

Either keep a literal, which is what `flutter create --template=plugin` still generates, or raise your minimum along with the change so pub can protect your users:

```yaml
# pubspec.yaml of a plugin that uses flutter.compileSdkVersion
environment:
  sdk: ^3.6.0
  flutter: ">=3.27.0"
```

## What does not help

- **Editing the file in `~/.pub-cache`.** It works on your machine until the cache is repaired or the version changes, and never on CI or for a teammate.
- **`flutter clean` alone.** The same plugin version meets the same SDK again.
- **Deleting `pubspec.lock`.** On an old SDK this makes it worse, since pub then picks the newest version it is allowed to.
- **Changing Gradle or AGP versions.** Neither one provides the `flutter` object.

## Similar errors with different causes

- `Unresolved reference: Registrar`: the opposite problem, an old plugin on a new Flutter. See [the Registrar fix](/2026/11/fix-unresolved-reference-registrar-in-a-flutter-android-build/).
- `Module was compiled with an incompatible version of Kotlin`: a [Kotlin version mismatch](/2026/10/fix-module-was-compiled-with-an-incompatible-version-of-kotlin-in-a-flutter-android-build/) between a dependency and your build.
- `Gradle task assembleDebug failed with exit code 1`: only a summary line. [Find the real error above it](/2026/07/fix-gradle-task-assembledebug-failed-with-exit-code-1-in-flutter/).

## Related

- [Fix: pubspec.lock modified after flutter upgrade](/2026/10/fix-pubspec-lock-modified-after-flutter-upgrade-or-switching-flutter-versions/)
- [Migrate a Flutter Android project from Groovy to Kotlin DSL](/2026/10/migrate-a-flutter-android-project-from-groovy-to-kotlin-dsl/)
- [Migrate a Flutter Android project to AGP 9](/2026/09/migrate-a-flutter-android-project-to-agp-9-with-built-in-kotlin/)

## Sources

- [flutter/flutter#151861](https://github.com/flutter/flutter/pull/151861), which gave plugins the `flutter` object
- [flutter/flutter#164362](https://github.com/flutter/flutter/issues/164362), the `flutter_plugin_android_lifecycle` regression
- [geolocator_android changelog](https://pub.dev/packages/geolocator_android/changelog)
- [plus_plugins#3742](https://github.com/fluttercommunity/plus_plugins/issues/3742) and [speech_to_text#628](https://github.com/csdcorp/speech_to_text/issues/628), where users worked out variants of Fix 3
- [Gradle: extra properties](https://docs.gradle.org/current/userguide/writing_build_scripts.html)
- Stack Overflow questions [79528379](https://stackoverflow.com/questions/79528379) and [79524523](https://stackoverflow.com/questions/79524523)
