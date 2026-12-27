---
title: "Постквантовая криптография в .NET 10: ML-KEM, ML-DSA и SLH-DSA"
description: ".NET 10 добавляет нативную поддержку постквантовых криптографических алгоритмов ML-KEM, ML-DSA и SLH-DSA, готовя ваши приложения к квантово-устойчивому будущему."
pubDate: 2026-02-08
tags:
  - "dotnet-10"
  - "cryptography"
  - "security"
  - "post-quantum"
lang: "ru"
translationOf: "2026/02/dotnet-10-post-quantum-cryptography-ml-kem-ml-dsa-slh-dsa"
translatedBy: "claude"
translationDate: 2026-04-29
---

Квантовые компьютеры угрожают сломать криптографию RSA и эллиптических кривых. .NET 10 отвечает добавлением нативной поддержки трёх постквантовых алгоритмов, стандартизированных NIST: ML-KEM (FIPS 203), ML-DSA (FIPS 204) и SLH-DSA (FIPS 205).

## Почему постквантовая криптография важна уже сейчас

Современные асимметричные алгоритмы вроде RSA-2048 и ECDSA опираются на математические задачи, которые квантовые компьютеры умеют решать эффективно. Хотя крупномасштабных квантовых компьютеров пока не существует, атаки типа "собери сейчас, расшифруй потом" означают, что чувствительные данные, зашифрованные сегодня, могут быть раскрыты в будущем. В августе 2024 NIST финализировал свои первые постквантовые стандарты, и .NET 10 их реализует.

## ML-KEM для инкапсуляции ключей

ML-KEM (Module-Lattice-Based Key-Encapsulation Mechanism) заменяет протоколы обмена ключами вроде ECDH. Используйте его для установки общих секретов:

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

ML-KEM поставляется в трёх наборах параметров: MLKem512, MLKem768 и MLKem1024.

## ML-DSA для цифровых подписей

ML-DSA (Module-Lattice-Based Digital Signature Algorithm) -- постквантовая замена подписей RSA и ECDSA:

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

Наборы параметров ML-DSA включают MLDsa44, MLDsa65 и MLDsa87.

## SLH-DSA для долгосрочной безопасности

SLH-DSA (Stateless Hash-Based Digital Signature Algorithm) -- консервативная альтернатива ML-DSA. Он производит более крупные подписи, но опирается лишь на безопасность хеш-функции, что делает его пригодным для сценариев, требующих максимальной уверенности:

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

В .NET 10 типы `SlhDsa` и `SlhDsaAlgorithm` являются экспериментальными. Директивы `#pragma` отключают диагностику [`SYSLIB5006`](https://learn.microsoft.com/en-us/dotnet/fundamentals/syslib-diagnostics/experimental-overview) только для этого примера.

Варианты "f" (fast) приоритизируют скорость подписания; варианты "s" (small) минимизируют размер подписи.

## Требования к платформе

Перед вызовом `GenerateKey` проверьте свойство `IsSupported` соответствующего типа. Если платформа не поддерживает алгоритм, `GenerateKey` выбрасывает исключение `PlatformNotSupportedException`.

- В Linux с OpenSSL 3.5.0 или новее доступны все три примера.
- Последние сборки Windows 11 Insider поддерживают ML-KEM и ML-DSA. SLH-DSA в Windows недоступен.
- macOS не поддерживает эти встроенные API .NET 10.

## Гибридные подходы

Каждый пример показывает отдельный API .NET. Для гибридных схем используйте поддерживаемую реализацию протокола, в котором определены правила сочетания алгоритмов и аутентификации участников.

Поддержка каждого алгоритма указана в [таблицах на Microsoft Learn](https://learn.microsoft.com/en-us/dotnet/standard/security/cross-platform-cryptography#post-quantum-cryptography).
