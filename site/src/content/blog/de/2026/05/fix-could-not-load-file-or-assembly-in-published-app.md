---
title: "Fix: System.IO.FileNotFoundException: Could not load file or assembly in einer veröffentlichten App"
description: "Läuft mit dotnet run, scheitert nach dotnet publish. Die DLL fehlt meist im Publish-Ordner, nicht im Runtime. Prüfen Sie deps.json, Private an ProjectReference und Trimming."
pubDate: 2026-05-12
template: error-page
tags:
  - "errors"
  - "csharp"
  - "dotnet"
  - "dotnet-11"
  - "msbuild"
  - "publish"
  - "trimming"
lang: "de"
translationOf: "2026/05/fix-could-not-load-file-or-assembly-in-published-app"
translatedBy: "claude"
translationDate: 2026-05-12
---

Verwenden Sie einen leeren Ausgabeordner. Vergleichen Sie `dotnet run -c Release` mit der veröffentlichten Anwendung. Schlagen beide Starts fehl, prüfen Sie zuerst die Release-Einstellungen. Suchen Sie bei einer normalen Ordnerveröffentlichung die genannte DLL im Ausgabeordner und in `MyApp.deps.json`.

```text
Unhandled exception. System.IO.FileNotFoundException: Could not load file or assembly 'Contoso.Shared, Version=1.0.0.0, Culture=neutral, PublicKeyToken=null'. The system cannot find the file specified.
File name: 'Contoso.Shared, Version=1.0.0.0, Culture=neutral, PublicKeyToken=null'
   at MyApp.Program.Main(String[] args)

--- End of stack trace from previous location ---
   at System.Runtime.ExceptionServices.ExceptionDispatchInfo.Throw()
   at System.Runtime.CompilerServices.TaskAwaiter.ThrowForNonSuccess(Task task)
```

Unter macOS arm64 mit SDK 11.0.100 und Runtime 11.0.0 gibt das Beispiel im Debug-Modus `Hello world` aus. Im Release-Build fehlt die DLL. Entfernen Sie eine Zeile, laufen der Release-Build und die veröffentlichte Anwendung.

## Warum der Runtime das Assembly nicht findet

Für die [Standardsuche nach Assemblys](https://learn.microsoft.com/en-us/dotnet/core/dependency-loading/default-probing) verwendet der Host das Abhängigkeitsmanifest der Anwendung und das ausgewählte Framework. Fehlt eine Abhängigkeit im Manifest, kann sie auch im Hostprotokoll fehlen. Prüfen Sie bedingte Verweise, Buildziele und Paketeinstellungen.

## Eine minimale Reproduktion

Erstellen Sie in einem leeren Verzeichnis zwei Projekte. Führen Sie alle Befehle in diesem Verzeichnis aus.

```bash
dotnet new classlib -n Contoso.Shared -f net11.0 --no-restore
dotnet new console -n MyApp -f net11.0 --no-restore
```

Ersetzen Sie den Inhalt der drei folgenden Dateien.

**`Contoso.Shared/Class1.cs`**

```csharp
namespace Contoso.Shared;

public sealed class Greeter
{
    public string Hello(string name) => $"Hello {name}";
}
```

**`MyApp/MyApp.csproj`**

```xml
<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <OutputType>Exe</OutputType>
    <TargetFramework>net11.0</TargetFramework>
  </PropertyGroup>
  <ItemGroup>
    <ProjectReference Include="../Contoso.Shared/Contoso.Shared.csproj">
      <Private Condition="'$(Configuration)' == 'Release'">false</Private>
    </ProjectReference>
  </ItemGroup>
</Project>
```

**`MyApp/Program.cs`**

```csharp
using System;
using Contoso.Shared;

Console.WriteLine(new Greeter().Hello("world"));
```

Starten Sie die Anwendung im Debug-Modus. Veröffentlichen Sie dann den Release-Build in einem neuen Ordner und starten Sie diese Kopie.

```bash
dotnet run --project MyApp -c Debug
dotnet publish MyApp -c Release -o ./out
dotnet ./out/MyApp.dll
```

Der letzte Befehl schlägt mit `FileNotFoundException` fehl. `Contoso.Shared.dll` fehlt sowohl in `out/` als auch in `out/MyApp.deps.json`. Auch `dotnet run --project MyApp -c Release` schlägt fehl. Die Bedingung beschränkt das Problem auf Release. Ohne sie scheitert auch Debug.

## Fix 1: hören Sie auf, die Kopie zu unterdrücken

Entfernen Sie die gesamte Zeile `<Private ...>false</Private>` und behalten Sie den Projektverweis bei. [Private](https://learn.microsoft.com/en-us/visualstudio/msbuild/common-msbuild-project-items#projectreference) steuert die Einstellung „Lokal kopieren“. Veröffentlichen Sie erneut in einem leeren Ordner, damit alte Dateien das Ergebnis nicht verfälschen.

```bash
dotnet publish MyApp -c Release -o ./out-fixed
dotnet ./out-fixed/MyApp.dll
```

Prüfen Sie, ob `out-fixed/Contoso.Shared.dll` vorhanden ist und der Befehl `Hello world` ausgibt.

Bei NuGet-Paketen regelt `PrivateAssets=all` die Weitergabe an übergeordnete Projekte. Das direkt referenzierende Projekt verwendet die Paketbestandteile weiterhin. Prüfen Sie zuerst, ob `IncludeAssets` oder `ExcludeAssets` die Kategorie `runtime` einschränken.

Die MS-Learn-Seite [Controlling dependency assets](https://learn.microsoft.com/en-us/nuget/consume-packages/package-references-in-project-files#controlling-dependency-assets) listet jeden Wert auf, den `PrivateAssets` akzeptiert, und was jeder davon deaktiviert.

## Fix 2: schalten Sie Host-Tracing ein und lesen Sie das Probe-Log

Starten Sie die fehlerhafte Kopie unter .NET 10 oder höher mit aktiviertem [Host-Tracing](https://learn.microsoft.com/en-us/dotnet/core/tools/dotnet-environment-variables#dotnet_host_trace). Führen Sie die folgenden Befehle in einer separaten PowerShell-Sitzung aus.

```powershell
$env:DOTNET_HOST_TRACE = "1"
$env:DOTNET_HOST_TRACEFILE = "host-trace.log"
dotnet ./out/MyApp.dll
```

In Bash können Sie die Variablen nur für diesen Aufruf setzen.

```bash
DOTNET_HOST_TRACE=1 DOTNET_HOST_TRACEFILE=host-trace.log dotnet ./out/MyApp.dll
```

Suchen Sie nach der ausgewählten Runtime und dem Pfad zu `MyApp.deps.json`. Im Beispiel enthielt das Protokoll keinen Hinweis auf `Contoso.Shared`. Vergleichen Sie in diesem Fall die beiden Manifeste und die Projektverweise.

## Fix 3: wenn Trimming das Assembly stillschweigend entfernt

Trimming einer Self-Contained-.NET-11-App entfernt jedes Assembly, das der Trimmer per statischer Analyse nicht als erreichbar nachweisen kann. `Assembly.Load("Plugins.Foo")`, `Type.GetType("Some.Type, Some.Assembly")` und die meisten Reflection-basierten DI-Container sind für den Trimmer unsichtbar. Das Assembly wird aus der Publish-Ausgabe ausgeschlossen und taucht zur Laufzeit als `FileNotFoundException` auf.

Um zu bestätigen, dass Trimming die Ursache ist, publizieren Sie einmal mit den Trimmer-Warnungen als Fehler:

```xml
<!-- .NET 11 -->
<PropertyGroup>
  <PublishTrimmed>true</PublishTrimmed>
  <TrimmerSingleWarn>false</TrimmerSingleWarn>
  <SuppressTrimAnalysisWarnings>false</SuppressTrimAnalysisWarnings>
  <TreatWarningsAsErrors>true</TreatWarningsAsErrors>
</PropertyGroup>
```

Schlägt der Publish jetzt mit `IL2026` oder `IL3050` fehl und zeigt auf Ihre Reflection-Aufrufstelle, ist Trimming die Ursache. Der Fix besteht darin, das Assembly als Root zu kennzeichnen, damit der Trimmer es behält:

```xml
<!-- .NET 11 -->
<ItemGroup>
  <TrimmerRootAssembly Include="Plugins.Foo" />
</ItemGroup>
```

Für einen einzelnen Typ markieren Sie die Methode, die das Laden auslöst, mit `DynamicDependencyAttribute`:

```csharp
// .NET 11, C# 14
using System;
using System.Diagnostics.CodeAnalysis;

public static class PluginLoader
{
    [DynamicDependency(DynamicallyAccessedMemberTypes.PublicConstructors, "Plugins.Foo.Entry", "Plugins.Foo")]
    public static object Load() => Activator.CreateInstance(Type.GetType("Plugins.Foo.Entry, Plugins.Foo")!)!;
}
```

Die vollständige Liste der Trimmer-Roots und Dependency-Attribute steht in [Prepare .NET libraries for trimming](https://learn.microsoft.com/en-us/dotnet/core/deploying/trimming/prepare-libraries-for-trimming). Für einen tieferen Blick auf die Runtime-Seite zeigt der Artikel zu [Native AOT mit ASP.NET Core Minimal APIs](/de/2026/04/how-to-use-native-aot-with-aspnetcore-minimal-apis/) dieselben Trimmer-Warnungen in einer aggressiveren Form.

## Fix 4: Runtime und Ziel-RID prüfen

Allein aus dieser Meldung lässt sich nicht ablesen, ob auf dem Zielrechner eine kompatible .NET-Runtime installiert ist.

```text
Could not load file or assembly 'System.Runtime, Version=11.0.0.0, Culture=neutral, PublicKeyToken=b03f5f7f11d50a3a'
```

Wenn der Host bei einer frameworkabhängigen Anwendung zur Installation oder Aktualisierung von .NET auffordert, vergleichen Sie das Framework aus `MyApp.runtimeconfig.json` mit der Ausgabe von `dotnet --list-runtimes` auf dem Zielrechner. Installieren Sie eine kompatible Runtime oder veröffentlichen Sie die Anwendung als Self-Contained für die Ziel-RID. Führen Sie für Windows x64 den folgenden Befehl im gemeinsamen übergeordneten Verzeichnis beider Projekte aus. Verwenden Sie einen leeren Ausgabeordner.

```bash
# .NET 11
dotnet publish MyApp -c Release -r win-x64 --self-contained true -o ./out-win-x64
```

Ohne `MyApp` tritt der Fehler `MSB1003` auf, weil im übergeordneten Verzeichnis keine Projekt- oder Projektmappendatei liegt. Die eigenständige Veröffentlichung enthält `MyApp.exe` und die .NET-Runtime. Bleibt `Private=false` für Release gesetzt, fehlt `Contoso.Shared.dll` weiterhin. Entfernen Sie die Zeile wie in Fix 1 und veröffentlichen Sie erneut in einem leeren Ordner. Prüfen Sie, ob die DLL dort vorhanden und in `MyApp.deps.json` aufgeführt ist.

Der zugehörige Beitrag [Kaltstartzeit eines .NET-11-AWS-Lambdas reduzieren](/de/2026/04/how-to-reduce-cold-start-time-for-a-dotnet-11-aws-lambda/) diskutiert die Publish-Tradeoffs (Größe vs. Portabilität vs. Cold Start) ausführlicher.

Der andere RID-förmige Fehler ist ein NuGet-Paket mit nativen Binärdateien, das nur einige RIDs ausliefert. Wenn Sie für `osx-arm64` publizieren, ein Paket aber nur `win-x64`- und `linux-x64`-Native enthält, wird das `runtimes/win-x64/native/foo.dll` des Pakets aus Ihrem Publish ausgeschlossen, und der verwaltete Wrapper wirft `FileNotFoundException`. Der Fix besteht darin, die Lücke beim Paket-Owner zu melden oder auf eine Version zu pinnen, die die benötigte RID ausliefert. Der `runtimes/`-Ordner des Pakets ist die maßgebliche Quelle.

## Stolperfallen und ähnlich aussehende Fälle

**`Could not load file or assembly 'X' or one of its dependencies`.** Aus der Meldung allein geht nicht hervor, welche DLL fehlt. Prüfen Sie die genannte Assembly und ihre Abhängigkeiten.

**`FileLoadException`, nicht `FileNotFoundException`.** Ein `FileLoadException: Could not load file or assembly 'X, Version=2.0.0.0'` bedeutet, dass die Datei vorhanden ist, aber Version, Kultur oder Public Key Token nicht zu dem passen, was angefordert wurde. Das ist ein Assembly-Binding-Redirect-Problem (häufig, wenn eine transitive Abhängigkeit nur auf oberster Ebene aktualisiert wurde). Der Fix besteht darin, eine passende Version zu Ihrer Top-Level-`PackageReference` hinzuzufügen, damit der aufgelöste Graph auf eine Version kollabiert. Der Runtime liest in .NET (Core) keine `app.config`-Binding-Redirects mehr; nur der .NET-Framework-Runtime tat das. Wenn Sie von `app.config` portiert haben, werden die Redirects jetzt ignoriert, und die in `deps.json` aufgelöste Version ist die geladene.

**`TypeLoadException` und `MissingMethodException`.** Das sind keine "Assembly-nicht-gefunden"-Fehler. Sie bedeuten, dass das Assembly geladen wurde, aber der Typ oder die Methode darin eine andere Signatur hat, als der Aufrufer erwartet, fast immer eine Versions-Inkonsistenz. Die Form des Fixes ist dieselbe wie bei `FileLoadException`: den Versionsgraphen ausrichten.

**`BadImageFormatException`.** Die Datei liegt auf der Festplatte und hat den richtigen Namen, aber sie hat die falsche Architektur (eine `x86`-DLL in einem `x64`-Prozess geladen oder eine verwaltete DLL als native geladen). Prüfen Sie die RID und die `Platform` auf beiden Seiten. Das ist eine verwandte Kategorie, kein `FileNotFoundException` in Verkleidung.

**Single-File-Publish.** Gebündelte verwaltete Assemblys werden normalerweise direkt aus dem Bundle geladen. `Assembly.Location` kann dann leer sein. Für Dateien neben der Anwendung verwenden Sie `AppContext.BaseDirectory`.

**ASP.NET-Core-Deployment auf IIS.** Liefert der Publish die Datei, IIS wirft aber trotzdem die Ausnahme, prüfen Sie, ob die `Identity` des App-Pools Lesezugriff auf den Publish-Ordner hat und ob `aspnetcorev2.dll` auf der aktuellen Version ist (`%programfiles%\IIS\Asp.Net Core Module\V2\aspnetcorev2.dll`). Ein veraltetes ANCM nimmt eine alte `deps.json` auf. Das ist ein Deployment-Problem, kein Build-Problem.

**Plugins / dynamische Load Contexts.** Laden Sie Plugins über `AssemblyLoadContext`, erbt der Plugin-Kontext nicht die Assemblies des Default-Kontexts. Ein Plugin, das `Newtonsoft.Json` aufruft, braucht seine eigene `Newtonsoft.Json.dll` neben dem Plugin, oder einen `AssemblyDependencyResolver`, der aus dem Plugin-Pfad konstruiert wird. Dieselbe Form wie Fix 1, aber die Oberfläche ist der Plugin-Ordner, nicht der App-Ordner. Die MS-Learn-Anleitung unter [Create a .NET application with plugins](https://learn.microsoft.com/en-us/dotnet/core/tutorials/creating-app-with-plugin-support) zeigt das Resolver-Muster durchgängig.

**Der Build hat sie kopiert, der Publish nicht.** Prüfen Sie bei Inhaltsdateien den ausgewerteten Wert von `CopyToPublishDirectory`. Setzen Sie ihn bei Bedarf explizit, etwa mit `<None Update="settings.json" CopyToPublishDirectory="PreserveNewest" />`.

## Verwandt

- [Fix: Der Typ- oder Namespace-Name kann nach einer Projektreferenz nicht gefunden werden](/de/2026/05/fix-the-type-or-namespace-name-could-not-be-found-after-project-reference/) ist die Build-Zeit-Verwandte dieser Ausnahme: dieselben Inkonsistenzen bei `Private` und `TargetFramework` zeigen sich beim Build als `CS0246` oder zur Laufzeit als `FileNotFoundException`.
- [Fix: MSBuild MSB3027 could not copy exceeded retry count](/de/2026/05/fix-msbuild-msb3027-could-not-copy-exceeded-retry-count/) behandelt den passenden Kopierfehler zur Publish-Zeit, der einen halben Publish-Ordner hinterlässt.
- [Fix: PlatformNotSupportedException in Native AOT](/de/2026/05/fix-platformnotsupportedexception-in-native-aot/) ist der trim-and-publish-ähnliche Fall, in dem das Assembly vorhanden ist, ein Codepfad aber nicht.
- [Kaltstartzeit eines .NET-11-AWS-Lambdas reduzieren](/de/2026/04/how-to-reduce-cold-start-time-for-a-dotnet-11-aws-lambda/) diskutiert die Self-Contained- vs. Framework-Dependent-Tradeoffs für denselben Publish-Schritt.
- [Native AOT mit ASP.NET Core Minimal APIs verwenden](/de/2026/04/how-to-use-native-aot-with-aspnetcore-minimal-apis/) ist der tiefere Blick auf die Trimmer-Warnungen, die diese Bug-Klasse zur Buildzeit abfangen.

## Quellen

- [Understand dependency loading in .NET](https://learn.microsoft.com/en-us/dotnet/core/dependency-loading/overview) (MS Learn)
- [Host tracing in the .NET runtime host](https://learn.microsoft.com/en-us/dotnet/core/tools/dotnet-environment-variables#dotnet_host_trace) (Microsoft Learn)
- [Controlling dependency assets with PackageReference](https://learn.microsoft.com/en-us/nuget/consume-packages/package-references-in-project-files#controlling-dependency-assets) (MS Learn)
- [Prepare .NET libraries for trimming](https://learn.microsoft.com/en-us/dotnet/core/deploying/trimming/prepare-libraries-for-trimming) (MS Learn)
- [`DynamicDependencyAttribute` API reference](https://learn.microsoft.com/en-us/dotnet/api/system.diagnostics.codeanalysis.dynamicdependencyattribute) (MS Learn)
- [Create a .NET application with plugins](https://learn.microsoft.com/en-us/dotnet/core/tutorials/creating-app-with-plugin-support) (MS Learn)
- [`AppContext.BaseDirectory` API reference](https://learn.microsoft.com/en-us/dotnet/api/system.appcontext.basedirectory) (MS Learn)
