---
title: "Исправление: A restricted method in java.lang.System has been called в сборке Gradle для Flutter"
description: "Как найти источник предупреждения JDK 24+ о нативном доступе при сборке Flutter. Проверьте вызывающий класс, путь к JAR, JVM и classpath скрипта Gradle."
pubDate: 2026-08-22
updatedDate: 2026-12-28
template: error-page
tags:
  - "errors"
  - "flutter"
  - "android"
  - "gradle"
  - "jdk"
lang: "ru"
translationOf: "2026/08/fix-a-restricted-method-in-java-lang-system-has-been-called-in-a-flutter-gradle-build"
translatedBy: "claude"
translationDate: 2026-08-22
---

Предупреждение из [JEP 472](https://openjdk.org/jeps/472) означает, что модуль вызвал `System.load` или `System.loadLibrary` без разрешения на нативный доступ. В режиме `warn` JVM допускает вызов. Если сборка завершилась неудачно, отдельно найдите ошибку, которая её остановила. Проверьте **вызывающий класс и путь к JAR во второй строке**, затем определите, какая JVM вывела предупреждение.

Исходные измерения проводились на Windows 11 с Flutter 3.44.2 stable (ревизия `c9a6c48423`), Gradle 9.1.0, JDK 26.0.2 (`26.0.2+10-55`) и Microsoft OpenJDK 21.0.11.

## Ошибка в контексте

```text
WARNING: A restricted method in java.lang.System has been called
WARNING: java.lang.System::load has been called by net.rubygrapefruit.platform.internal.NativeLibraryLoader in an unnamed module (file:/C:/Users/mariu/.gradle/wrapper/dists/gradle-9.1.0-all/7wzd0jkjit61aq2p43wpjgij9/gradle-9.1.0/lib/native-platform-0.22-milestone-28.jar)
WARNING: Use --enable-native-access=ALL-UNNAMED to avoid a warning for callers in this module
WARNING: Restricted methods will be blocked in a future release unless native access is enabled
```

Здесь `net.rubygrapefruit.platform.internal.NativeLibraryLoader` из JAR-файла `native-platform` в дистрибутиве Gradle 9.1.0 вызвал `System::load`. При загрузке библиотеки по имени в сообщении будет `System::loadLibrary`. Если указан `com.sun.jna.Native`, вызов сделала библиотека JNA. Её могут загружать разные инструменты.

## Что означает "a restricted method in java.lang.System has been called"?

JEP 472, вышедший в JDK 24, сделал `System::load`, `System::loadLibrary`, `Runtime::load` и `Runtime::loadLibrary` ограниченными методами, а привязка нативного метода JNI стала ограниченной операцией. Ограниченный означает, что JVM требует явного согласия, прежде чем код выйдет за пределы среды выполнения, поскольку дефектная нативная библиотека способна повредить кучу так, что JVM не сможет об этом сообщить.

JVM проверяет, есть ли у вызывающего модуля разрешение на нативный доступ. Если его нет, в режиме `warn` JVM выводит предупреждение.

В каждой JVM предупреждение появляется **один раз для каждого вызывающего модуля**. В этом цикле код трижды пытается загрузить одну и ту же библиотеку.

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

Тест вывел один блок предупреждения, а затем `DONE-MULTI`. Даже при одинаковом пути к JAR повторяющиеся блоки в журнале сборки могут относиться к разным модулям или JVM.

На JDK 26.0.2 вывод с `--illegal-native-access=warn` совпал с выводом при настройках по умолчанию.

А последняя строка представляет собой прогноз, а не уведомление об устаревании вашего кода. "Blocked in a future release" относится к будущему JDK, а не к будущему Gradle или Flutter.

## Какие версии JDK это выводят и почему JDK 21 не выводит?

Нижней границей служит JDK 24. На JDK 21 и 17 такого предупреждения не существует. Тот же пробник на Microsoft OpenJDK 21.0.11 выводит `DONE-MULTI` и больше ничего.

Здесь стоит быть точным, потому что ограничение приходило двумя волнами. JDK 22 и 23 предупреждают об ограниченных методах в Foreign Function and Memory API, поэтому в сообщении фигурирует `java.lang.foreign.Linker` или подобное. Часть, относящаяся к JNI, то есть рассматриваемый здесь вариант `java.lang.System::load`, появилась в JDK 24. Если в вашем предупреждении указан `java.lang.System`, вы работаете на JDK 24 или новее.

Для Flutter это важно, потому что Flutter не выбирает самый новый JDK на машине. Он разрешает один, в таком порядке, согласно `packages/flutter_tools/lib/src/android/java.dart`:

1. Путь, сохранённый командой `flutter config --jdk-dir`.
2. JBR, поставляемый с Android Studio.
3. `JAVA_HOME`.
4. Первый `java` в `PATH`.

Команда `flutter doctor --verbose` показывает путь к исполняемому файлу Java и версию, которую выбрал Flutter. Демон Gradle или воркер может использовать другой JDK.

## Передаёт ли Gradle флаг --enable-native-access своему демону?

В Gradle 8.14 и 9.1.0 это зависит от целевой версии JDK и нативных служб. Сравнение байт-кода `org.gradle.internal.jvm.JpmsConfiguration` в `gradle-base-services-8.14.jar` и `gradle-base-services-9.1.0.jar` показало одинаковую логику. `forDaemonProcesses(int, boolean)` и `forWorkerProcesses(int, boolean)` сравнивают целевую версию Java с `24`, и когда она равна 24 или выше, а логическое значение истинно, возвращают список, содержащий `--enable-native-access=ALL-UNNAMED`. Вызывающие стороны, `DefaultDaemonStarter` и `DefaultWorkerProcessBuilder`, передают в качестве этого значения `NativeServices.NativeServicesMode.isPotentiallyEnabled()`.

Во время сборки найдите в выводе `jps -l` идентификатор процесса из журнала. Подставьте это число вместо `<pid>`, чтобы локально проверить версию JVM и параметры запуска.

```bash
# JDK 26.0.2 jcmd against a running Gradle 9.1.0 daemon
jps -l
jcmd <pid> VM.version
jcmd <pid> VM.command_line
```

На демоне Gradle 9.1.0 под JDK 26.0.2 среди записей `--add-opens` выводится одиночный `--enable-native-access=ALL-UNNAMED`. Из этого следуют два вывода:

- Собственное значение `org.gradle.jvmargs` его не затирает. При `org.gradle.jvmargs=-Xmx4G -XX:MaxMetaspaceSize=2G` в `gradle.properties` командная строка демона по-прежнему содержит `-Xmx4G`, `-XX:MaxMetaspaceSize=2G` **и** `--enable-native-access=ALL-UNNAMED`. Для Flutter это особенно существенно, поскольку шаблон приложения по умолчанию содержит непустую строку `org.gradle.jvmargs`.
- А вот `org.gradle.native=false` флаг убирает, потому что `isPotentiallyEnabled()` возвращает ложь. Это не исправление, а полное отключение нативной интеграции Gradle, вместе с которым теряется и отслеживание файловой системы.

Эти наблюдения относятся к проверенному демону. Клиент Tooling API, например IDE, работает в собственной JVM и тоже может использовать JNI. Об этом говорится в примечаниях к выпуску Gradle 8.14.

## Какая JVM в сборке выводит предупреждение?

**Определите, какой процесс вывел предупреждение.** В подробном журнале сборки посмотрите соседние сообщения о запуске процессов и выполнении задач. По PID или журналу конкретного процесса отличите клиент Gradle от демона и воркеров, запущенных в отдельных процессах. Если вывод нескольких процессов перемешан, по одной лишь второй строке определить JVM нельзя.

**Проверьте полный путь к JAR.** Файл `gradle-9.1.0/lib/plugins/jna-5.17.0.jar` входит в сам дистрибутив Gradle 9.1.0. Путь внутри `~/.gradle/caches/modules-2/` показывает, где Gradle сохранил артефакт. Ни имя файла JNA, ни путь в кеше не доказывают, что библиотеку загрузил плагин.

**Проверьте classpath скрипта сборки.** У Android-приложения может не быть конфигурации `runtimeClasspath`. Конфигурация `debugRuntimeClasspath` показывает зависимости для запуска отладочной версии приложения. По ней нельзя определить, какой плагин сборки использует JNA. В руководстве Gradle [Viewing Dependencies](https://docs.gradle.org/current/userguide/viewing_debugging_dependencies.html#sec:listing-dependencies) описано, как задача `buildEnvironment` выводит зависимости, объявленные в конфигурации `classpath` блока `buildscript` выбранного проекта.

Запустите Gradle Wrapper из каталога `android/`. В macOS или Linux используйте следующую команду.

```bash
./gradlew :app:buildEnvironment
```

В Windows PowerShell запустите пакетный файл из того же каталога.

```powershell
.\gradlew.bat :app:buildEnvironment
```

**Если в отчёте есть `net.java.dev.jna:jna`**, проследите по дереву, какая зависимость подключает JNA. Сопоставьте выбранную версию с путём к JAR в предупреждении. Даже при совпадении отчёт не покажет, какая JVM загрузила эту копию.

**Если JNA в отчёте нет**, сравните путь с путём к дистрибутиву Gradle. Отчёт охватывает только `:app`. Если журнал указывает на другой проект или отдельно подключённую сборку, проверьте зависимости их собственных скриптов сборки. Для воркера в отдельной JVM проверьте команду запуска и classpath. Если на этапе конфигурации произошла ошибка и отчёт не сформировался, начните с этой ошибки.

## Как убрать предупреждение?

**Сначала проверьте совместимость.** Для запуска Gradle на Java 24 нужна версия Gradle 8.14 или новее, на Java 25 — 9.1.0 или новее, на Java 26 — 9.4.0 или новее. В проекте на Flutter 3.44.2 использовались Gradle 9.1.0, AGP 9.0.1 и Kotlin 2.3.20. Прежде чем менять `android/gradle/wrapper/gradle-wrapper.properties`, проверьте, поддерживают ли остальные инструменты выбранную версию. Вот URL дистрибутива для Gradle Wrapper версии 9.4.0.

```properties
# Flutter 3.44.2 default is gradle-9.1.0-all; 9.4.0+ is required for JDK 26
distributionUrl=https\://services.gradle.org/distributions/gradle-9.4.0-all.zip
```

Исходная сборка с Gradle 9.1.0 на JDK 26.0.2 завершилась с другой ошибкой.

```text
BUG! exception in phase 'semantic analysis' in source unit '_BuildScript_' Unsupported class file major version 70
```

Flutter распознаёт этот случай. `gradle_errors.dart` сопоставляет `Unsupported class file major version\s+\d+` и печатает рамку с сообщением о том, что ваша версия Gradle несовместима с версией Java, которую использует Flutter, со ссылкой на `flutter doctor --verbose`.

**Проверьте инструмент, который запускает эту JVM.** Поищите совместимое обновление или рекомендации разработчиков. Если Flutter выбрал неожиданный JDK, проверьте порядок выбора выше. Аргументы демона не настраивают отдельную JVM клиента.

Сохраните ограничения на нативный доступ. Параметр `--enable-native-access=ALL-UNNAMED` разрешает нативный доступ всему коду в classpath этой JVM. Не добавляйте его в `org.gradle.jvmargs`, `kotlin.daemon.jvmargs` или `GRADLE_OPTS` ради подавления предупреждения.

## Безопасно ли помещать --illegal-native-access=allow в gradle.properties?

Нет. Из-за этого параметра у коллеги может не запуститься JVM.

`--illegal-native-access` появился вместе с JEP 472 в JDK 24. На JDK 21 такой опции нет, а неизвестная опция с `-` фатальна при запуске JVM:

```text
Unrecognized option: --illegal-native-access=deny
Error: Could not create the Java Virtual Machine.
Error: A fatal exception has occurred. Program will exit.
```

Не добавляйте `--illegal-native-access` в общие настройки. Режим `allow` ослабляет ограничения и описан в JEP 472 как временная мера.

## Что произойдёт, когда предупреждение станет ошибкой?

В тесте на JDK 26.0.2 с `--illegal-native-access=deny` при загрузке нативной библиотеки Gradle возникло такое исключение.

```text
Exception in thread "main" net.rubygrapefruit.platform.NativeException: Failed to load native library 'native-platform.dll' for Windows 11 amd64.
	at net.rubygrapefruit.platform.internal.NativeLibraryLoader.load(NativeLibraryLoader.java:67)
	at net.rubygrapefruit.platform.Native.init(Native.java:60)
Caused by: java.lang.IllegalCallerException: Illegal native access from an unnamed module (file:/C:/.../gradle-9.1.0/lib/native-platform-0.22-milestone-28.jar)
	at java.base/java.lang.Module.ensureNativeAccess(Module.java:311)
	at java.base/java.lang.System$1.ensureNativeAccess(System.java:2110)
```

Библиотека сообщила об ошибке загрузки DLL. Найдите `IllegalCallerException` в цепочке `Caused by`, чтобы понять, почему JDK отклонил вызов.

## Связанные материалы

- [Toolchain installation does not provide the required capabilities: \[JAVA_COMPILER\]](/ru/2026/08/fix-toolchain-installation-does-not-provide-the-required-capabilities-in-flutter/) раскрывает вторую половину истории с JDK во Flutter, когда Gradle разрешает JRE вместо JDK.
- [Gradle task assembleDebug failed with exit code 1](/ru/2026/07/fix-gradle-task-assembledebug-failed-with-exit-code-1-in-flutter/) показывает, как вытащить настоящую ошибку из журнала сборки Android во Flutter.
- [flutter doctor сообщает об отсутствии компонента cmdline-tools](/ru/2026/08/fix-flutter-doctor-cmdline-tools-component-is-missing/) дополняет тему, когда недоволен сам `flutter doctor --verbose`.
- [Интерфейс Flutter перекрывает панель навигации Android после перехода на SDK 35](/ru/2026/08/fix-flutter-ui-overlaps-the-android-navigation-bar-after-targeting-sdk-35/) описывает ещё один случай, когда изменение платформы Android проявляется поздно в проекте Flutter.

## Источники

- [JEP 472: Prepare to Restrict the Use of JNI](https://openjdk.org/jeps/472), где определены ограниченные методы и согласие через `--enable-native-access`.
- [JDK 24: Prepares Restricted Native Access](https://inside.java/2024/12/09/quality-heads-up/) на Inside Java, заметка Quality Outreach об изменении в JDK 24.
- [Матрица совместимости Gradle и Java](https://docs.gradle.org/current/userguide/compatibility.html), с версией Gradle, необходимой для каждого выпуска Java.
- [Примечания к выпуску Gradle 8.14](https://docs.gradle.org/8.14/release-notes.html), где добавлена поддержка Java 24 для демона и отмечено требование JNI со стороны Tooling API.
- Исходники Flutter 3.44.2: `packages/flutter_tools/lib/src/android/java.dart` для порядка разрешения JDK и `packages/flutter_tools/lib/src/android/gradle_errors.dart` для обработчика версии class file.
