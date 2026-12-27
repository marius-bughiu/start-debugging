---
title: ".NET 10 Post-Quantum Cryptography: ML-KEM, ML-DSA, and SLH-DSA"
description: ".NET 10 adds native support for post-quantum cryptography algorithms ML-KEM, ML-DSA, and SLH-DSA, preparing your applications for a quantum-resistant future."
pubDate: 2026-02-08
tags:
  - "dotnet-10"
  - "cryptography"
  - "security"
  - "post-quantum"
---

Quantum computers threaten to break RSA and elliptic curve cryptography. .NET 10 responds by adding native support for three NIST-standardized post-quantum algorithms: ML-KEM (FIPS 203), ML-DSA (FIPS 204), and SLH-DSA (FIPS 205).

## Why Post-Quantum Cryptography Matters Now

Current asymmetric algorithms like RSA-2048 and ECDSA rely on mathematical problems that quantum computers can solve efficiently. While large-scale quantum computers don't exist yet, "harvest now, decrypt later" attacks mean sensitive data encrypted today could be exposed in the future. NIST finalized its first post-quantum standards in August 2024, and .NET 10 implements them.

## ML-KEM for Key Encapsulation

ML-KEM (Module-Lattice-Based Key-Encapsulation Mechanism) replaces key exchange protocols like ECDH. Use it to establish shared secrets:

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

ML-KEM comes in three parameter sets: MLKem512, MLKem768, and MLKem1024.

## ML-DSA for Digital Signatures

ML-DSA (Module-Lattice-Based Digital Signature Algorithm) is the post-quantum replacement for RSA and ECDSA signatures:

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

ML-DSA parameter sets include MLDsa44, MLDsa65, and MLDsa87.

## SLH-DSA for Long-Term Security

SLH-DSA (Stateless Hash-Based Digital Signature Algorithm) is a conservative alternative to ML-DSA. It produces larger signatures but relies only on hash function security, making it suitable for scenarios requiring maximum confidence:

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

In .NET 10, `SlhDsa` and `SlhDsaAlgorithm` are experimental. The `#pragma` directives suppress [`SYSLIB5006`](https://learn.microsoft.com/en-us/dotnet/fundamentals/syslib-diagnostics/experimental-overview) only for this example.

The "f" variants (fast) prioritize signing speed; "s" variants (small) minimize signature size.

## Platform Requirements

Check `IsSupported` on each type before calling `GenerateKey`. If the platform lacks support, `GenerateKey` throws `PlatformNotSupportedException`.

- Linux with OpenSSL 3.5.0 or later supports all three examples.
- The latest Windows 11 Insider builds support ML-KEM and ML-DSA. SLH-DSA is unavailable on Windows.
- macOS does not support these built-in .NET 10 APIs.

## Hybrid Approaches

Each example demonstrates one .NET API in isolation. For hybrid deployments, use a maintained implementation of a protocol that specifies how to combine the algorithms and authenticate the participants.

See [Microsoft Learn’s platform support tables](https://learn.microsoft.com/en-us/dotnet/standard/security/cross-platform-cryptography#post-quantum-cryptography) for each algorithm.
