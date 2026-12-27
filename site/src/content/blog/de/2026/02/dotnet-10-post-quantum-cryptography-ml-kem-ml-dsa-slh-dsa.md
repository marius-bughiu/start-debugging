---
title: "Post-Quanten-Kryptografie in .NET 10: ML-KEM, ML-DSA und SLH-DSA"
description: ".NET 10 ergänzt native Unterstützung für die Post-Quanten-Algorithmen ML-KEM, ML-DSA und SLH-DSA und bereitet Ihre Anwendungen so auf eine quantenresistente Zukunft vor."
pubDate: 2026-02-08
tags:
  - "dotnet-10"
  - "cryptography"
  - "security"
  - "post-quantum"
lang: "de"
translationOf: "2026/02/dotnet-10-post-quantum-cryptography-ml-kem-ml-dsa-slh-dsa"
translatedBy: "claude"
translationDate: 2026-04-29
---

Quantencomputer drohen, RSA und elliptische-Kurven-Kryptografie zu brechen. .NET 10 antwortet darauf mit nativer Unterstützung für drei vom NIST standardisierte Post-Quanten-Algorithmen: ML-KEM (FIPS 203), ML-DSA (FIPS 204) und SLH-DSA (FIPS 205).

## Warum Post-Quanten-Kryptografie jetzt zählt

Aktuelle asymmetrische Algorithmen wie RSA-2048 und ECDSA stützen sich auf mathematische Probleme, die Quantencomputer effizient lösen können. Großmaßstäbliche Quantencomputer existieren noch nicht, doch "Harvest-now-decrypt-later"-Angriffe bedeuten, dass heute verschlüsselte sensible Daten in Zukunft offengelegt werden könnten. NIST hat seine ersten Post-Quanten-Standards im August 2024 finalisiert, und .NET 10 setzt sie um.

## ML-KEM für Schlüsselkapselung

ML-KEM (Module-Lattice-Based Key-Encapsulation Mechanism) ersetzt Schlüsselaustauschprotokolle wie ECDH. Verwenden Sie es, um gemeinsame Geheimnisse zu etablieren:

```csharp
using System;
using System.Security.Cryptography;

if (!MLKem.IsSupported)
{
    Console.Error.WriteLine("ML-KEM is not supported on this platform.");
    return;
}

// Generate a key pair
var algorithm = MLKemAlgorithm.MLKem768;
using var mlKem = MLKem.GenerateKey(algorithm);

// Export the public key for the other party
byte[] publicKey = mlKem.ExportEncapsulationKey();

// Other party encapsulates a shared secret
using var sender = MLKem.ImportEncapsulationKey(algorithm, publicKey);
sender.Encapsulate(out byte[] ciphertext, out byte[] sharedSecret);

// Original party decapsulates to get the same shared secret
byte[] decapsulatedSecret = mlKem.Decapsulate(ciphertext);

// sharedSecret and decapsulatedSecret are identical
```

ML-KEM gibt es in drei Parametersätzen: MLKem512, MLKem768 und MLKem1024.

## ML-DSA für digitale Signaturen

ML-DSA (Module-Lattice-Based Digital Signature Algorithm) ist der Post-Quanten-Ersatz für RSA- und ECDSA-Signaturen:

```csharp
using System;
using System.Security.Cryptography;

if (!MLDsa.IsSupported)
{
    Console.Error.WriteLine("ML-DSA is not supported on this platform.");
    return;
}

byte[] data = "Sign this message"u8.ToArray();

// Generate a key pair
using var mlDsa = MLDsa.GenerateKey(MLDsaAlgorithm.MLDsa65);

// Sign data
byte[] signature = mlDsa.SignData(data);

// Verify signature
bool isValid = mlDsa.VerifyData(data, signature);
```

Zu den ML-DSA-Parametersätzen gehören MLDsa44, MLDsa65 und MLDsa87.

## SLH-DSA für langfristige Sicherheit

SLH-DSA (Stateless Hash-Based Digital Signature Algorithm) ist eine konservative Alternative zu ML-DSA. Es erzeugt größere Signaturen, stützt sich aber ausschließlich auf die Sicherheit von Hashfunktionen, wodurch es sich für Szenarien eignet, die maximales Vertrauen erfordern:

```csharp
using System;
using System.Security.Cryptography;

#pragma warning disable SYSLIB5006
if (!SlhDsa.IsSupported)
{
    Console.Error.WriteLine("SLH-DSA is not supported on this platform.");
    return;
}

byte[] data = "Critical document"u8.ToArray();

using var slhDsa = SlhDsa.GenerateKey(SlhDsaAlgorithm.SlhDsaSha2_128f);
byte[] signature = slhDsa.SignData(data);
bool isValid = slhDsa.VerifyData(data, signature);
#pragma warning restore SYSLIB5006
```

In .NET 10 sind `SlhDsa` und `SlhDsaAlgorithm` experimentell. Die `#pragma`-Direktiven unterdrücken [`SYSLIB5006`](https://learn.microsoft.com/en-us/dotnet/fundamentals/syslib-diagnostics/experimental-overview) nur für dieses Beispiel.

Die "f"-Varianten (fast) priorisieren Signiergeschwindigkeit; die "s"-Varianten (small) minimieren die Signaturgröße.

## Plattformanforderungen

Prüfen Sie vor dem Aufruf von `GenerateKey` die Eigenschaft `IsSupported` des jeweiligen Typs. Fehlt die Plattformunterstützung, löst `GenerateKey` eine `PlatformNotSupportedException` aus.

- Linux mit OpenSSL 3.5.0 oder höher unterstützt alle drei Beispiele.
- Die neuesten Insider-Builds von Windows 11 unterstützen ML-KEM und ML-DSA. SLH-DSA ist unter Windows nicht verfügbar.
- macOS unterstützt diese integrierten APIs von .NET 10 nicht.

## Hybride Ansätze

Jedes Beispiel zeigt eine einzelne .NET-API. Verwenden Sie für hybride Verfahren eine gepflegte Implementierung eines Protokolls, das die Kombination der Algorithmen und die Authentifizierung der Teilnehmer festlegt.

Die [Tabellen auf Microsoft Learn](https://learn.microsoft.com/en-us/dotnet/standard/security/cross-platform-cryptography#post-quantum-cryptography) zeigen die Plattformunterstützung für jeden Algorithmus.
