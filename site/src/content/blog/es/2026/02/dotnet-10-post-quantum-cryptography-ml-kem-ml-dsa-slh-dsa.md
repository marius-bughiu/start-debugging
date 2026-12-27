---
title: "Criptografía post-cuántica en .NET 10: ML-KEM, ML-DSA y SLH-DSA"
description: ".NET 10 añade soporte nativo para los algoritmos de criptografía post-cuántica ML-KEM, ML-DSA y SLH-DSA, preparando tus aplicaciones para un futuro resistente a la computación cuántica."
pubDate: 2026-02-08
tags:
  - "dotnet-10"
  - "cryptography"
  - "security"
  - "post-quantum"
lang: "es"
translationOf: "2026/02/dotnet-10-post-quantum-cryptography-ml-kem-ml-dsa-slh-dsa"
translatedBy: "claude"
translationDate: 2026-04-29
---

Las computadoras cuánticas amenazan con romper la criptografía RSA y de curva elíptica. .NET 10 responde añadiendo soporte nativo para tres algoritmos post-cuánticos estandarizados por NIST: ML-KEM (FIPS 203), ML-DSA (FIPS 204) y SLH-DSA (FIPS 205).

## Por qué la criptografía post-cuántica importa ahora

Los algoritmos asimétricos actuales como RSA-2048 y ECDSA dependen de problemas matemáticos que las computadoras cuánticas pueden resolver eficientemente. Aunque las computadoras cuánticas a gran escala todavía no existen, los ataques de tipo "harvest now, decrypt later" significan que los datos sensibles cifrados hoy podrían quedar expuestos en el futuro. NIST finalizó sus primeros estándares post-cuánticos en agosto de 2024, y .NET 10 los implementa.

## ML-KEM para encapsulación de claves

ML-KEM (Module-Lattice-Based Key-Encapsulation Mechanism) reemplaza protocolos de intercambio de claves como ECDH. Úsalo para establecer secretos compartidos:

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

ML-KEM viene en tres conjuntos de parámetros: MLKem512, MLKem768 y MLKem1024.

## ML-DSA para firmas digitales

ML-DSA (Module-Lattice-Based Digital Signature Algorithm) es el reemplazo post-cuántico para las firmas RSA y ECDSA:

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

Los conjuntos de parámetros de ML-DSA incluyen MLDsa44, MLDsa65 y MLDsa87.

## SLH-DSA para seguridad a largo plazo

SLH-DSA (Stateless Hash-Based Digital Signature Algorithm) es una alternativa conservadora a ML-DSA. Produce firmas más grandes pero depende solo de la seguridad de la función hash, lo que lo hace adecuado para escenarios que requieren máxima confianza:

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

En .NET 10, `SlhDsa` y `SlhDsaAlgorithm` son experimentales. Las directivas `#pragma` suprimen el diagnóstico [`SYSLIB5006`](https://learn.microsoft.com/en-us/dotnet/fundamentals/syslib-diagnostics/experimental-overview) solo en este ejemplo.

Las variantes "f" (fast) priorizan la velocidad de firma; las variantes "s" (small) minimizan el tamaño de la firma.

## Requisitos de plataforma

Comprueba la propiedad `IsSupported` de cada tipo antes de llamar a `GenerateKey`. Si la plataforma no admite el algoritmo, `GenerateKey` lanza una excepción `PlatformNotSupportedException`.

- Linux con OpenSSL 3.5.0 o posterior admite los tres ejemplos.
- Las versiones más recientes de Windows 11 Insider admiten ML-KEM y ML-DSA. SLH-DSA no está disponible en Windows.
- macOS no admite estas API integradas de .NET 10.

## Enfoques híbridos

Cada ejemplo muestra una API de .NET por separado. Para un despliegue híbrido, usa una implementación con mantenimiento activo de un protocolo que especifique cómo combinar los algoritmos y autenticar a los participantes.

Consulta las [tablas de compatibilidad de Microsoft Learn](https://learn.microsoft.com/en-us/dotnet/standard/security/cross-platform-cryptography#post-quantum-cryptography) para cada algoritmo.
