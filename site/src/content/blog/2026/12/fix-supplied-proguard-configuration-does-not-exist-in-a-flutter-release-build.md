---
title: "Fix: Supplied proguard configuration does not exist: .../default_proguard_files/global/proguard-android-optimize.txt in a Flutter release build"
description: "AGP 9 fails when :app is configured before its build dir is redirected. Split the root build.gradle subprojects block so the buildDir line runs first."
pubDate: 2026-12-02
template: error-page
tags:
  - "errors"
  - "flutter"
  - "android"
  - "gradle"
  - "r8"
---

If `flutter build apk --release` or `flutter build appbundle` fails in `:app:minifyReleaseWithR8` with `Supplied proguard configuration does not exist` and the path points into `android/app/build/intermediates/default_proguard_files/...`, your `:app` project was configured before the root `android/build.gradle` redirected its build directory to `<project>/build/app`. AGP 9 baked the old path into your release rules, then wrote the file to the new one. The fix is to split a combined `subprojects { project.buildDir = ...; project.evaluationDependsOn(':app') }` block into two blocks, with the build directory block first. Do not set `android.proguard.failOnMissingFiles=false`: that only trades this error for an R8 "Missing classes" failure, or a release build without the default keep rules. Everything below was reproduced on Flutter 3.44.8 (Dart 3.12.2), AGP 9.5.2 and 9.0.1, Gradle 9.9.1, KGP 2.3.20, OpenJDK 17.0.20.1, macOS 27.0.1.

## The error in context

This is the failure from the Stack Overflow report this post answers (Gradle 9.9.1, AGP 9.5.2), with the local project path shortened:

```text
FAILURE: Build failed with an exception.

* What went wrong:
Execution failed for task ':app:minifyReleaseWithR8' (registered by plugin 'com.android.internal.application').
> Supplied proguard configuration does not exist: /.../my_app/android/app/build/intermediates/default_proguard_files/global/proguard-android-optimize.txt-9.5.2

BUILD FAILED in 9s
Running Gradle task 'assembleRelease'...                            9.8s
Gradle task assembleRelease failed with exit code 1
```

How to tell you are on the right page:

- The missing file is `proguard-android-optimize.txt-<AGP version>`, and the path contains `android/app/build/`. A normal Flutter project never writes there. Flutter redirects every Android build directory to `build/` at the project root (the one that also holds `build/app/outputs/flutter-apk`).
- The file does exist, at `build/app/intermediates/default_proguard_files/global/proguard-android-optimize.txt-<AGP version>`. Run `find . -name 'proguard-android-optimize.txt-*'` from the project root and you will see it.
- Debug builds work. Only release (and profile, if you enabled minification there) runs R8.

If the missing path is `android/app/proguard-rules.pro` instead, you have a different, simpler problem; see the variants section below.

## Why this happens

Three facts line up.

1. **AGP returns the default rules path eagerly.** In AGP 9.5.2, `ProguardFiles.getDefaultProguardFile(String, DirectoryProperty)` calls `buildDirectory.get().getAsFile()` and joins `intermediates/default_proguard_files/global/<name>-<version>` onto it, returning a plain `java.io.File`. You can see it with `javap -c` on `com/android/build/gradle/ProguardFiles.class` from the AGP jar. The task that extracts the file uses the lazy `getDefaultProguardFileDirectory(...)` provider, which is resolved at execution time. So the rules list stores whatever the build directory was at the moment `getDefaultProguardFile` was called, while the file lands wherever the build directory is at execution time.
2. **Flutter calls it while `:app` is being configured.** The Flutter Gradle plugin enables R8 for release and adds `getDefaultProguardFile("proguard-android-optimize.txt")` to the release build type in its `apply()` method. That is the same code in 3.44.8, 3.50.1 and current `master`. If your own `android/app/build.gradle` calls `getDefaultProguardFile(...)` in its `release {}` block, it has the same timing.
3. **An old root `build.gradle` can configure `:app` too early.** Some projects still have the pre-2021 template shape, or a hand-merged version of it:

```groovy
// android/build.gradle, combined block (removed from the Flutter template in flutter/flutter#91030)
rootProject.buildDir = "../build"

subprojects {
    project.buildDir = "${rootProject.buildDir}/${project.name}"
    project.evaluationDependsOn(":app")
}
```

`subprojects {}` runs its closure for each subproject in path order. If any plugin project sorts before `app` (`:android_id`, `:android_intent_plus`, `:advertising_id`, anything starting with `a` up to `ap`), the closure runs for that plugin first. Its `evaluationDependsOn(":app")` forces `:app` to configure immediately, before the loop has reached `:app` and moved its `buildDir`. The Flutter plugin calls `getDefaultProguardFile` and gets `android/app/build/...`. Then the loop reaches `:app`, redirects it to `build/app`, and the extract task writes the file there.

This is the same evaluation-order trap behind [the missing `libapp.so` / "Could not create Dart VM instance" crash on Flutter 3.44.0 to 3.44.4](/2026/09/fix-could-not-create-dart-vm-instance-in-a-flutter-release-build/). Flutter fixed that one in its own plugin. The ProGuard path is AGP's API, and no Flutter release changes it.

**Why it starts failing after an upgrade.** Up to AGP 8, a missing ProGuard file was skipped silently. AGP 9.0 added the `android.proguard.failOnMissingFiles` property and set it to `true`, so the bad path is now a hard error. The Stack Overflow asker saw it after moving Gradle from 9.7.1 to 9.9.1 while already on AGP 9.5.2. I could not make the Gradle version matter: the same project fails identically on AGP 9.0.1 with Gradle 9.9.1, and AGP 9.5.2 refuses to run on anything older than Gradle 9.6.0. What decides it is whether `:app` gets configured before its build directory moves. Adding a plugin whose name sorts before `app`, or regenerating the plugin list during an upgrade, is enough to flip it.

## Minimal repro

Starting from `flutter create --platforms=android proguard_repro` on Flutter 3.44.8:

1. In `android/settings.gradle.kts`, set `id("com.android.application") version "9.5.2" apply false` and add `include(":aaa_lib")`. In `android/gradle/wrapper/gradle-wrapper.properties`, point `distributionUrl` at `gradle-9.9.1-bin.zip`.
2. Create `android/aaa_lib/build.gradle` with a single comment line. It stands in for any plugin that sorts before `app`.
3. Replace `android/build.gradle.kts` with the Groovy file above (`android/build.gradle`, combined block plus the usual `allprojects { repositories { google(); mavenCentral() } }` and a `clean` task).
4. Add a probe at the end of `android/app/build.gradle.kts`:

```kotlin
// android/app/build.gradle.kts, Flutter 3.44.8, AGP 9.5.2: temporary probe
println("[probe] :app buildDirectory while configuring = " + layout.buildDirectory.get().asFile)
```

5. Run `flutter build apk --release --target-platform android-arm64 -v`.

The results, each from a clean `build/`:

| Root `build.gradle` | Extra subproject | AGP | Probe prints | Result |
|---|---|---|---|---|
| Combined block | `:aaa_lib` | 9.5.2 | `android/app/build` | `Supplied proguard configuration does not exist` |
| Combined block | `:aaa_lib` | 9.0.1 | `android/app/build` | Same error, file suffix `-9.0.1` |
| Combined block | `:zzz_lib` | 9.5.2 | `build/app` | Builds (14.9 MB APK) |
| Combined block | none | 9.5.2 | `build/app` | Builds |
| Two blocks (template) | `:aaa_lib` | 9.5.2 | `build/app` | Builds |
| Kotlin DSL template, unchanged | none | 9.5.2 | `build/app` | Builds |

The `:zzz_lib` row is the giveaway: same broken file, but because `:app` sorts first, its build directory is moved before anything forces it to configure. The probe is the fastest way to diagnose your own project. If it prints `android/app/build`, you have this bug.

## Fix 1: split the subprojects block (recommended)

Make every build directory move before anything can force `:app` to configure. In Groovy:

```groovy
// android/build.gradle, Groovy equivalent of the Flutter 3.44+ template root file
allprojects {
    repositories {
        google()
        mavenCentral()
    }
}

rootProject.buildDir = "../build"
subprojects {
    project.buildDir = "${rootProject.buildDir}/${project.name}"
}
subprojects {
    project.evaluationDependsOn(":app")
}

tasks.register("clean", Delete) {
    delete rootProject.buildDir
}
```

Or the Kotlin DSL file that `flutter create` generates today (Flutter 3.44.8):

```kotlin
// android/build.gradle.kts, Flutter 3.44.8 app template
allprojects {
    repositories {
        google()
        mavenCentral()
    }
}

val newBuildDir: Directory =
    rootProject.layout.buildDirectory
        .dir("../../build")
        .get()
rootProject.layout.buildDirectory.value(newBuildDir)

subprojects {
    val newSubprojectBuildDir: Directory = newBuildDir.dir(project.name)
    project.layout.buildDirectory.value(newSubprojectBuildDir)
}
subprojects {
    project.evaluationDependsOn(":app")
}

tasks.register<Delete>("clean") {
    delete(rootProject.layout.buildDirectory)
}
```

The order inside one block does not help. Swapping the two lines in the combined block still configures `:app` from the first plugin's iteration, before the loop reaches `:app`. What fixes it is that the first `subprojects {}` finishes for every project before the second one starts.

Then:

```bash
flutter clean
flutter build apk --release
```

The broken builds also leave an `android/app/build/` folder behind. Delete it by hand once; after the fix nothing writes there, so if it reappears, something is still configuring `:app` early. If you are rewriting the root script anyway, [converting the Flutter Android Gradle files from Groovy to Kotlin DSL](/2026/10/migrate-a-flutter-android-project-from-groovy-to-kotlin-dsl/) covers the whole file set.

Also look for anything else that configures `:app` early: an `evaluationDependsOn(":app")` or `project(":app").afterEvaluate {}` in a plugin's own `build.gradle`, or a third root `subprojects { afterEvaluate { ... } }` block left over from an old workaround. Each one has the same effect.

## Fix 2: if you cannot change the root script, do not reach for failOnMissingFiles

The AGP 9 release notes describe `android.proguard.failOnMissingFiles` as the switch that turns missing ProGuard files into errors. Setting it to `false` in `android/gradle.properties` does make this particular message go away. On the repro it then failed one step later:

```text
ERROR: Missing classes detected while running R8. Please add the missing classes or apply additional keep rules that are generated in .../build/app/outputs/mapping/release/missing_rules.txt.
ERROR: R8: Missing class androidx.window.extensions.WindowExtensions (referenced from: int androidx.window.core.ExtensionsUtil.getSafeVendorApiLevel() and 1 other context)
Missing class androidx.window.sidecar.SidecarInterface (referenced from: ...)
```

That is the "setting this to false doesn't fix the problem" the asker hit. The default file is not optional boilerplate: AGP 9.5.2's `proguard-android-optimize.txt` carries `-dontwarn androidx.**` and the standard keep rules for enums, `Parcelable` creators, native methods and annotated members. Drop it and R8 now sees `androidx.window`'s optional extension classes as missing. On AGP 8.13.2 with Gradle 9.5.0 the same broken root script fails the same way, because AGP 8 skipped the missing file silently. If your app has no such references, the build may even succeed and ship without those keep rules, which is worse.

The accepted Stack Overflow answer pairs `failOnMissingFiles=false` with a hard-coded path to the redirected location:

```kotlin
// android/app/build.gradle.kts, workaround from the accepted answer; not recommended
buildTypes {
    release {
        signingConfig = signingConfigs.getByName("debug")
        proguardFiles(
            file("${rootProject.layout.buildDirectory.get().asFile}/app/intermediates/default_proguard_files/global/proguard-android-optimize.txt-${com.android.Version.ANDROID_GRADLE_PLUGIN_VERSION}"),
        )
    }
}
```

It does build: on the repro, the APK came out at the same 14.9 MB with the combined block still in place. But it leaves the broken path in the rules list (Flutter still adds it), disables the check that would warn you about the next missing rules file, and couples your app script to an AGP-internal intermediate layout. If your own `getDefaultProguardFile` path is wrong, any other plugin or script that resolves `:app`'s build directory during configuration is wrong too. Fix the evaluation order instead.

## Variants that look similar

- **`Supplied proguard configuration does not exist: .../android/app/proguard-rules.pro`**: you, or an older Flutter Gradle plugin, list `proguard-rules.pro` but the file is not there. Before Flutter's AGP 9 check ([flutter/flutter#178191](https://github.com/flutter/flutter/pull/178191)) the plugin always added it; now it adds it only if it exists. Either create the file (it can be empty) or remove it from your own `proguardFiles(...)` call.
- **The path points into a plugin's own build directory, for example `build/android_id/...`**: the plugin's `build.gradle` calls `getDefaultProguardFile` or lists a `consumer-rules.pro` it does not ship. Upgrade the plugin first; several plugins needed AGP 9 fixes ([fluttercommunity/android_id#119](https://github.com/fluttercommunity/android_id/issues/119) reported this exact message next to its `kotlin-android` failure). The AGP 9 Kotlin side of that migration is covered in [moving a Flutter Android project to AGP 9 with built-in Kotlin](/2026/09/migrate-a-flutter-android-project-to-agp-9-with-built-in-kotlin/).
- **`Missing classes detected while running R8` with no ProGuard message**: either the default file was dropped as described above, or a dependency really needs keep or `-dontwarn` rules. Check the probe first. If the build directory is correct, it is a real rules problem, like the [R8-renamed coroutine classes behind the shared_preferences `NoSuchMethodError`](/2026/11/fix-shared-preferences-nosuchmethoderror-in-flutter-android-release-builds/).
- **Only "Gradle task assembleRelease failed with exit code 1"**: scroll up. The R8 message is printed above the exit code, as with [the `assembleDebug` exit code 1 failures](/2026/07/fix-gradle-task-assembledebug-failed-with-exit-code-1-in-flutter/).

## Sources

- Stack Overflow: [After upgrade to Gradle 9.9.1, getting "Supplied proguard configuration does not exist" error for Flutter app](https://stackoverflow.com/questions/80019203), with the accepted answer's workaround.
- Android Developers: [AGP 9.0.0 release notes, `android.proguard.failOnMissingFiles`](https://developer.android.com/build/releases/agp-9-0-0-release-notes#property-android.proguard.failOnMissingFiles).
- Flutter: [`FlutterPlugin.kt`](https://github.com/flutter/flutter/blob/master/packages/flutter_tools/gradle/src/main/kotlin/FlutterPlugin.kt), where the release build type gets `getDefaultProguardFile("proguard-android-optimize.txt")`.
- Flutter: [flutter/flutter#178191, "[AGP 9] Added Proguard File Check"](https://github.com/flutter/flutter/pull/178191) and [flutter/flutter#91030](https://github.com/flutter/flutter/pull/91030), which split the template's `subprojects` block.
- fluttercommunity: [android_id#119, AGP 9.0+ build failures](https://github.com/fluttercommunity/android_id/issues/119).
- Flutter docs: [Migrating Flutter Android app to Android Gradle Plugin 9.0.0](https://docs.flutter.dev/release/breaking-changes/migrate-to-agp-9).
