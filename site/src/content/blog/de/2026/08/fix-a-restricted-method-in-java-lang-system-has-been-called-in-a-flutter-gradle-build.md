---
title: "Lösung: A restricted method in java.lang.System has been called in einem Flutter-Gradle-Build"
description: "Prüfen Sie bei der Warnung zum nativen Zugriff ab JDK 24 im Flutter-Build die aufrufende Klasse, den JAR-Pfad, die JVM und den Klassenpfad des Gradle-Buildskripts."
pubDate: 2026-08-22
updatedDate: 2026-12-28
template: error-page
tags:
  - "errors"
  - "flutter"
  - "android"
  - "gradle"
  - "jdk"
lang: "de"
translationOf: "2026/08/fix-a-restricted-method-in-java-lang-system-has-been-called-in-a-flutter-gradle-build"
translatedBy: "claude"
translationDate: 2026-08-22
---

Die Warnung aus [JEP 472](https://openjdk.org/jeps/472) bedeutet, dass ein Modul ohne Freigabe für nativen Zugriff `System.load` oder `System.loadLibrary` aufgerufen hat. Im Modus `warn` lässt die JVM den Aufruf zu. Ist der Build fehlgeschlagen, suchen Sie gesondert nach der Fehlermeldung. Prüfen Sie **die aufrufende Klasse und den JAR-Pfad in Zeile 2** und ermitteln Sie dann, welche JVM die Warnung ausgegeben hat.

Die ursprünglichen Messungen erfolgten unter Windows 11 mit Flutter 3.44.2 stable (Revision `c9a6c48423`), Gradle 9.1.0, JDK 26.0.2 (`26.0.2+10-55`) und Microsoft OpenJDK 21.0.11.

## Der Fehler im Kontext

```text
WARNING: A restricted method in java.lang.System has been called
WARNING: java.lang.System::load has been called by net.rubygrapefruit.platform.internal.NativeLibraryLoader in an unnamed module (file:/C:/Users/mariu/.gradle/wrapper/dists/gradle-9.1.0-all/7wzd0jkjit61aq2p43wpjgij9/gradle-9.1.0/lib/native-platform-0.22-milestone-28.jar)
WARNING: Use --enable-native-access=ALL-UNNAMED to avoid a warning for callers in this module
WARNING: Restricted methods will be blocked in a future release unless native access is enabled
```

Hier hat `net.rubygrapefruit.platform.internal.NativeLibraryLoader` aus der JAR-Datei `native-platform` der Gradle-Distribution 9.1.0 `System::load` aufgerufen. Bei einem Aufruf mit dem Bibliotheksnamen erscheint `System::loadLibrary`. Steht dort `com.sun.jna.Native`, stammt der Aufruf aus JNA. Mehrere Werkzeuge können diese Bibliothek laden.

## Was bedeutet "a restricted method in java.lang.System has been called"?

JEP 472, ausgeliefert in JDK 24, machte `System::load`, `System::loadLibrary`, `Runtime::load` und `Runtime::loadLibrary` zu eingeschränkten Methoden und das Binden einer nativen JNI-Methode zu einer eingeschränkten Operation. Eingeschränkt bedeutet, dass die JVM eine ausdrückliche Zustimmung verlangt, bevor Code die Laufzeitumgebung verlässt, denn eine fehlerhafte native Bibliothek kann den Heap auf eine Weise beschädigen, die die JVM nicht melden kann.

Die JVM prüft, ob das aufrufende Modul nativen Zugriff hat. Fehlt die Freigabe, gibt sie im Modus `warn` eine Warnung aus.

Die Warnung erscheint in dieser JVM **einmal pro aufrufendem Modul**. Die Schleife versucht dreimal, dieselbe Bibliothek zu laden.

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

Der Test gab einen Warnblock aus, gefolgt von `DONE-MULTI`. Wiederholte Warnblöcke im Build-Log können auch bei gleichem JAR-Pfad von verschiedenen Modulen oder JVMs stammen.

Unter JDK 26.0.2 entsprach die Ausgabe mit `--illegal-native-access=warn` der Ausgabe mit den Standardeinstellungen.

Und die letzte Zeile ist eine Prognose, kein Deprecation-Hinweis auf Ihren Code. "Blocked in a future release" bezieht sich auf ein zukünftiges JDK, nicht auf ein zukünftiges Gradle oder Flutter.

## Welche JDK-Versionen geben das aus, und warum JDK 21 nicht?

JDK 24 ist die Untergrenze. Diese Warnung existiert unter JDK 21 oder 17 nicht. Dieselbe Sonde auf Microsoft OpenJDK 21.0.11 gibt `DONE-MULTI` aus und sonst nichts.

Präzision lohnt sich hier, weil die Einschränkung in zwei Wellen kam. JDK 22 und 23 warnen vor eingeschränkten Methoden in der Foreign Function and Memory API, die Meldung nennt dort also `java.lang.foreign.Linker` oder Ähnliches. Die JNI-Hälfte, also die hier behandelte Variante `java.lang.System::load`, kam in JDK 24. Nennt Ihre Warnung `java.lang.System`, laufen Sie auf JDK 24 oder neuer.

Für Flutter ist das relevant, weil Flutter nicht das neueste JDK auf Ihrem Rechner wählt. Es löst eines auf, in dieser Reihenfolge, gemäß `packages/flutter_tools/lib/src/android/java.dart`:

1. Der von `flutter config --jdk-dir` gespeicherte Pfad.
2. Die mit Android Studio gebündelte JBR.
3. `JAVA_HOME`.
4. Das erste `java` im `PATH`.

Prüfen Sie mit `flutter doctor --verbose`, welches Java-Programm und welche Version Flutter ausgewählt hat. Ein Gradle-Daemon oder ein Worker kann ein anderes JDK verwenden.

## Übergibt Gradle --enable-native-access bereits an seinen Daemon?

Bei Gradle 8.14 und 9.1.0 hängt das vom Ziel-JDK und den nativen Diensten ab. Der Bytecode von `org.gradle.internal.jvm.JpmsConfiguration` in `gradle-base-services-8.14.jar` und `gradle-base-services-9.1.0.jar` zeigte dieselbe Logik. `forDaemonProcesses(int, boolean)` und `forWorkerProcesses(int, boolean)` vergleichen die Ziel-Java-Version mit `24`, und wenn sie 24 oder höher ist und der Boolean wahr ist, liefern sie eine Liste mit `--enable-native-access=ALL-UNNAMED`. Die Aufrufer, `DefaultDaemonStarter` und `DefaultWorkerProcessBuilder`, übergeben `NativeServices.NativeServicesMode.isPotentiallyEnabled()` als diesen Boolean.

Suchen Sie während des Builds die Prozess-ID aus dem Log in der Ausgabe von `jps -l`. Ersetzen Sie `<pid>` durch diese Zahl, um die JVM-Version und die Startargumente lokal zu prüfen.

```bash
# JDK 26.0.2 jcmd against a running Gradle 9.1.0 daemon
jps -l
jcmd <pid> VM.version
jcmd <pid> VM.command_line
```

Auf einem Gradle-9.1.0-Daemon unter JDK 26.0.2 erscheint dort zwischen den `--add-opens`-Einträgen ein einzelnes `--enable-native-access=ALL-UNNAMED`. Zwei Folgerungen sind wichtig:

- Ein eigenes `org.gradle.jvmargs` überschreibt es nicht. Mit `org.gradle.jvmargs=-Xmx4G -XX:MaxMetaspaceSize=2G` in `gradle.properties` trägt die Kommandozeile des Daemons weiterhin `-Xmx4G`, `-XX:MaxMetaspaceSize=2G` **und** `--enable-native-access=ALL-UNNAMED`. Für Flutter ist das besonders relevant, weil das App-Template standardmäßig eine nicht leere `org.gradle.jvmargs`-Zeile mitbringt.
- `org.gradle.native=false` entfernt es dagegen, weil `isPotentiallyEnabled()` dann falsch liefert. Das ist keine Lösung, sondern Gradle, das seine native Integration komplett abschaltet, und damit fällt auch die Dateisystemüberwachung weg.

Diese Beobachtungen gelten für den untersuchten Daemon. Ein Client der Tooling API wie etwa eine IDE läuft in einer eigenen JVM und kann ebenfalls JNI nutzen. Darauf weisen die Versionshinweise zu Gradle 8.14 hin.

## Welche JVM im Build gibt die Warnung aus?

**Ordnen Sie die Warnung einem Prozess zu.** Prüfen Sie im ausführlichen Build-Log die Start- und Taskmeldungen rund um die Warnung. Unterscheiden Sie anhand der PID oder des jeweiligen Prozessprotokolls zwischen Gradle-Client, Daemon und separat gestarteten Workern. Bei vermischten Ausgaben reicht Zeile 2 allein nicht aus, um die JVM zu bestimmen.

**Prüfen Sie den vollständigen JAR-Pfad.** Gradle 9.1.0 liefert `gradle-9.1.0/lib/plugins/jna-5.17.0.jar` selbst mit. Ein Pfad unter `~/.gradle/caches/modules-2/` zeigt, wo Gradle ein Artefakt zwischengespeichert hat. Weder der JNA-Dateiname noch der Cache-Pfad belegt, dass ein Plugin die Datei geladen hat.

**Prüfen Sie den Klassenpfad des Buildskripts.** Bei einer Android-App kann die Konfiguration `runtimeClasspath` fehlen. `debugRuntimeClasspath` zeigt die Laufzeitabhängigkeiten der Debug-Variante der App. Daraus geht nicht hervor, welches Build-Plugin JNA verwendet. Der Abschnitt [Viewing Dependencies](https://docs.gradle.org/current/userguide/viewing_debugging_dependencies.html#sec:listing-dependencies) im Gradle-Handbuch erklärt, wie `buildEnvironment` die in der Konfiguration `classpath` des `buildscript`-Blocks im ausgewählten Projekt deklarierten Abhängigkeiten anzeigt.

Führen Sie den Wrapper in `android/` aus. Unter macOS oder Linux verwenden Sie folgenden Befehl.

```bash
./gradlew :app:buildEnvironment
```

In Windows PowerShell verwenden Sie die Batchdatei im selben Verzeichnis.

```powershell
.\gradlew.bat :app:buildEnvironment
```

**Erscheint `net.java.dev.jna:jna` im Bericht**, verfolgen Sie den Pfad im Baum bis zu der Abhängigkeit, die JNA einbindet. Vergleichen Sie die ausgewählte Version mit dem JAR-Pfad in der Warnung. Auch bei einer Übereinstimmung bleibt offen, welche JVM diese Kopie geladen hat.

**Fehlt JNA im Bericht**, vergleichen Sie den Pfad mit dem der Gradle-Distribution. Der Bericht erfasst nur `:app`. Verweist das Log auf ein anderes Projekt oder einen separat eingebundenen Build, prüfen Sie dort die Abhängigkeiten des jeweiligen Buildskripts. Prüfen Sie bei einem Worker in einer eigenen JVM dessen Startbefehl und Klassenpfad. Scheitert die Konfiguration bereits vor der Berichterstellung, untersuchen Sie zuerst diesen Fehler.

## Wie werde ich die Warnung los?

**Prüfen Sie zuerst die Kompatibilität.** Für die Ausführung von Gradle erfordert Java 24 mindestens Gradle 8.14, Java 25 mindestens 9.1.0 und Java 26 mindestens 9.4.0. Das Flutter-3.44.2-Projekt verwendete Gradle 9.1.0, AGP 9.0.1 und Kotlin 2.3.20. Prüfen Sie vor einer Änderung an `android/gradle/wrapper/gradle-wrapper.properties`, ob die übrigen Werkzeuge die gewünschte Version unterstützen. Für Gradle 9.4.0 sieht die Wrapper-URL so aus.

```properties
# Flutter 3.44.2 default is gradle-9.1.0-all; 9.4.0+ is required for JDK 26
distributionUrl=https\://services.gradle.org/distributions/gradle-9.4.0-all.zip
```

Der ursprüngliche Build mit Gradle 9.1.0 unter JDK 26.0.2 scheiterte an einem anderen Fehler.

```text
BUG! exception in phase 'semantic analysis' in source unit '_BuildScript_' Unsupported class file major version 70
```

Flutter erkennt diesen Fall. `gradle_errors.dart` matcht `Unsupported class file major version\s+\d+` und gibt einen Kasten aus, der besagt, dass Ihre Gradle-Version mit der von Flutter verwendeten Java-Version unvereinbar ist, mit Verweis auf `flutter doctor --verbose`.

**Prüfen Sie das Werkzeug, das diese JVM startet.** Suchen Sie nach einem kompatiblen Update oder Hinweisen des Herstellers. Hat Flutter ein unerwartetes JDK ausgewählt, prüfen Sie die oben beschriebene Reihenfolge. Die Argumente des Daemons wirken sich nicht auf die JVM eines separaten Clients aus.

Lassen Sie den nativen Zugriff eingeschränkt. `--enable-native-access=ALL-UNNAMED` gewährt dem gesamten Code im Klassenpfad dieser JVM nativen Zugriff. Kopieren Sie die Option nicht in `org.gradle.jvmargs`, `kotlin.daemon.jvmargs` oder `GRADLE_OPTS`, um die Warnung zu unterdrücken.

## Ist --illegal-native-access=allow in gradle.properties unbedenklich?

Nein. Die Option kann auch den Start der JVM bei anderen Teammitgliedern verhindern.

`--illegal-native-access` kam zusammen mit JEP 472 in JDK 24. Unter JDK 21 existiert die Option nicht, und eine unbekannte `-`-Option ist beim JVM-Start fatal:

```text
Unrecognized option: --illegal-native-access=deny
Error: Could not create the Java Virtual Machine.
Error: A fatal exception has occurred. Program will exit.
```

Nehmen Sie `--illegal-native-access` nicht in gemeinsame Einstellungen auf. Der Modus `allow` lockert die Beschränkungen und ist laut JEP 472 nur vorübergehend vorgesehen.

## Was passiert, wenn aus der Warnung ein Fehler wird?

Im Test unter JDK 26.0.2 mit `--illegal-native-access=deny` trat beim Laden der nativen Gradle-Bibliothek diese Ausnahme auf.

```text
Exception in thread "main" net.rubygrapefruit.platform.NativeException: Failed to load native library 'native-platform.dll' for Windows 11 amd64.
	at net.rubygrapefruit.platform.internal.NativeLibraryLoader.load(NativeLibraryLoader.java:67)
	at net.rubygrapefruit.platform.Native.init(Native.java:60)
Caused by: java.lang.IllegalCallerException: Illegal native access from an unnamed module (file:/C:/.../gradle-9.1.0/lib/native-platform-0.22-milestone-28.jar)
	at java.base/java.lang.Module.ensureNativeAccess(Module.java:311)
	at java.base/java.lang.System$1.ensureNativeAccess(System.java:2110)
```

Die Bibliothek meldete einen Fehler beim Laden der DLL. Suchen Sie in der Kette der `Caused by`-Einträge nach `IllegalCallerException`, um zu sehen, warum das JDK den Aufruf verweigert hat.

## Verwandte Beiträge

- [Toolchain installation does not provide the required capabilities: \[JAVA_COMPILER\]](/de/2026/08/fix-toolchain-installation-does-not-provide-the-required-capabilities-in-flutter/) behandelt die andere Hälfte der JDK-Geschichte in Flutter, bei der Gradle eine JRE statt eines JDK auflöst.
- [Gradle task assembleDebug failed with exit code 1](/de/2026/07/fix-gradle-task-assembledebug-failed-with-exit-code-1-in-flutter/) zeigt, wie sich der eigentliche Fehler aus einem Flutter-Android-Build-Log herausziehen lässt.
- [flutter doctor meldet, dass die Komponente cmdline-tools fehlt](/de/2026/08/fix-flutter-doctor-cmdline-tools-component-is-missing/) ist das Gegenstück, wenn `flutter doctor --verbose` selbst unzufrieden ist.
- [Flutter-UI überlappt die Android-Navigationsleiste nach Umstellung auf SDK 35](/de/2026/08/fix-flutter-ui-overlaps-the-android-navigation-bar-after-targeting-sdk-35/) ist ein weiterer Fall, in dem eine Änderung der Android-Plattform spät in einem Flutter-Projekt auftaucht.

## Quellen

- [JEP 472: Prepare to Restrict the Use of JNI](https://openjdk.org/jeps/472), das die eingeschränkten Methoden und die Zustimmung per `--enable-native-access` definiert.
- [JDK 24: Prepares Restricted Native Access](https://inside.java/2024/12/09/quality-heads-up/) auf Inside Java, der Quality-Outreach-Hinweis zur Änderung in JDK 24.
- [Gradle Java-Kompatibilitätsmatrix](https://docs.gradle.org/current/userguide/compatibility.html), für die von jedem Java-Release geforderte Gradle-Version.
- [Gradle 8.14 Release Notes](https://docs.gradle.org/8.14/release-notes.html), die Daemon-Unterstützung für Java 24 ergänzen und auf die JNI-Anforderung der Tooling API hinweisen.
- Quellen von Flutter 3.44.2: `packages/flutter_tools/lib/src/android/java.dart` für die Auflösungsreihenfolge des JDK und `packages/flutter_tools/lib/src/android/gradle_errors.dart` für den Handler zur Class-File-Version.
