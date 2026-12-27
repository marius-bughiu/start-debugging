---
title: "Fix: The SSL connection could not be established mit HttpClient"
description: "So grenzen Sie TLS-Fehler bei HttpClient ein, prüfen URL und Zertifikat und behalten die HTTPS-Prüfungen der Plattform bei."
pubDate: 2026-06-13
updatedDate: 2026-12-27
template: error-page
tags:
  - "errors"
  - "dotnet"
  - "httpclient"
lang: "de"
translationOf: "2026/06/fix-the-ssl-connection-could-not-be-established-with-httpclient"
translatedBy: "claude"
translationDate: 2026-06-13
---

**Lassen Sie die HTTPS-Prüfungen der Plattform aktiviert.** So prüft der Client die Identität des Servers. Vergleichen Sie die URL zuerst mit der dokumentierten HTTPS-Adresse des Dienstes. Stimmt die Adresse, helfen die Fehlerdetails dem Betreiber, Probleme mit dem Zertifikat, der Zertifikatskette oder der Serverkonfiguration einzugrenzen.

## Der Fehler im Kontext

`HttpRequestException: The SSL connection could not be established, see inner exception.`

Ab .NET 8 können Sie an `HttpRequestException.HttpRequestError` erkennen, in welcher Phase der Fehler aufgetreten ist. `SecureConnectionError` bedeutet, dass der TLS-Handshake fehlgeschlagen ist. Die Ursache bleibt zunächst offen.

Sehen Sie sich `InnerException` lokal im Debugger an. Eine `AuthenticationException` kann weitere Hinweise liefern. Der Wortlaut hängt von der Plattform ab. Werten Sie den Meldungstext daher nicht programmgesteuert aus. Auch eine Liste der Zertifikatsfehler kann fehlen.

## Warum das passiert

Wenn in der Diagnose `SslPolicyErrors` aufgeführt sind, beachten Sie **alle gesetzten Flags**. Ein Zertifikat kann etwa für einen anderen Host ausgestellt sein, während zugleich ein Zwischenzertifikat in der Kette abgelaufen ist.

- `RemoteCertificateNameMismatch` bedeutet, dass das Zertifikat nicht zum angeforderten Host passt. Auch die Kette kann Fehler aufweisen.
- `RemoteCertificateChainErrors` zeigt an, dass die Kettenprüfung mindestens ein Problem ergeben hat. Möglich sind etwa ein abgelaufenes Zertifikat, ein fehlendes Zwischenzertifikat oder eine nicht vertrauenswürdige Stammzertifizierungsstelle.
- `RemoteCertificateNotAvailable` bedeutet, dass für die Prüfung kein Zertifikat der Gegenstelle vorlag. Daraus allein lässt sich nicht auf einen falschen Port schließen.

## Minimale Reproduktion

Dieses Konsolenbeispiel für .NET 8 oder höher simuliert die Ausnahme im Arbeitsspeicher. Es gibt auch ohne innere Ausnahme `True` aus. Ersetzen Sie im Konstruktor `SecureConnectionError` durch `NameResolutionError`, erhalten Sie `False`. So testen Sie die Einordnung des Fehlers, ohne eine Verbindung aufzubauen.

```csharp
using System;
using System.Net.Http;

var error = new HttpRequestException(
    HttpRequestError.SecureConnectionError);

Console.WriteLine(IsTlsFailure(error));

static bool IsTlsFailure(
    HttpRequestException ex) =>
    ex.HttpRequestError ==
    HttpRequestError.SecureConnectionError;
```

## Der Fix im Detail

### Dienstadresse und Zertifikat prüfen

Vergleichen Sie Schema, Host und Port mit der Dokumentation des Dienstes. Korrigieren Sie Tippfehler oder einen versehentlich verwendeten Alias in der URL. Leiten Sie die Anfrage nicht an einen anderen Host um, nur weil sein Name im Zertifikat steht.

Stimmt die Adresse, bitten Sie den Betreiber zu prüfen, welches Zertifikat der Server oder der Reverseproxy für diesen Host auswählt. Lassen Sie das Zertifikat bei Bedarf neu ausstellen. Die Erweiterung „Subject Alternative Name“ (SAN) sollte den vorgesehenen DNS-Namen enthalten. Für den Zugriff per IP-Adresse sollte es einen SAN-Eintrag vom Typ IP für diese Adresse geben.

### Zertifikatskette und HTTPS-Konfiguration prüfen

Prüfen Sie bei Kettenfehlern die Systemzeit. Bitten Sie den Betreiber, die Gültigkeitszeiträume zu prüfen, abgelaufene Serverzertifikate zu erneuern und fehlende Zwischenzertifikate vom Server mitsenden zu lassen. Bei einer privaten Zertifizierungsstelle oder einem verwalteten Container sollte das zuständige IT-Team die Vertrauensrichtlinien der Umgebung prüfen.

War kein Zertifikat verfügbar, sollte der Betreiber prüfen, ob der vorgesehene Port HTTPS anbietet und dem HTTPS-Endpunkt ein Zertifikat zugewiesen ist. Fehlen Angaben zu den Flags, bitten Sie ihn, die Serverprotokolle zum Fehlerzeitpunkt zu prüfen. Unvereinbare TLS-Versionen oder Verschlüsselungsverfahren sind nur eine mögliche Ursache. Überlassen Sie die Aushandlung der Plattform.

### Lokale Entwicklung mit ASP.NET Core

Mit `dotnet dev-certs https --check` prüfen Sie für Ihre lokale Anwendung, ob für den aktuellen Benutzer ein gültiges Entwicklungszertifikat vorliegt. Der Befehl erzeugt kein Zertifikat und ändert keine Vertrauenseinstellungen. Auch bei erfolgreicher Prüfung bleibt offen, ob der Client dem Zertifikat vertraut und die Anwendung es tatsächlich ausliefert. Prüfen Sie die HTTPS-Konfiguration der Anwendung. Fehlt das Zertifikat oder ist es ungültig, folgen Sie der Einrichtungsanleitung Ihres Teams.

### Vertrauliche Daten aus der Diagnose heraushalten

Verwenden Sie `IsTlsFailure` mit Ihrem vorhandenen `HttpClient`. Diese Methode setzt die üblichen Importe eines Konsolenprojekts voraus, protokolliert nur eine feste Fehlerkategorie und löst die ursprüngliche Ausnahme erneut aus. Der aufrufende Code gibt die zurückgegebene Antwort mit `Dispose` frei.

```csharp
static async Task<HttpResponseMessage> SendAsync(
    HttpClient client,
    HttpRequestMessage request,
    CancellationToken token)
{
    try
    {
        return await client.SendAsync(
            request, token);
    }
    catch (HttpRequestException ex)
        when (IsTlsFailure(ex))
    {
        Console.Error.WriteLine(
            "SecureConnectionError");
        throw;
    }
}
```

Prüfen Sie auch die Protokollierung im aufrufenden Code. Übernehmen Sie weder vollständige Ausnahmen noch URLs, Abfrageparameter, Header, Zugangsdaten oder Anfrageinhalte in Protokolle oder Supporttickets. Teilen Sie dem IT-Team zunächst nur den Fehlerzeitpunkt, die Version der Laufzeitumgebung, das Betriebssystem und die Fehlerkategorie mit.

## Fallstricke und Varianten

- **Im Browser klappt es, im Container nicht?** Konfiguration und verfügbare Zwischenzertifikate können abweichen. Ein erfolgreicher Aufruf im Browser sagt nichts über das Vertrauen im Container aus.
- **Sie sehen eine `OperationCanceledException`?** Prüfen Sie getrennt, ob der Aufrufer die Anfrage abgebrochen hat oder das Zeitlimit erreicht wurde. Beides allein belegt keinen Zertifikatsfehler.

## Verwandte Lektüre

- [Zeitüberschreitungen und Abbrüche bei HttpClient](/de/2026/05/fix-taskcanceledexception-a-task-was-canceled-httpclient/)
- [HttpClient, HttpClientFactory und Refit im Vergleich](/de/2026/05/httpclient-vs-httpclientfactory-vs-refit/)
- [HttpClient mit einem simulierten Handler testen](/de/2026/04/how-to-unit-test-code-that-uses-httpclient/)
- [Globale Ausnahmebehandlung in ASP.NET Core 11](/de/2026/04/how-to-add-a-global-exception-filter-in-aspnetcore-11/)

## Quellen

Microsoft Learn

- [`SslPolicyErrors`](https://learn.microsoft.com/en-us/dotnet/api/system.net.security.sslpolicyerrors) · [`X509ChainStatusFlags`](https://learn.microsoft.com/en-us/dotnet/api/system.security.cryptography.x509certificates.x509chainstatusflags)
- [CA5359 zur Zertifikatsprüfung](https://learn.microsoft.com/en-us/dotnet/fundamentals/code-analysis/quality-rules/ca5359) · [Empfehlungen für TLS](https://learn.microsoft.com/en-us/dotnet/core/extensions/sslstream-best-practices)
- [`HttpRequestError`](https://learn.microsoft.com/en-us/dotnet/api/system.net.http.httprequesterror) · [Konstruktoren von `HttpRequestException`](https://learn.microsoft.com/en-us/dotnet/api/system.net.http.httprequestexception.-ctor) · [`HttpClient.SendAsync`](https://learn.microsoft.com/en-us/dotnet/api/system.net.http.httpclient.sendasync)
- [Authentifizierungsfehler bei `SslStream`](https://learn.microsoft.com/en-us/dotnet/core/extensions/sslstream-troubleshooting) · [Zertifikatsnamen für IP-Adressen](https://learn.microsoft.com/en-us/dotnet/standard/security/cross-platform-cryptography)
- [Optionen für `dotnet dev-certs`](https://learn.microsoft.com/en-us/dotnet/core/tools/dotnet-dev-certs) · [Vertrauliche Daten in Protokollen](https://learn.microsoft.com/en-us/dotnet/core/extensions/data-redaction)
