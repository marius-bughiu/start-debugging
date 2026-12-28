---
title: "Fix: A restricted method in java.lang.System has been called in a Flutter Gradle build"
description: "Trace a JDK 24+ native access warning in a Flutter Android build. Check the caller, JAR path and JVM, then inspect Gradle’s buildscript classpath."
pubDate: 2026-08-22
updatedDate: 2026-12-28
template: error-page
tags:
  - "errors"
  - "flutter"
  - "android"
  - "gradle"
  - "jdk"
---

The [JEP 472](https://openjdk.org/jeps/472) warning means a module called `System.load` or `System.loadLibrary` without native access. In `warn` mode the JVM allows the call. If the build failed, look for the actual error separately. Start with the **caller class and JAR path on line 2**, then identify the JVM that printed the warning.

The original measurements were taken on Windows 11 with Flutter 3.44.2 stable (revision `c9a6c48423`), Gradle 9.1.0, JDK 26.0.2 (`26.0.2+10-55`), and Microsoft OpenJDK 21.0.11.

## The error in context

```text
WARNING: A restricted method in java.lang.System has been called
WARNING: java.lang.System::load has been called by net.rubygrapefruit.platform.internal.NativeLibraryLoader in an unnamed module (file:/C:/Users/mariu/.gradle/wrapper/dists/gradle-9.1.0-all/7wzd0jkjit61aq2p43wpjgij9/gradle-9.1.0/lib/native-platform-0.22-milestone-28.jar)
WARNING: Use --enable-native-access=ALL-UNNAMED to avoid a warning for callers in this module
WARNING: Restricted methods will be blocked in a future release unless native access is enabled
```

Here `net.rubygrapefruit.platform.internal.NativeLibraryLoader` called `System::load` from the `native-platform` JAR in the Gradle 9.1.0 distribution. A call by library name shows up as `System::loadLibrary`. If you see `com.sun.jna.Native`, the caller is JNA. Several tools can load the same library.

## What does "a restricted method in java.lang.System has been called" mean?

JEP 472, delivered in JDK 24, made `System::load`, `System::loadLibrary`, `Runtime::load` and `Runtime::loadLibrary` restricted methods, and made binding a JNI `native` method a restricted operation. Restricted means the JVM wants an explicit opt-in before code reaches outside the runtime, because a bad native library can corrupt the heap in ways the JVM cannot report.

The JVM checks whether the calling module has native access. If the module lacks permission, the JVM issues a warning in `warn` mode.

The warning appears **once per calling module** in that JVM. This loop attempts to load the same library three times.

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

The probe printed one warning block followed by `DONE-MULTI`. Repeated blocks in a build log can come from different modules or JVMs, even when the JAR path is the same.

On JDK 26.0.2 the output with `--illegal-native-access=warn` matched the default output.

And the last line is a forecast, not a deprecation notice about your code. "Blocked in a future release" refers to a future JDK, not a future Gradle or Flutter.

## Which JDK versions print this, and why does JDK 21 not?

JDK 24 is the floor. This warning does not exist on JDK 21 or 17. Running the same probe on Microsoft OpenJDK 21.0.11 prints `DONE-MULTI` and nothing else.

It is worth being precise here because the restriction arrived in two waves. JDK 22 and 23 warn about restricted methods in the Foreign Function and Memory API, so the message names `java.lang.foreign.Linker` or similar. The JNI half, which is the `java.lang.System::load` variant you are reading about, landed in JDK 24. If your warning names `java.lang.System`, you are on JDK 24 or later.

That matters for Flutter because Flutter does not pick the newest JDK on your machine. It resolves one, in this order, from `packages/flutter_tools/lib/src/android/java.dart`:

1. The path stored by `flutter config --jdk-dir`.
2. The JBR bundled with Android Studio.
3. `JAVA_HOME`.
4. The first `java` on `PATH`.

Use `flutter doctor --verbose` to check the Java binary and version Flutter selected. A Gradle daemon or worker can use a different JDK.

## Does the Gradle daemon already pass --enable-native-access?

In Gradle 8.14 and 9.1.0, it depends on the target JDK and native services. The bytecode for `org.gradle.internal.jvm.JpmsConfiguration` in `gradle-base-services-8.14.jar` and `gradle-base-services-9.1.0.jar` showed the same logic. `forDaemonProcesses(int, boolean)` and `forWorkerProcesses(int, boolean)` compare the target Java version against `24`, and when it is 24 or higher and the boolean is true they return a list containing `--enable-native-access=ALL-UNNAMED`. The callers, `DefaultDaemonStarter` and `DefaultWorkerProcessBuilder`, pass `NativeServices.NativeServicesMode.isPotentiallyEnabled()` for that boolean.

For a running build, match the process ID in the build log to `jps -l`. Replace `<pid>` with that number to check the JVM version and startup arguments locally.

```bash
# JDK 26.0.2 jcmd against a running Gradle 9.1.0 daemon
jps -l
jcmd <pid> VM.version
jcmd <pid> VM.command_line
```

On a Gradle 9.1.0 daemon running on JDK 26.0.2 that prints, among the `--add-opens` entries, a single `--enable-native-access=ALL-UNNAMED`. Two follow-ups are worth knowing:

- Setting your own `org.gradle.jvmargs` does not clobber it. With `org.gradle.jvmargs=-Xmx4G -XX:MaxMetaspaceSize=2G` in `gradle.properties`, the daemon command line still carries `-Xmx4G`, `-XX:MaxMetaspaceSize=2G` **and** `--enable-native-access=ALL-UNNAMED`. This matters for Flutter specifically, because the app template ships a non-empty `org.gradle.jvmargs` line by default.
- Setting `org.gradle.native=false` does remove it, because `isPotentiallyEnabled()` returns false. That is not a fix, it is Gradle turning off its native integration wholesale, and you lose file-system watching with it.

These observations apply to the daemon inspected. A client using the Tooling API, such as an IDE, runs in its own JVM and can also use JNI, as the Gradle 8.14 release notes explain.

## Which JVM in the build is printing the warning?

**Match the warning to a process.** Check the surrounding launch and task messages in the verbose build log. Use the PID or the process’s own log to distinguish the Gradle client, daemon and forked workers. If the output is interleaved, line 2 alone can’t identify the JVM.

**Check the full JAR path.** Gradle 9.1.0 ships `gradle-9.1.0/lib/plugins/jna-5.17.0.jar` in its own distribution. A path under `~/.gradle/caches/modules-2/` tells you where Gradle cached an artifact. Neither a JNA filename nor a cache path proves that a plugin loaded it.

**Check the buildscript classpath.** An Android app may have no `runtimeClasspath` configuration. `debugRuntimeClasspath` shows the app’s debug runtime dependencies. It can’t tell you which build plugin uses JNA. Gradle’s [Viewing Dependencies](https://docs.gradle.org/current/userguide/viewing_debugging_dependencies.html#sec:listing-dependencies) guide explains how `buildEnvironment` reports dependencies declared in the `classpath` configuration of the selected project’s `buildscript` block.

Run the wrapper from `android/`. On macOS or Linux, use the following command.

```bash
./gradlew :app:buildEnvironment
```

In Windows PowerShell, use the batch file in the same directory.

```powershell
.\gradlew.bat :app:buildEnvironment
```

**If `net.java.dev.jna:jna` appears**, trace its branch of the tree to the direct dependency. Compare the selected version with the JAR path in the warning. Even a match can’t prove which JVM loaded that copy.

**If JNA is absent**, check the path against Gradle’s own distribution. The report covers only `:app`. If the log points to another project or a separate included build, inspect its own buildscript dependencies. For a forked worker, check its launch command and classpath. If configuration fails before the report runs, start with that failure.

## How do I get rid of the warning?

**Check compatibility first.** Running Gradle on Java 24 requires Gradle 8.14 or later, Java 25 requires 9.1.0 or later, and Java 26 requires 9.4.0 or later. The Flutter 3.44.2 project used Gradle 9.1.0, AGP 9.0.1 and Kotlin 2.3.20. Before changing `android/gradle/wrapper/gradle-wrapper.properties`, check that the rest of the toolchain supports the proposed version. Here’s the wrapper URL for Gradle 9.4.0.

```properties
# Flutter 3.44.2 default is gradle-9.1.0-all; 9.4.0+ is required for JDK 26
distributionUrl=https\://services.gradle.org/distributions/gradle-9.4.0-all.zip
```

The original build with Gradle 9.1.0 on JDK 26.0.2 failed with a separate error.

```text
BUG! exception in phase 'semantic analysis' in source unit '_BuildScript_' Unsupported class file major version 70
```

Flutter recognises that one. `gradle_errors.dart` matches `Unsupported class file major version\s+\d+` and prints a box telling you your Gradle version is incompatible with the Java version Flutter is using, with a pointer to `flutter doctor --verbose`.

**Check the tool that starts that JVM.** Look for a compatible update or documented guidance from its maintainer. If Flutter selected an unexpected JDK, review the JDK selection order above. Changing daemon arguments won’t configure a separate client JVM.

Keep native access restricted. `--enable-native-access=ALL-UNNAMED` grants native access to all code on that JVM’s classpath. Don’t copy it into `org.gradle.jvmargs`, `kotlin.daemon.jvmargs` or `GRADLE_OPTS` to silence a warning.

## Is --illegal-native-access=allow safe to put in gradle.properties?

No. It can also prevent a teammate’s JVM from starting.

`--illegal-native-access` was introduced alongside JEP 472 in JDK 24. On JDK 21 it does not exist, and an unknown `-` option is fatal at JVM startup:

```text
Unrecognized option: --illegal-native-access=deny
Error: Could not create the Java Virtual Machine.
Error: A fatal exception has occurred. Program will exit.
```

Keep `--illegal-native-access` out of shared settings. The `allow` mode weakens enforcement and JEP 472 describes it as temporary.

## What happens when the warning becomes an error?

In the JDK 26.0.2 test with `--illegal-native-access=deny`, loading Gradle’s native library produced this exception.

```text
Exception in thread "main" net.rubygrapefruit.platform.NativeException: Failed to load native library 'native-platform.dll' for Windows 11 amd64.
	at net.rubygrapefruit.platform.internal.NativeLibraryLoader.load(NativeLibraryLoader.java:67)
	at net.rubygrapefruit.platform.Native.init(Native.java:60)
Caused by: java.lang.IllegalCallerException: Illegal native access from an unnamed module (file:/C:/.../gradle-9.1.0/lib/native-platform-0.22-milestone-28.jar)
	at java.base/java.lang.Module.ensureNativeAccess(Module.java:311)
	at java.base/java.lang.System$1.ensureNativeAccess(System.java:2110)
```

The library reported a failed DLL load. Check the `Caused by` chain for `IllegalCallerException` to see why the JDK refused the call.

## Related

- [Toolchain installation does not provide the required capabilities: \[JAVA_COMPILER\]](/2026/08/fix-toolchain-installation-does-not-provide-the-required-capabilities-in-flutter/) covers the other half of Flutter's JDK story, where Gradle resolves a JRE instead of a JDK.
- [Gradle task assembleDebug failed with exit code 1](/2026/07/fix-gradle-task-assembledebug-failed-with-exit-code-1-in-flutter/) walks through pulling the real error out of a Flutter Android build log.
- [flutter doctor reports cmdline-tools component is missing](/2026/08/fix-flutter-doctor-cmdline-tools-component-is-missing/) is the companion for when `flutter doctor --verbose` itself is unhappy.
- [Flutter UI overlaps the Android system navigation bar after targeting SDK 35](/2026/08/fix-flutter-ui-overlaps-the-android-navigation-bar-after-targeting-sdk-35/) is another case where an Android platform change surfaces late in a Flutter project.

## Sources

- [JEP 472: Prepare to Restrict the Use of JNI](https://openjdk.org/jeps/472), which defines the restricted methods and the `--enable-native-access` opt-in.
- [JDK 24: Prepares Restricted Native Access](https://inside.java/2024/12/09/quality-heads-up/) on Inside Java, the quality outreach note for the JDK 24 change.
- [Gradle Java compatibility matrix](https://docs.gradle.org/current/userguide/compatibility.html), for the Gradle version required by each Java release.
- [Gradle 8.14 release notes](https://docs.gradle.org/8.14/release-notes.html), which add Java 24 daemon support and flag the Tooling API's own JNI requirement.
- Flutter 3.44.2 sources: `packages/flutter_tools/lib/src/android/java.dart` for the JDK resolution order and `packages/flutter_tools/lib/src/android/gradle_errors.dart` for the class-file-version handler.
