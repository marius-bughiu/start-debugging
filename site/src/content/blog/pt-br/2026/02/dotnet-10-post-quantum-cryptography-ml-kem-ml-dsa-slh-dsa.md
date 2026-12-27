---
title: "Criptografia pós-quântica no .NET 10: ML-KEM, ML-DSA e SLH-DSA"
description: "O .NET 10 adiciona suporte nativo aos algoritmos de criptografia pós-quântica ML-KEM, ML-DSA e SLH-DSA, preparando suas aplicações para um futuro resistente a computadores quânticos."
pubDate: 2026-02-08
tags:
  - "dotnet-10"
  - "cryptography"
  - "security"
  - "post-quantum"
lang: "pt-br"
translationOf: "2026/02/dotnet-10-post-quantum-cryptography-ml-kem-ml-dsa-slh-dsa"
translatedBy: "claude"
translationDate: 2026-04-29
---

Computadores quânticos ameaçam quebrar a criptografia RSA e a de curvas elípticas. O .NET 10 responde adicionando suporte nativo a três algoritmos pós-quânticos padronizados pelo NIST: ML-KEM (FIPS 203), ML-DSA (FIPS 204) e SLH-DSA (FIPS 205).

## Por que a criptografia pós-quântica importa agora

Algoritmos assimétricos atuais como RSA-2048 e ECDSA dependem de problemas matemáticos que computadores quânticos conseguem resolver de forma eficiente. Embora computadores quânticos em larga escala ainda não existam, ataques do tipo "colete agora, decifre depois" significam que dados sensíveis criptografados hoje podem ser expostos no futuro. O NIST finalizou seus primeiros padrões pós-quânticos em agosto de 2024, e o .NET 10 os implementa.

## ML-KEM para encapsulamento de chaves

ML-KEM (Module-Lattice-Based Key-Encapsulation Mechanism) substitui protocolos de troca de chaves como ECDH. Use-o para estabelecer segredos compartilhados:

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

O ML-KEM vem em três conjuntos de parâmetros: MLKem512, MLKem768 e MLKem1024.

## ML-DSA para assinaturas digitais

ML-DSA (Module-Lattice-Based Digital Signature Algorithm) é o substituto pós-quântico para assinaturas RSA e ECDSA:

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

Os conjuntos de parâmetros do ML-DSA incluem MLDsa44, MLDsa65 e MLDsa87.

## SLH-DSA para segurança de longo prazo

SLH-DSA (Stateless Hash-Based Digital Signature Algorithm) é uma alternativa conservadora ao ML-DSA. Produz assinaturas maiores mas depende apenas da segurança da função de hash, o que o torna adequado para cenários que exigem confiança máxima:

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

No .NET 10, `SlhDsa` e `SlhDsaAlgorithm` são experimentais. As diretivas `#pragma` suprimem o diagnóstico [`SYSLIB5006`](https://learn.microsoft.com/en-us/dotnet/fundamentals/syslib-diagnostics/experimental-overview) apenas neste exemplo.

As variantes "f" (fast) priorizam a velocidade de assinatura; as variantes "s" (small) minimizam o tamanho da assinatura.

## Requisitos de plataforma

Verifique a propriedade `IsSupported` de cada tipo antes de chamar `GenerateKey`. Se a plataforma não oferecer suporte ao algoritmo, `GenerateKey` lançará uma exceção `PlatformNotSupportedException`.

- O Linux com OpenSSL 3.5.0 ou posterior oferece suporte aos três exemplos.
- As versões mais recentes do Windows 11 Insider oferecem suporte a ML-KEM e ML-DSA. O SLH-DSA não está disponível no Windows.
- O macOS não oferece suporte a essas APIs nativas do .NET 10.

## Abordagens híbridas

Cada exemplo mostra uma API do .NET isoladamente. Para implantações híbridas, use uma implementação com manutenção ativa de um protocolo que especifique como combinar os algoritmos e autenticar os participantes.

Consulte as [tabelas de suporte por plataforma no Microsoft Learn](https://learn.microsoft.com/en-us/dotnet/standard/security/cross-platform-cryptography#post-quantum-cryptography) para cada algoritmo.
