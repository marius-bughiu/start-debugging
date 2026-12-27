---
title: "Lösung: The antiforgery token could not be decrypted in ASP.NET Core"
description: "Prüfen Sie Schlüsselring und Anwendungsnamen, wenn ASP.NET Core ein Antiforgery-Token ablehnt. Lassen Sie die Formularvalidierung aktiviert."
pubDate: 2026-06-12
template: error-page
tags:
  - "errors"
  - "aspnetcore"
  - "dotnet"
  - "dotnet-11"
lang: "de"
translationOf: "2026/06/fix-the-antiforgery-token-could-not-be-decrypted-in-aspnetcore"
translatedBy: "claude"
translationDate: 2026-06-12
---

ASP.NET Core meldet `The antiforgery token could not be decrypted`, wenn Data Protection das Token nicht lesen kann. Tritt der Fehler nach einer Bereitstellung auf, prüfen Sie, ob die Instanz, die den POST verarbeitet, noch denselben Schlüssel und Anwendungsnamen verwenden kann wie beim Ausstellen des Tokens.

Das Beispiel gilt für ASP.NET Core 10 und 11.

## Der Fehler im Kontext

Nach einer Bereitstellung, einer horizontalen Skalierung oder dem Ersetzen eines Containers kann bei einem POST folgende Ausnahme im Serverprotokoll erscheinen.

```
Microsoft.AspNetCore.Antiforgery.AntiforgeryValidationException: The antiforgery token could not be decrypted.
 ---> System.Security.Cryptography.CryptographicException: The key {0cf0e637-...} was not found in the key ring.
   at Microsoft.AspNetCore.DataProtection.KeyManagement.KeyRingBasedDataProtector.UnprotectCore(...)
   at Microsoft.AspNetCore.Antiforgery.DefaultAntiforgeryTokenSerializer.Deserialize(String serializedToken)
```

`The key {guid} was not found in the key ring` bedeutet, dass der Schlüssel für diese Instanz nicht verfügbar ist. `The payload was invalid` kann auf abweichende Anwendungsnamen oder beschädigte Daten hinweisen. Beide Meldungen gehören nicht in die Antwort.

## Warum das passiert

Data Protection verschlüsselt Antiforgery-Token und prüft ihre Integrität. Mehrere Änderungen können verhindern, dass sich ein älteres Token noch lesen lässt.

- **Der Speicher hat sich geändert.** Die Standardeinstellungen hängen vom Host ab. Dauerhaft gespeicherte Schlüssel können einen Neustart überstehen. Schlüssel im Arbeitsspeicher gehen beim Prozessende verloren, lokale Dateien beim Ersetzen des Containers, wenn sie in dessen beschreibbarer Schicht liegen.
- **Sie haben horizontal skaliert.** Ein von Instanz A ausgestelltes Token landet bei Instanz B, deren Ring den Schlüssel von A nicht enthält.
- **Die Identität hat sich geändert.** Einem neuen Dienstkonto fehlt möglicherweise der Zugriff auf den Speicher oder das Zertifikat zum Schutz der Schlüssel.
- **Der Anwendungsname hat sich geändert.** Standardmäßig kann der Pfad des Inhaltsstammverzeichnisses die Anwendung identifizieren. Ein Umzug kann diese Kennung ändern.

Die [Standardlebensdauer eines Schlüssels](https://learn.microsoft.com/en-us/aspnet/core/security/data-protection/implementation/key-management?view=aspnetcore-11.0) beträgt 90 Tage. Das betrifft die Rotation. Formulare laufen dadurch nach 90 Tagen nicht automatisch ab. Ein abgelaufener Schlüssel kann ältere Token weiterhin entschlüsseln, solange er verfügbar, lesbar und nicht widerrufen ist.

## Minimale Reproduktion

Ersetzen Sie `Program.cs` in einem mit `dotnet new web` erstellten Projekt. Diese lokale Demo hält Schlüssel ausdrücklich nur im Arbeitsspeicher, damit Sie einen Neustart testen können. Verwenden Sie nur Testdaten.

```csharp
using System.Text.Encodings.Web;
using Microsoft.AspNetCore.Antiforgery;
using Microsoft.AspNetCore.DataProtection;

var builder = WebApplication.CreateBuilder(args);
builder.Services.AddAntiforgery();
// Local demo only. A restart invalidates old forms.
builder.Services.AddDataProtection()
    .UseEphemeralDataProtectionProvider();
var app = builder.Build();

app.MapGet("/", (HttpContext ctx, IAntiforgery af) =>
{
    var tokens = af.GetAndStoreTokens(ctx);
    var name = HtmlEncoder.Default.Encode(tokens.FormFieldName);
    var value = HtmlEncoder.Default.Encode(tokens.RequestToken!);
    return Results.Content($"""
        <form action="/submit" method="post">
          <input type="hidden" name="{name}" value="{value}">
          <label>Message <input name="message" required></label>
          <button type="submit">Submit</button>
        </form>
        """, "text/html");
});

app.MapPost("/submit", async (HttpContext ctx, IAntiforgery af) =>
{
    if (!ctx.Request.HasFormContentType)
        return Results.BadRequest();

    try
    {
        await af.ValidateRequestAsync(ctx);
    }
    catch (AntiforgeryValidationException)
    {
        return Results.BadRequest();
    }

    var form = await ctx.Request.ReadFormAsync();
    if (string.IsNullOrWhiteSpace(form["message"]))
        return Results.BadRequest();

    return Results.Text("OK");
});

app.Run();
```

Starten Sie `dotnet run --no-launch-profile -- --urls http://127.0.0.1:5000` und öffnen Sie `/`. `GetAndStoreTokens` setzt bei Bedarf das Cookie. Das Formular enthält das HTML-kodierte Anforderungstoken. Senden Sie eine Nachricht, erhalten Sie `200 OK`. Fehlt das versteckte Feld, liefert derselbe POST eine allgemeine Antwort mit Status `400`. Der Handler prüft das Tokenpaar, bevor er die Nachricht verarbeitet.

Lassen Sie ein neues Formular geöffnet, starten Sie die Demo unter derselben Adresse neu und senden Sie das Formular ab. Die Prüfung schlägt jetzt fehl. Laden Sie die Seite neu, um ein frisches Formular zu erhalten.

## Die Lösung im Detail

Ersetzen Sie für den Betrieb die flüchtige Registrierung der Demo vor `builder.Build()` durch eine der folgenden Optionen. Nur vertrauenswürdige Replikate derselben Anwendung in derselben Umgebung dürfen einen dauerhaften Schlüsselring gemeinsam nutzen. Rufen Sie `SetApplicationName` auf allen diesen Replikaten ausdrücklich mit demselben stabilen Namen auf.

Beschränken Sie den Lese- und Schreibzugriff auf die Anwendung. Ein explizit gewählter Speicher ersetzt die Standardrichtlinie. Konfigurieren Sie daher die Verschlüsselung ruhender Schlüssel ausdrücklich. In den Ausschnitten ist `certificate` ein sicher bereitgestelltes RSA-Zertifikat vom Typ `X509Certificate2`. Jedes Replikat benötigt zum Lesen des Schlüsselrings Zugriff auf den privaten Schlüssel.

### 1. Dateifreigabe (UNC oder eingehängtes Volume): am einfachsten für VMs und Bare Metal

```csharp
// .NET 11, ASP.NET Core 11
builder.Services.AddDataProtection()
    .PersistKeysToFileSystem(new DirectoryInfo(@"\\fileserver\dpkeys\myapp"))
    .ProtectKeysWithCertificate(certificate)
    .SetApplicationName("MyApp");
```

In Kubernetes hängen Sie ein gemeinsames `PersistentVolume` (ReadWriteMany) ein und richten `PersistKeysToFileSystem` auf den Einhängepfad. Die Schlüssel überleben dann jeden einzelnen Pod. Dies ist die reibungsärmste Lösung, wenn Sie bereits gemeinsamen Speicher haben.

### 2. Datenbank über EF Core: keine zusätzliche Infrastruktur, wenn Sie bereits eine Datenbank haben

Fügen Sie das Paket [`Microsoft.AspNetCore.DataProtection.EntityFrameworkCore`](https://www.nuget.org/packages/Microsoft.AspNetCore.DataProtection.EntityFrameworkCore/) und einen Kontext hinzu, der `IDataProtectionKeyContext` implementiert:

```csharp
// .NET 11, EF Core 11
public class KeysDbContext : DbContext, IDataProtectionKeyContext
{
    public KeysDbContext(DbContextOptions<KeysDbContext> options) : base(options) { }
    public DbSet<DataProtectionKey> DataProtectionKeys => Set<DataProtectionKey>();
}
```

```csharp
// Program.cs
builder.Services.AddDbContext<KeysDbContext>(o =>
    o.UseSqlServer(builder.Configuration.GetConnectionString("Keys")));

builder.Services.AddDataProtection()
    .PersistKeysToDbContext<KeysDbContext>()
    .ProtectKeysWithCertificate(certificate)
    .SetApplicationName("MyApp");
```

Die Anwendung benötigt Zugriff auf die Tabelle `DataProtectionKeys`. Das Beispiel verwendet den SQL Server-Anbieter für EF Core.

### 3. Azure Blob Storage: die saubere Wahl für App Service und Azure Container Apps

Fügen Sie [`Azure.Extensions.AspNetCore.DataProtection.Blobs`](https://www.nuget.org/packages/Azure.Extensions.AspNetCore.DataProtection.Blobs) hinzu. Verwenden Sie eine verwaltete Identität statt einer Verbindungszeichenfolge:

```csharp
// .NET 11, ASP.NET Core 11
var credential = new ManagedIdentityCredential(ManagedIdentityId.SystemAssigned);
builder.Services.AddDataProtection()
    .PersistKeysToAzureBlobStorage(blobUri, credential)
    .ProtectKeysWithAzureKeyVault(keyUri, credential)
    .SetApplicationName("MyApp");
```

Fügen Sie [`Azure.Extensions.AspNetCore.DataProtection.Keys`](https://www.nuget.org/packages/Azure.Extensions.AspNetCore.DataProtection.Keys) und `Azure.Identity` hinzu. Geben Sie die Blob-URI (`blobUri`) und eine Schlüssel-URI aus Key Vault ohne Versionsangabe (`keyUri`) an. Bewahren Sie die Versionen auf, die zum Lesen vorhandener Schlüssel erforderlich sind.

### 4. Redis mit Persistenz

Verwenden Sie `Microsoft.AspNetCore.DataProtection.StackExchangeRedis` mit dauerhafter Speicherung. Schützen Sie den Schlüsselring vor Verdrängung und Ablauf. Ein flüchtiger Cache kann den Ring verlieren.

```csharp
// .NET 11, ASP.NET Core 11
var redis = ConnectionMultiplexer.Connect(builder.Configuration.GetConnectionString("Redis")!);
builder.Services.AddDataProtection()
    .PersistKeysToStackExchangeRedis(redis, "DataProtection-Keys")
    .ProtectKeysWithCertificate(certificate)
    .SetApplicationName("MyApp");
```

## Fallstricke und Varianten

**Bereitstellungsslots.** Verwenden Sie für Produktion und Staging getrennte Schlüssel, Anmeldeinformationen und Anwendungsnamen. Geben Sie Geheimnisse nie über Vertrauensgrenzen hinweg weiter. Unterschiedliche Anwendungsnamen allein sichern keinen gemeinsamen Speicher ab.

**Nach der Bereitstellung.** Behalten Sie den bisherigen Speicher, den Zugriff auf den ursprünglichen Schutzmechanismus und den tatsächlich verwendeten Anwendungsnamen bei. Ein neuer Ring mit demselben Namen kann alte Token nicht entschlüsseln.

**Lassen Sie die Antiforgery-Prüfung aktiviert.** Antworten Sie bei ungültigen Anfragen mit einem allgemeinen Status `400` und bitten Sie um erneutes Laden des Formulars. Geben Sie keine Ausnahmedetails zurück und protokollieren Sie keine Token.

## Verwandte Lektüre

- [.NET 10.0.7 erscheint außer der Reihe, um CVE-2026-40372 in ASP.NET Core Data Protection zu beheben](/de/2026/04/dotnet-10-0-7-oob-cve-2026-40372-dataprotection/) behandelt einen HMAC-Validierungsfehler im selben Stack und warum Sie Ihren Schlüsselring gepatcht haben wollen.
- [Refresh-Token in ASP.NET Core Identity implementieren](/de/2026/04/how-to-implement-refresh-tokens-in-aspnetcore-identity/) stützt sich für dieselbe Verschlüsselungspipeline auf Data Protection.
- [Blazor-Formulare mit statischem SSR erhalten clientseitige Validierung in .NET 11 Preview 5](/de/2026/06/blazor-static-ssr-client-side-validation-dotnet-11-preview-5/) ist der Ort, an dem Antiforgery-Token in statisch gerenderten Blazor-Formularen auftauchen.
- [Zustand über die statisch-zu-interaktiv-Renderinggrenze von Blazor in .NET 11 hinweg persistieren](/de/2026/06/how-to-persist-state-across-the-blazor-static-to-interactive-render-boundary-in-dotnet-11/) behandelt die verwandte Klasse von „Zustand über eine Grenze verloren"-Fehlern.

## Quellen

- [Antiforgery in ASP.NET Core](https://learn.microsoft.com/en-us/aspnet/core/security/anti-request-forgery?view=aspnetcore-11.0)
- [Configure ASP.NET Core Data Protection](https://learn.microsoft.com/en-us/aspnet/core/security/data-protection/configuration/overview?view=aspnetcore-11.0) - die genauen APIs `PersistKeysTo*`, `ProtectKeysWith*` und `SetApplicationName` sowie die Paketnamen.
- [Key storage providers in ASP.NET Core](https://learn.microsoft.com/en-us/aspnet/core/security/data-protection/implementation/key-storage-providers?view=aspnetcore-11.0) - Anbieter für Dateisystem, Azure Blob, Redis und EF Core.
- [Data Protection key management and lifetime](https://learn.microsoft.com/en-us/aspnet/core/security/data-protection/configuration/default-settings?view=aspnetcore-11.0) - Standard-Lebensdauer von 90 Tagen und Standard-Speicherorte.
- [dotnet/aspnetcore #47185: The antiforgery token could not be decrypted](https://github.com/dotnet/aspnetcore/issues/47185) - reale Meldungen und Hinweise der Maintainer.
