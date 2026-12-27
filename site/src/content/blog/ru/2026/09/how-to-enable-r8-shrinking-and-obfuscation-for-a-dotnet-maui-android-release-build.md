---
title: "Как включить сжатие и обфускацию R8 для релизной сборки .NET MAUI под Android"
description: "Как включить R8 для Release-сборок .NET MAUI под Android, сравнить AndroidR8ObfuscationMode в .NET 10 и 11 и проверить правила и метаданные."
pubDate: 2026-09-13
template: how-to
tags:
  - "dotnet-maui"
  - "android"
  - "r8"
  - "dotnet-11"
  - "dotnet-10"
  - "google-play"
lang: "ru"
translationOf: "2026/09/how-to-enable-r8-shrinking-and-obfuscation-for-a-dotnet-maui-android-release-build"
translatedBy: "claude"
translationDate: 2026-09-13
---

**Для Release-сборок под Android** задайте `AndroidLinkTool` значение `r8` в файле `.csproj` приложения MAUI. В .NET 10 с пакетом Android [36.1.118](https://github.com/dotnet/android/releases/tag/36.1.118) для оптимизации и выборочной обфускации также задайте `AndroidR8ObfuscationMode` значение `private-members`. В .NET 11 с [37.2.31](https://github.com/dotnet/android/releases/tag/37.2.31) этот режим уже выбран по умолчанию. В обоих случаях оставьте тримминг управляемого кода включённым.

Выбор режима сам по себе не включает R8. Даже при значении `private-members` проект может использовать D8. Проверьте оба свойства для целевой платформы Android, а затем результаты той же сборки.

## Что R8 затрагивает в MAUI-приложении, а что нет

Android-пакет MAUI содержит код двух видов, и сжимают их разные инструменты:

- **Управляемый код** (ваш C#, MAUI, BCL) обрезается ILLink, когда `PublishTrimmed` равно `true`. R8 его никогда не видит. Обфускация C# является отдельной задачей, которую R8 решить не может.
- **Байткод Java и Kotlin** из библиотек и сгенерированных Java-обёрток попадает в `classes*.dex`. В стандартной сборке MAUI компилятор D8 создаёт DEX без сжатия кода. R8 может удалять неиспользуемый код, оптимизировать оставшийся и переименовывать члены классов в пределах, заданных правилами.

## Минимальное изменение проекта

В **.NET 10** с .NET для Android 36.1.118 режим по умолчанию — `disabled`. Добавьте эту группу в существующий элемент `Project`. Если в ней уже задано `AndroidLinkTool` со значением `r8`, добавьте только режим.

```xml
<PropertyGroup Condition="'$(Configuration)' == 'Release' And
    $([MSBuild]::GetTargetPlatformIdentifier('$(TargetFramework)')) == 'android'">
  <AndroidLinkTool>r8</AndroidLinkTool>
  <AndroidR8ObfuscationMode>private-members</AndroidR8ObfuscationMode>
</PropertyGroup>
```

В **.NET 11** с .NET для Android 37.2.31 достаточно следующей группы. Чтобы использовать режим по умолчанию `private-members`, уберите явное значение `disabled` из проекта и параметров сборки.

```xml
<PropertyGroup Condition="'$(Configuration)' == 'Release' And
    $([MSBuild]::GetTargetPlatformIdentifier('$(TargetFramework)')) == 'android'">
  <AndroidLinkTool>r8</AndroidLinkTool>
</PropertyGroup>
```

## Что делает SDK, когда вы задаёте AndroidLinkTool

В обоих пакетах при выборе R8 файл `Xamarin.Android.Common.targets` задаёт `AndroidEnableProguard`. Оставьте `EnableProguard` без значения. `Xamarin.Android.D8.targets` может вызывать R8 и только для multidex, поэтому проверьте параметр задачи `EnableShrinking`. Даже при выборе R8 свойство `AndroidDexTool` может иметь значение `d8`.

При использовании R8 свойство `AndroidCreateProguardMappingFile` по умолчанию равно `True`. Сборка записывает `mapping.txt` в `$(OutputPath)`. Сохраните файл для восстановления исходных имён в трассировках Java. Само наличие файла не доказывает, что R8 переименовал код.

## Как тримминг управляемого кода защищает привязки Java

Обычные параметры Release-сборки под Android — `PublishTrimmed=true` и `TrimMode=partial`. В 36.1.118 файл `proguard_project_references.cfg` создаётся на одном из этапов ILLink. В 37.2.31 при сборке с CoreCLR правила формируются по сборкам, обработанным компоновщиком. Они защищают код Java, к которому обращаются управляемые привязки.

С `PublishTrimmed=false` в этих пакетах R8 может запуститься и без нужных правил. Если XA4304 сообщает об отсутствии файла ссылок, снова включите тримминг. Без правил во время выполнения возможна `ClassNotFoundException`. [Руководство Microsoft по MAUI](https://learn.microsoft.com/en-us/dotnet/maui/android/deployment/google-play-requirements?view=net-maui-10.0) рекомендует устанавливать сервисные обновления. В [36.1.135](https://github.com/dotnet/android/releases/tag/36.1.135) исправлено сохранение привязанных полей Java для .NET 10. Если в .NET 11 нужно генерировать правила без тримминга, используйте [37.2.65](https://github.com/dotnet/android/releases/tag/37.2.65) или новее.

## Какие файлы конфигурации R8 получает на самом деле

Оставьте `$(ProguardConfigFiles)` пустым. Заданное значение **заменяет** стандартный список в `_CalculateProguardConfigurationFiles`. Для добавления правил используйте `@(ProguardConfiguration)`.

- Пакет выбирает базовую конфигурацию из таблицы ниже. `proguard_xamarin.cfg` содержит правила для среды выполнения и имён, `proguard_project_references.cfg` защищает привязки, а `proguard_project_primary.cfg` — Java-обёртки.
- Проверьте, какие правила приложения и библиотек переданы через `--pg-conf`. В итоговой конфигурации `-dontobfuscate` отключает переименование, а `-dontoptimize` — оптимизацию во всём приложении.

## Почему старые пакеты сохраняли имена Java

13 сентября 2026 года в статье рассматривались пакеты 36.1.69 (.NET 10) и 37.0.0-rc.1.2257 (.NET 11 RC 1). Оба добавляли `-dontobfuscate` в `proguard_xamarin.cfg` и не поддерживали выбор режима. Используйте поддерживаемый пакет. Правка установленного SDK или удаление сгенерированных правил keep может нарушить поиск по имени через JNI.

## Как AndroidR8ObfuscationMode влияет на R8

Оба режима удаляют неиспользуемый код Java. `disabled` отключает обфускацию и использует базовую конфигурацию с `-dontoptimize`. `private-members` включает оптимизацию. При `AndroidLinkTool=r8` недопустимое значение режима приводит к ошибке XA1050.

| Режим | Обфускация | Базовая оптимизация | По умолчанию |
|---|---|---|---|
| `disabled` | нет, все Java-имена сохраняются | `proguard-android.txt` | .NET 10 (36.1.118) |
| `private-members` | возможно переименование членов с доступом private и package-private | `proguard-android-optimize.txt` | .NET 11 (37.2.31) |

В режиме `private-members` задача R8 записывает вместо `-dontobfuscate` следующие правила:

```proguard
-keep,allowshrinking,allowoptimization class **
-keepclassmembers,allowshrinking,allowoptimization class ** {
   public protected *;
}
-keep,allowoptimization interface ** {
   public protected *;
}
-keep,allowshrinking class * implements **
```

Для работы JNI правила сохраняют имена классов и интерфейсов, а также открытых и защищённых членов. Другие правила keep могут дополнительно ограничить переименование. Оставьте сгенерированные правила на месте.

## Правила keep, которые действительно важны

При стандартном наборе элементов Android оба пакета автоматически включают `proguard.cfg`. Прежде чем добавлять [правило keep](https://developer.android.com/topic/performance/app-optimization/keep-rules-best-practices), проверьте правила библиотеки. Чтобы подключить отдельный файл только для Release-сборок под Android, создайте `Platforms/Android/r8-custom.cfg` и добавьте этот элемент.

```xml
<ItemGroup Condition="'$(Configuration)' == 'Release' And
    $([MSBuild]::GetTargetPlatformIdentifier('$(TargetFramework)')) == 'android'">
  <ProguardConfiguration Include="Platforms/Android/r8-custom.cfg" />
</ItemGroup>
```

Например, если через рефлексию загружается `com.example.Probe` и вызывается открытый конструктор без параметров, сохраните именно этот класс и конструктор.

```proguard
-keep class com.example.Probe {
    public <init>();
}
```

На время настройки стоит добавить два диагностических правила, поскольку ваш собственный файл `ProguardConfiguration` считается конфигурацией приложения и может использовать глобальные опции:

```proguard
-printusage r8-usage.txt
-printconfiguration r8-merged.txt
```

Проверьте `r8-merged.txt` на наличие слишком широких правил keep и глобальных параметров. Удалённый код ищите в `r8-usage.txt`. По завершении диагностики уберите обе строки.

## Подводные камни, которые встречаются на практике

- Значение `AndroidR8IgnoreWarnings` по умолчанию — `True`. Поищите сообщения об отсутствующих классах в подробном журнале и проверьте зависимости, прежде чем отключать отдельные предупреждения.
- Ни `EnableR8`, ни `AndroidLinkMode=r8` не выбирают R8. `AndroidLinkMode` управляет компоновкой управляемого кода. При XA4304 проверьте также путь к файлу `ProguardConfiguration`, включая регистр букв.
- В .NET 11 предупреждение [XA4322](https://learn.microsoft.com/en-us/dotnet/android/messages/xa4322) означает, что из-за глобального параметра пропущен весь файл `proguard.txt` библиотеки. Обновите библиотеку или добавьте в приложение необходимые правила keep без глобального параметра.
- **R8 увеличивает время сборки.** Release-сборки будут идти заметно дольше, поскольку R8 выполняет анализ всей программы по всему байт-коду AndroidX и Play services. Оставляйте его только для Release.

## Как проверить, что R8 действительно запустился

Выполните запрос для фактической целевой платформы приложения (для .NET 10 используйте `net10.0-android`). `NETCoreSdkVersion` указывает версию .NET SDK, а `AndroidNETSdkVersion` — версию пакета Android.

```bash
dotnet msbuild MyApp.csproj -p:TargetFramework=net11.0-android -p:Configuration=Release \
  -getProperty:NETCoreSdkVersion,AndroidNETSdkVersion,PublishTrimmed,TrimMode \
  -getProperty:AndroidLinkTool,AndroidR8ObfuscationMode
```

1. Для примеров выше последние четыре значения должны быть `true`, `partial`, `r8` и `private-members`. Если видите `disabled`, проверьте импорты проекта и параметры командной строки.
2. В двоичном журнале (`-bl`) новой Release-сборки найдите задачу `R8` в `_CompileToDalvik`. Проверьте `EnableShrinking=True`, `ObfuscationMode=private-members` и `proguard-android-optimize.txt`. Если запускался только `D8`, проверьте условие и целевую платформу.
3. В `obj/Release` для той же платформы и среды выполнения сравните `proguard/proguard_xamarin.cfg` с блоком выше и убедитесь, что файл ссылок создан. Проверьте глобальные параметры в итоговых правилах. При `disabled` вместо этого блока ищите `-dontobfuscate`.
4. Откройте AAB как ZIP-архив. В `BUNDLE-METADATA/com.android.tools/r8.json` в разделе `options` найдите `isShrinkingEnabled`, `isOptimizationsEnabled` и `isObfuscationEnabled`. Ожидается `true` для всех трёх. Эти флаги показывают только включённые этапы. По умолчанию таблица соответствия находится в `BUNDLE-METADATA/com.android.tools.build.obfuscation/proguard.map`.

[Предварительные требования Google Play](https://support.google.com/googleplay/android-developer/answer/18852573) предусматривают с 15 февраля 2027 года не менее 25 % по каждому доступному показателю (оптимизация, сжатие и обфускация), если размер DEX превышает 10 МБ для приложений или 50 МБ для игр. [Android vitals](https://developer.android.com/google/play/vitals/code-optimization) включает и сами граничные значения размера несжатого DEX. На границе проверьте конкретный пакет в Play Console.

Play может использовать достоверную статистику из `r8.json`. Если её нет, степень обфускации можно оценить по таблице соответствия или DEX. Для локальной проверки используйте `android analyze MyApp.aab`, если команда доступна. Ни уменьшение размера AAB, ни локальная оценка не гарантируют одобрения. Проверьте запуск, привязки и рефлексию в Release, а также показатели и уведомления в обозревателе наборов App Bundle.

## Что почитать дальше

- Если Play отклонил ваш пакет ещё и из-за выравнивания нативных библиотек, решение описано в статье [Google Play отклоняет MAUI-приложение из-за размера страницы 16 KB](/ru/2026/08/fix-google-play-rejects-flutter-or-maui-app-for-16-kb-page-size/).
- Смена среды выполнения меняет содержимое APK, с которым работает R8, см. [перевод Android-приложения MAUI с Mono на CoreCLR в .NET 11](/ru/2026/09/migrate-a-dotnet-maui-android-app-from-mono-to-coreclr-in-dotnet-11/).
- Другое требование Play в этом цикле разобрано в статье [нацеливание на Android API level 36 из .NET MAUI](/ru/2026/09/migrate-a-dotnet-maui-android-app-to-target-android-api-level-36/).
- Если Release-сборка падает внутри Java-инструментария, а не молча, начните со статьи [Gradle build failed to produce an .apk file в MAUI Android](/ru/2026/05/fix-gradle-build-failed-to-produce-an-apk-file-in-maui-android/).
- Приём с `-printusage`, описанный выше, использовался и для того, чтобы исключить R8 в статье [вход через Firebase Auth не сохраняется в релизной сборке Flutter под Android](/ru/2026/08/fix-firebase-auth-sign-in-does-not-persist-in-a-flutter-android-release-build/).

## Источники

- [Свойства сборки .NET for Android](https://learn.microsoft.com/en-us/dotnet/android/building-apps/build-properties) (`AndroidLinkTool`, `AndroidR8ObfuscationMode`, `AndroidCreateProguardMappingFile`, `AndroidProguardMappingFile`, `AndroidR8IgnoreWarnings`)
- [Элементы сборки .NET for Android](https://learn.microsoft.com/en-us/dotnet/android/building-apps/build-items) (`ProguardConfiguration`, `AndroidAppBundleMetaDataFile`)
- [dotnet/android #6612: R8 без компоновщика .NET](https://github.com/dotnet/android/issues/6612) и [#12535: безусловный -dontobfuscate против требования Play](https://github.com/dotnet/android/issues/12535)
- [dotnet/android #12668: настраиваемая обфускация private-членов и оптимизация](https://github.com/dotnet/android/pull/12668) и [бэкпорт для .NET 10 #12752](https://github.com/dotnet/android/pull/12752)
