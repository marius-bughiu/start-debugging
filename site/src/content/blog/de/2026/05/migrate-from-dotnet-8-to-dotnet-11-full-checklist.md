---
title: "Von .NET 8 auf .NET 11 migrieren: die vollständige Checkliste"
description: "Von .NET 8 auf .NET 11 wechseln, ein stabiles SDK auswählen, inkompatible Änderungen prüfen, den veröffentlichten Endpunkt testen und den Rollback planen."
pubDate: 2026-05-28
updatedDate: 2026-11-02
template: migration
tags:
  - "migration"
  - "dotnet-8"
  - "dotnet-11"
  - "csharp-14"
  - "ef-core-11"
lang: "de"
translationOf: "2026/05/migrate-from-dotnet-8-to-dotnet-11-full-checklist"
translatedBy: "claude"
translationDate: 2026-05-28
---

**Korrektur — 2. November 2026:** .NET 11 wurde fälschlich als veröffentlichte LTS-Version bezeichnet. Korrigiert wurden außerdem SDK-Pinning, Paketauswahl, Hosting, Serialisierung, EF-Abfragen, Sperren und Rollback. Frühere Aussagen über Migrationsergebnisse waren nicht durch dokumentierte Tests belegt.

Der Support für .NET 8 endete am **10. November 2026**. Laut [Microsofts Supportrichtlinie](https://dotnet.microsoft.com/en-us/platform/support/policy/dotnet-core) endet der Support für .NET 10 LTS und .NET 11 STS am **14. November 2028**. Halten Sie die Runtime aktuell und stellen Sie die Anwendung erneut bereit. Die Installation eines neuen SDK allein ändert keine bereitgestellte Anwendung.

## 1. Ausgangszustand erfassen und SDK auswählen

Dokumentieren Sie produktive Runtime, Build-SDK, Betriebssystem, Paketgraph, Tests und repräsentatives Verhalten. Ein grüner Ausgangstest hilft bei der Fehlersuche, beweist aber nicht, dass jeder spätere Fehler durch die Migration entsteht.

```bash
dotnet --info
dotnet --list-sdks
dotnet --version
dotnet restore
dotnet list package --include-transitive
dotnet test -c Release
```

Führen Sie die Befehle vor dem SDK-Wechsel im Lösungsverzeichnis aus. Installieren Sie lokal und in der CI-Umgebung ein [stabiles .NET-11-SDK](https://dotnet.microsoft.com/en-us/download/dotnet/11.0). Legen Sie dort im Stammverzeichnis der Lösung diese `global.json` für die [SDK-Auswahl](https://learn.microsoft.com/en-us/dotnet/core/tools/global-json) ab. Das Zielframework steht in der Projektdatei.

```json
{
  "sdk": {
    "version": "11.0.100",
    "rollForward": "latestFeature",
    "allowPrerelease": false
  }
}
```

Prüfen Sie die Auswahl dort mit `dotnet --version`. `latestFeature` wählt das höchste installierte stabile 11.0-SDK ab 11.0.100. Für eine feste SDK-Version bei gesperrten Abhängigkeiten tragen Sie unter `version` die vollständige, in beiden Umgebungen installierte Version ein und setzen `rollForward` auf `disable`. Verlangt die Datei eine alte RC-Version und sind nur stabile SDKs installiert, erscheint „A compatible .NET SDK was not found“.

## 2. Zielframework und Abhängigkeiten einzeln prüfen

Für einen separaten Smoke-Test kopieren Sie `global.json` in ein leeres Verzeichnis und speichern dort den folgenden Inhalt als `Smoke.csproj`.

```xml
<Project Sdk="Microsoft.NET.Sdk.Web">
  <PropertyGroup>
    <TargetFramework>net11.0</TargetFramework>
    <Nullable>enable</Nullable>
    <ImplicitUsings>enable</ImplicitUsings>
  </PropertyGroup>
</Project>
```

Belassen Sie die Sprachversion beim SDK/TFM-Standard, sofern es keinen Grund gibt, sie festzulegen. C# 14 erschien mit .NET 10.

Aktualisieren Sie **nicht sämtliche `Microsoft.*`-Pakete auf Version 11**. Produkte haben eigene Versionslinien. Prüfen Sie Zielframeworks, Abhängigkeiten, Provider und Releasestatus pro Paket. Stimmen Sie EF-Core-Pakete, Provider, Designpaket und Werkzeuge gemäß deren Dokumentation ab. Bei zentraler Paketverwaltung prüfen Sie `Directory.Packages.props`. Ein `net8.0`-Paket kann kompatibel bleiben; NuGet bevorzugt nicht automatisch ältere .NET-Standard-Assets, nur weil das Ziel neuer ist.

## 3. Alle dazwischenliegenden Änderungen prüfen

Lesen Sie die Kompatibilitätslisten für [.NET 9](https://learn.microsoft.com/en-us/dotnet/core/compatibility/9.0), [.NET 10](https://learn.microsoft.com/en-us/dotnet/core/compatibility/10.0) und [.NET 11](https://learn.microsoft.com/en-us/dotnet/core/compatibility/11) sowie die Hinweise Ihrer Frameworks und Provider. Die .NET-11-Liste ist ausdrücklich noch unvollständig.

- **BinaryFormatter:** Seit .NET 9 wirft die eingebaute Implementierung eine Ausnahme; die API-Typen existieren weiter. Bevorzugen Sie ein anderes Format. Der [Migrationsleitfaden](https://learn.microsoft.com/en-us/dotnet/standard/serialization/binaryformatter-migration-guide/) beschreibt auch das Lesen von NRBF ohne Instanziierung beliebiger serialisierter Typen. Die Konvertierung erfordert nicht grundsätzlich eine alte .NET-8-Anwendung.
- **Hosting:** `WebHostBuilder`, `IWebHost` und `WebHost` wurden [in .NET 10 als veraltet markiert](https://learn.microsoft.com/en-us/aspnet/core/breaking-changes/10/webhostbuilder-deprecated?view=aspnetcore-10.0). Daraus folgt nicht, dass sämtlicher Code mit `IWebHostBuilder` oder `ConfigureWebHostDefaults` entfernt wurde. Nutzen Sie für neuen Code vorzugsweise `WebApplication.CreateBuilder` und bearbeiten Sie konkrete Diagnosen.
- **EF-Abfragen:** Bei SQL Server führte EF8 JSON-Parameter für Collections ein; [EF10 verwendet standardmäßig skalare Parameter](https://learn.microsoft.com/en-us/ef/core/what-is-new/ef-core-10.0/whatsnew#improved-translation-for-parameterized-collection). Prüfen Sie SQL und Pläne mit dem echten Provider. Pauschales `ToList()` kann Arbeit in den Speicher verlagern und ist keine allgemeine Reparatur.
- **Serialisierung und Compiler:** Testen Sie reale JSON-Verträge, Datumswerte, Zahlen, Enums und Polymorphie. Untersuchen Sie konkrete Diagnosen einschließlich Span-Konvertierungen, statt anzunehmen, dass jede Span-Überladung eine Array-Überladung verdrängt.
- **Sperren:** `System.Threading.Lock` und Monitor sind beide reentrant. Ein statisch als `Lock` typisierter Ausdruck verwendet einen anderen Mechanismus als eine nach `object` gecastete Referenz. Vermischen Sie beide nicht für denselben geschützten Zustand. Ein Austausch ist keine Voraussetzung für das Retargeting.
- [**Azure Functions 4.x**](https://learn.microsoft.com/en-us/azure/azure-functions/dotnet-isolated-process-guide#supported-versions) unterstützt .NET 11 im isolierten Worker-Modell. Dafür sind `Azure.Functions.Sdk` ab 1.0.1 und ein expliziter Verweis auf `Microsoft.Azure.Functions.Worker` erforderlich. Prüfen Sie vor der Umstellung die Unterstützung für Sprache und Hostingplan.

## 4. Das bereitgestellte Artefakt prüfen

Dieses vollständige `Program.cs` stellt einen kleinen Smoke-Endpunkt bereit. Es konfiguriert weder produktive Authentifizierung noch Controller oder Datenbank:

```csharp
var builder = WebApplication.CreateBuilder(args);
var app = builder.Build();
app.MapGet("/health", () => Results.Ok(new { status = "ok" }));
app.Run();
```

```bash
dotnet restore
dotnet build -c Release --no-restore
dotnet test -c Release --no-build
dotnet publish -c Release --self-contained false
dotnet bin/Release/net11.0/publish/Smoke.dll --urls http://127.0.0.1:5080
```

Prüfen Sie die veröffentlichte Anwendung in einem zweiten Terminal. Das Beispiel enthält kein Testprojekt. Ein erfolgreiches `dotnet test` sagt daher nichts über den Endpunkt aus.

```bash
curl -i http://127.0.0.1:5080/health
```

Unter macOS arm64 mit SDK 11.0.101 und ASP.NET Core 11.0.1 antwortete der Endpunkt mit HTTP 200 und `{"status":"ok"}`. Beenden Sie den Server mit Strg+C. Für eine frameworkabhängige Bereitstellung benötigt der Host die passende Runtime. Geben Sie für eine eigenständige Bereitstellung die Ziel-RID und `--self-contained true` an und testen Sie auf dem Zielsystem.

Prüfen Sie zusätzlich Authentifizierung, Autorisierung, Lese-/Schreibverträge, Transaktionen, Hintergrundaufgaben und Rollback in Staging. Messen Sie mit einer vereinbarten Last. Bei Trimming/AOT beheben Sie konkrete Publish-Warnungen und starten das veröffentlichte Ergebnis; Annotationen machen beliebige Laufzeit-Codegenerierung nicht Native-AOT-kompatibel.

## 5. Rollback kompatibel halten

Bewahren Sie das alte Artefakt und seine Konfiguration auf. Schema, gespeicherte Daten, Nachrichten und Authentifizierungszustand bestimmen, ob beide Versionen nebeneinander funktionieren. Der erste Schreibvorgang verhindert Rollback nicht automatisch; ein SDK-Wechsel erzeugt keine Datenbankmigration. Verwenden Sie kompatible Schemaänderungen und üben Sie die Rückschaltung vor dem Wechsel.

Lokal wurde nur diese minimale Webanwendung geprüft. Eine produktive Migration, EF- oder Datenbankupdates, Azure-Bereitstellungen und Leistungsmessungen waren nicht Teil des Tests.

## Weitere Primärquellen

- [System.Threading.Lock](https://learn.microsoft.com/en-us/dotnet/api/system.threading.lock?view=net-10.0)
- [C# 14 span overload resolution](https://learn.microsoft.com/en-us/dotnet/core/compatibility/core-libraries/10.0/csharp-overload-resolution)
- [.NET application publishing](https://learn.microsoft.com/en-us/dotnet/core/deploying/)
