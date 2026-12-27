---
title: "R8-Shrinking und Obfuskierung für einen .NET MAUI Android Release-Build aktivieren"
description: "R8 für Android-Release-Builds in .NET MAUI aktivieren, AndroidR8ObfuscationMode unter .NET 10 und 11 vergleichen und Regeln und Metadaten prüfen."
pubDate: 2026-09-13
template: how-to
tags:
  - "dotnet-maui"
  - "android"
  - "r8"
  - "dotnet-11"
  - "dotnet-10"
  - "google-play"
lang: "de"
translationOf: "2026/09/how-to-enable-r8-shrinking-and-obfuscation-for-a-dotnet-maui-android-release-build"
translatedBy: "claude"
translationDate: 2026-09-13
---

**Für Android-Release-Builds** setzen Sie `AndroidLinkTool` in der `.csproj` Ihrer MAUI-App auf `r8`. Unter .NET 10 mit dem Android-Pack [36.1.118](https://github.com/dotnet/android/releases/tag/36.1.118) setzen Sie für Optimierung und selektive Obfuskierung zusätzlich `AndroidR8ObfuscationMode` auf `private-members`. Unter .NET 11 mit [37.2.31](https://github.com/dotnet/android/releases/tag/37.2.31) ist das bereits der Standard. Lassen Sie das Trimming von verwaltetem Code bei beiden Packs aktiviert.

Der Modus allein aktiviert R8 nicht. Ein Projekt kann `private-members` anzeigen und trotzdem D8 verwenden. Prüfen Sie beide Eigenschaften für das Android-Ziel und anschließend die Ausgabe desselben Builds.

## Was R8 in einer MAUI-App anfasst und was nicht

Ein MAUI-Android-Paket enthält zwei Arten von Code, die von unterschiedlichen Werkzeugen verkleinert werden:

- **Verwalteter Code** (Ihr C#, MAUI, die BCL) wird von ILLink getrimmt, wenn `PublishTrimmed` auf `true` steht. R8 bekommt ihn nie zu sehen. C# zu obfuskieren ist ein separates Problem, das R8 nicht lösen kann.
- **Java- und Kotlin-Bytecode** aus Bibliotheken und generierten Java-Wrappern landet in `classes*.dex`. Bei einem typischen MAUI-Build erzeugt D8 die DEX-Dateien ohne Shrinking. R8 kann ungenutzten Code entfernen, den übrigen Code optimieren und Member umbenennen, soweit die Regeln es zulassen.

## Die minimale Projektänderung

Unter **.NET 10** mit .NET für Android 36.1.118 ist `disabled` voreingestellt. Fügen Sie diese Gruppe in das vorhandene `Project`-Element ein. Steht `AndroidLinkTool` dort schon auf `r8`, ergänzen Sie nur den Modus.

```xml
<PropertyGroup Condition="'$(Configuration)' == 'Release' And
    $([MSBuild]::GetTargetPlatformIdentifier('$(TargetFramework)')) == 'android'">
  <AndroidLinkTool>r8</AndroidLinkTool>
  <AndroidR8ObfuscationMode>private-members</AndroidR8ObfuscationMode>
</PropertyGroup>
```

Unter **.NET 11** mit .NET für Android 37.2.31 genügt die folgende Gruppe. Entfernen Sie etwaige Vorgaben von `disabled` im Projekt oder in der Build-Pipeline, um den Standard `private-members` zu verwenden.

```xml
<PropertyGroup Condition="'$(Configuration)' == 'Release' And
    $([MSBuild]::GetTargetPlatformIdentifier('$(TargetFramework)')) == 'android'">
  <AndroidLinkTool>r8</AndroidLinkTool>
</PropertyGroup>
```

## Was das SDK tut, wenn Sie AndroidLinkTool setzen

Bei beiden Packs setzt `Xamarin.Android.Common.targets` die Eigenschaft `AndroidEnableProguard`, wenn Sie R8 auswählen. Lassen Sie `EnableProguard` ungesetzt. `Xamarin.Android.D8.targets` kann R8 auch allein für Multidex aufrufen. Prüfen Sie deshalb `EnableShrinking` im Task. Auch bei ausgewähltem R8 kann `AndroidDexTool` den Wert `d8` haben.

Mit R8 steht `AndroidCreateProguardMappingFile` standardmäßig auf `True`. Der Build schreibt `mapping.txt` nach `$(OutputPath)`. Bewahren Sie die passende Datei auf, um Java-Stacktraces zu entschlüsseln. Die Datei allein belegt keine Umbenennung.

## Wie das Trimming von verwaltetem Code Java-Bindings schützt

Für Android-Release-Builds gelten üblicherweise `PublishTrimmed=true` und `TrimMode=partial`. In 36.1.118 erzeugt ein ILLink-Schritt die Datei `proguard_project_references.cfg`. In 37.2.31 leitet der CoreCLR-Build diese Regeln aus den vom Linker verarbeiteten Assemblys ab. Sie schützen Java-Code, den verwaltete Bindings aufrufen.

Mit `PublishTrimmed=false` kann R8 bei diesen Packs trotz fehlender Regeln laufen. Meldet XA4304 eine fehlende Referenzdatei, aktivieren Sie das Trimming wieder. Sonst droht zur Laufzeit eine `ClassNotFoundException`. [Microsofts MAUI-Leitfaden](https://learn.microsoft.com/en-us/dotnet/maui/android/deployment/google-play-requirements?view=net-maui-10.0) empfiehlt aktuelle Wartungsupdates. [36.1.135](https://github.com/dotnet/android/releases/tag/36.1.135) korrigiert unter .NET 10 die Behandlung gebundener Java-Felder. Wenn Sie die Regeln unter .NET 11 ohne Trimming erzeugen müssen, verwenden Sie [37.2.65](https://github.com/dotnet/android/releases/tag/37.2.65) oder neuer.

## Welche Konfigurationsdateien R8 tatsächlich erhält

Lassen Sie `$(ProguardConfigFiles)` leer. Ein Wert **ersetzt** die Standardliste in `_CalculateProguardConfigurationFiles`. Weitere Regeln fügen Sie mit `@(ProguardConfiguration)` hinzu.

- Das Pack wählt die Basiskonfiguration aus der folgenden Tabelle. `proguard_xamarin.cfg` enthält Laufzeit- und Namensregeln, `proguard_project_references.cfg` schützt Bindings und `proguard_project_primary.cfg` die Java-Wrapper.
- Prüfen Sie die tatsächlichen `--pg-conf`-Eingaben auf App-Regeln und mitgelieferte Bibliotheksregeln. In der zusammengeführten Konfiguration deaktiviert `-dontobfuscate` die Umbenennung und `-dontoptimize` die Optimierung für die gesamte App.

## Warum ältere Packs Java-Namen beibehielten

Am 13. September 2026 behandelte dieser Artikel 36.1.69 (.NET 10) und 37.0.0-rc.1.2257 (.NET 11 RC 1). Beide Packs fügten `-dontobfuscate` in `proguard_xamarin.cfg` ein und boten keine Modusauswahl. Verwenden Sie ein unterstütztes Pack. Änderungen am installierten SDK oder das Entfernen generierter Keep-Regeln können JNI-Zugriffe verhindern.

## Wie AndroidR8ObfuscationMode das Verhalten von R8 steuert

Beide Modi entfernen ungenutzten Java-Code. `disabled` schaltet die Obfuskierung aus und verwendet eine Basiskonfiguration mit `-dontoptimize`. `private-members` aktiviert die Optimierung. Bei `AndroidLinkTool=r8` führt ein ungültiger Modus zu XA1050.

| Modus | Obfuskierung | Optimierungsbasis | Standard |
|---|---|---|---|
| `disabled` | keine, alle Java-Namen bleiben erhalten | `proguard-android.txt` | .NET 10 (36.1.118) |
| `private-members` | private und paketprivate Member können umbenannt werden | `proguard-android-optimize.txt` | .NET 11 (37.2.31) |

Im Modus `private-members` schreibt der R8-Task anstelle von `-dontobfuscate` diese Regeln:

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

Für JNI bleiben die Namen von Klassen, Interfaces sowie öffentlichen und geschützten Membern erhalten. Andere Keep-Regeln können die Umbenennung weiter einschränken. Behalten Sie die generierten Regeln bei.

## Keep-Regeln schreiben, die wirklich zählen

Mit aktivierten Android-Standardelementen binden beide Packs `proguard.cfg` automatisch ein. Prüfen Sie vor einer [zusätzlichen Keep-Regel](https://developer.android.com/topic/performance/app-optimization/keep-rules-best-practices) die Regeln der Bibliothek. Für eine separate Datei nur in Android-Release-Builds legen Sie `Platforms/Android/r8-custom.cfg` an und fügen dieses Element hinzu.

```xml
<ItemGroup Condition="'$(Configuration)' == 'Release' And
    $([MSBuild]::GetTargetPlatformIdentifier('$(TargetFramework)')) == 'android'">
  <ProguardConfiguration Include="Platforms/Android/r8-custom.cfg" />
</ItemGroup>
```

Wenn Sie etwa `com.example.Probe` per Reflection laden und den öffentlichen parameterlosen Konstruktor aufrufen, schützen Sie gezielt die Klasse und diesen Konstruktor.

```proguard
-keep class com.example.Probe {
    public <init>();
}
```

Zwei Diagnoseregeln lohnen sich vorübergehend, während Sie das abstimmen, denn Ihre eigene `ProguardConfiguration`-Datei gilt als Anwendungskonfiguration und darf globale Optionen verwenden:

```proguard
-printusage r8-usage.txt
-printconfiguration r8-merged.txt
```

Suchen Sie in `r8-merged.txt` nach zu weit gefassten Keep-Regeln und globalen Optionen und in `r8-usage.txt` nach entferntem Code. Entfernen Sie die Diagnosezeilen anschließend wieder.

## Stolperfallen aus der Praxis

- `AndroidR8IgnoreWarnings` steht standardmäßig auf `True`. Suchen Sie in der ausführlichen Ausgabe nach fehlenden Klassen und klären Sie fehlende Abhängigkeiten, bevor Sie einzelne Warnungen unterdrücken.
- Weder `EnableR8` noch `AndroidLinkMode=r8` wählt R8 aus. `AndroidLinkMode` steuert den Linker für verwalteten Code. Prüfen Sie bei XA4304 auch die Schreibweise des Pfads zu `ProguardConfiguration`, einschließlich Groß- und Kleinschreibung.
- Unter .NET 11 bedeutet [XA4322](https://learn.microsoft.com/en-us/dotnet/android/messages/xa4322), dass eine globale Option zum Ausschluss der gesamten `proguard.txt` einer Bibliothek geführt hat. Aktualisieren Sie die Bibliothek oder übernehmen Sie die nötigen Keep-Regeln ohne die globale Option in die App.
- **R8 kostet Build-Zeit.** Rechnen Sie mit spürbar längeren Release-Builds, da R8 eine Gesamtprogrammanalyse über den gesamten Bytecode von AndroidX und Play services durchführt. Beschränken Sie es auf Release.

## Prüfen, ob R8 wirklich gelaufen ist

Fragen Sie das App-Projekt mit dem tatsächlichen Zielframework ab (für .NET 10 mit `net10.0-android`). `NETCoreSdkVersion` bezeichnet das .NET SDK und `AndroidNETSdkVersion` das Android-Pack.

```bash
dotnet msbuild MyApp.csproj -p:TargetFramework=net11.0-android -p:Configuration=Release \
  -getProperty:NETCoreSdkVersion,AndroidNETSdkVersion,PublishTrimmed,TrimMode \
  -getProperty:AndroidLinkTool,AndroidR8ObfuscationMode
```

1. Mit den obigen Beispielen sollten die letzten vier Werte `true`, `partial`, `r8` und `private-members` lauten. Prüfen Sie bei `disabled` die Projektimporte und die Befehlszeilenoptionen.
2. Suchen Sie im Binärprotokoll (`-bl`) eines neuen Release-Builds unter `_CompileToDalvik` nach dem Task `R8`. Prüfen Sie `EnableShrinking=True`, `ObfuscationMode=private-members` und `proguard-android-optimize.txt`. Lief nur `D8`, prüfen Sie die Bedingung und das Zielframework.
3. Vergleichen Sie unter `obj/Release` für dasselbe Framework und dieselbe Laufzeit `proguard/proguard_xamarin.cfg` mit dem obigen Block und prüfen Sie, ob die Referenzdatei erzeugt wurde. Achten Sie in den zusammengeführten Regeln auf globale Optionen. Bei `disabled` finden Sie dort stattdessen `-dontobfuscate`.
4. Öffnen Sie das AAB als ZIP-Datei. Prüfen Sie in `BUNDLE-METADATA/com.android.tools/r8.json` unter `options` die Werte `isShrinkingEnabled`, `isOptimizationsEnabled` und `isObfuscationEnabled`. Alle drei sollten `true` sein. Sie zeigen nur die aktivierten Schritte an. Die Standardzuordnung steht in `BUNDLE-METADATA/com.android.tools.build.obfuscation/proguard.map`.

[Die Vorschau von Google Play](https://support.google.com/googleplay/android-developer/answer/18852573) nennt ab dem 15. Februar 2027 mindestens 25 % für jede verfügbare Kennzahl (Optimierung, Shrinking und Obfuskierung) bei mehr als 10 MB DEX-Code für Apps oder mehr als 50 MB für Spiele. [Android vitals](https://developer.android.com/google/play/vitals/code-optimization) schließt die Grenzwerte für unkomprimierten DEX-Code ein. Prüfen Sie im Grenzfall das konkrete Bundle in der Play Console.

Play kann gültige Statistiken aus `r8.json` verwenden. Fehlen sie, kann Play die Obfuskierung anhand der Zuordnungsdatei oder des DEX-Codes schätzen. Verwenden Sie lokal `android analyze MyApp.aab`, sofern verfügbar. Weder ein kleineres AAB noch ein lokaler Messwert garantiert die Freigabe. Testen Sie Start, Bindings und Reflection im Release-Build und prüfen Sie die Werte und Hinweise im App Bundle Explorer.

## Weiterführende Artikel

- Wenn Play Ihr Bundle zusätzlich wegen der Ausrichtung nativer Bibliotheken abgelehnt hat, finden Sie die Lösung unter [Google Play lehnt eine MAUI-App wegen der 16-KB-Seitengröße ab](/de/2026/08/fix-google-play-rejects-flutter-or-maui-app-for-16-kb-page-size/).
- Ein Wechsel der Laufzeit ändert den APK-Inhalt, mit dem R8 arbeitet, siehe [eine MAUI-Android-App in .NET 11 von Mono auf CoreCLR migrieren](/de/2026/09/migrate-a-dotnet-maui-android-app-from-mono-to-coreclr-in-dotnet-11/).
- Die andere Play-Anforderung in diesem Zyklus wird in [von .NET MAUI aus Android API-Level 36 anvisieren](/de/2026/09/migrate-a-dotnet-maui-android-app-to-target-android-api-level-36/) behandelt.
- Wenn ein Release-Build nicht stillschweigend, sondern innerhalb der Java-Toolchain fehlschlägt, beginnen Sie mit [Gradle build failed to produce an .apk file in MAUI Android](/de/2026/05/fix-gradle-build-failed-to-produce-an-apk-file-in-maui-android/).
- Die oben gezeigte `-printusage`-Technik ist dieselbe, mit der R8 in [Firebase-Auth-Anmeldung bleibt in einem Flutter Android Release-Build nicht bestehen](/de/2026/08/fix-firebase-auth-sign-in-does-not-persist-in-a-flutter-android-release-build/) als Ursache ausgeschlossen wurde.

## Quellen

- [Build-Eigenschaften von .NET for Android](https://learn.microsoft.com/en-us/dotnet/android/building-apps/build-properties) (`AndroidLinkTool`, `AndroidR8ObfuscationMode`, `AndroidCreateProguardMappingFile`, `AndroidProguardMappingFile`, `AndroidR8IgnoreWarnings`)
- [Build-Items von .NET for Android](https://learn.microsoft.com/en-us/dotnet/android/building-apps/build-items) (`ProguardConfiguration`, `AndroidAppBundleMetaDataFile`)
- [dotnet/android #6612: R8 ohne den .NET-Linker](https://github.com/dotnet/android/issues/6612) und [#12535: bedingungsloses -dontobfuscate vs. die Play-Anforderung](https://github.com/dotnet/android/issues/12535)
- [dotnet/android #12668: konfigurierbare Obfuskierung und Optimierung privater Member](https://github.com/dotnet/android/pull/12668) und der [.NET 10-Backport #12752](https://github.com/dotnet/android/pull/12752)
