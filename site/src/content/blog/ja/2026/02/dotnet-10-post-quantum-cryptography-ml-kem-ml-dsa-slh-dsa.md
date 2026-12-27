---
title: ".NET 10 のポスト量子暗号: ML-KEM、ML-DSA、SLH-DSA"
description: ".NET 10 はポスト量子暗号アルゴリズム ML-KEM、ML-DSA、SLH-DSA をネイティブ サポートし、量子耐性のある未来に向けてアプリケーションを準備します。"
pubDate: 2026-02-08
tags:
  - "dotnet-10"
  - "cryptography"
  - "security"
  - "post-quantum"
lang: "ja"
translationOf: "2026/02/dotnet-10-post-quantum-cryptography-ml-kem-ml-dsa-slh-dsa"
translatedBy: "claude"
translationDate: 2026-04-29
---

量子コンピューターは RSA と楕円曲線暗号を破る可能性をはらんでいます。.NET 10 はこれに対し、NIST が標準化した 3 つのポスト量子アルゴリズム -- ML-KEM (FIPS 203)、ML-DSA (FIPS 204)、SLH-DSA (FIPS 205) -- のネイティブ サポートを追加して応えます。

## なぜポスト量子暗号が今重要なのか

RSA-2048 や ECDSA といった現在の非対称アルゴリズムは、量子コンピューターが効率的に解ける数学的な問題に依拠しています。大規模な量子コンピューターはまだ存在しないものの、「いま収集して後で復号する」攻撃により、今日暗号化された機微なデータが将来露見する可能性があります。NIST は 2024 年 8 月に最初のポスト量子標準を確定し、.NET 10 はそれを実装します。

## 鍵カプセル化のための ML-KEM

ML-KEM (Module-Lattice-Based Key-Encapsulation Mechanism) は ECDH のような鍵交換プロトコルを置き換えます。共有秘密の確立に使います:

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

ML-KEM には 3 つのパラメーター セット (MLKem512、MLKem768、MLKem1024) があります。

## デジタル署名のための ML-DSA

ML-DSA (Module-Lattice-Based Digital Signature Algorithm) は RSA と ECDSA の署名のポスト量子置換です:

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

ML-DSA のパラメーター セットには MLDsa44、MLDsa65、MLDsa87 があります。

## 長期的セキュリティのための SLH-DSA

SLH-DSA (Stateless Hash-Based Digital Signature Algorithm) は ML-DSA に対する保守的な代替です。署名は大きくなりますが、ハッシュ関数の安全性のみに依拠するため、最大の信頼を必要とするシナリオに適します:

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

.NET 10 では、`SlhDsa` と `SlhDsaAlgorithm` は試験段階の API です。`#pragma` ディレクティブで、この例に限って診断 [`SYSLIB5006`](https://learn.microsoft.com/en-us/dotnet/fundamentals/syslib-diagnostics/experimental-overview) を抑制しています。

「f」(fast) 系は署名速度を優先し、「s」(small) 系は署名サイズを最小化します。

## プラットフォーム要件

`GenerateKey` を呼び出す前に、各型の `IsSupported` プロパティを確認してください。プラットフォームがアルゴリズムをサポートしていない場合、`GenerateKey` は `PlatformNotSupportedException` をスローします。

- OpenSSL 3.5.0 以降を使用する Linux では、3 つの例すべてを実行できます。
- Windows 11 の最新の Insider ビルドでは ML-KEM と ML-DSA をサポートしています。Windows では SLH-DSA は使用できません。
- macOS は、これらの .NET 10 組み込み API をサポートしていません。

## ハイブリッド アプローチ

各例では .NET の API を個別に示しています。ハイブリッド方式を導入する場合は、アルゴリズムの組み合わせ方と通信相手の認証方法を規定したプロトコルを選び、継続的に保守されている実装を使用してください。

アルゴリズムごとの対応状況は、[Microsoft Learn のプラットフォーム対応表](https://learn.microsoft.com/en-us/dotnet/standard/security/cross-platform-cryptography#post-quantum-cryptography)を参照してください。
