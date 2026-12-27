---
title: "解決: HttpClient で The SSL connection could not be established"
description: "HttpClient で TLS ハンドシェイクが失敗したときに、プラットフォーム標準の HTTPS 検証を有効にしたまま、URL、証明書、サーバー設定を確認する手順を解説します。"
pubDate: 2026-06-13
updatedDate: 2026-12-27
template: error-page
tags:
  - "errors"
  - "dotnet"
  - "httpclient"
lang: "ja"
translationOf: "2026/06/fix-the-ssl-connection-could-not-be-established-with-httpclient"
translatedBy: "claude"
translationDate: 2026-06-13
---

**プラットフォーム標準の HTTPS 検証は有効のままにしてください。** この検証は、接続先が意図したサーバーであることを確かめるために必要です。まず、リクエスト先の URL をサービスのドキュメントに記載された HTTPS のアドレスと照合します。アドレスが正しければ、エラーの詳細を手がかりに、証明書、証明書チェーン、サーバー設定のどこに問題があるかを絞り込みます。

## エラーの文脈

`HttpRequestException: The SSL connection could not be established, see inner exception.`

.NET 8 以降では、`HttpRequestException.HttpRequestError` から処理のどの段階で失敗したかを判断できます。`SecureConnectionError` は TLS ハンドシェイクの失敗を示します。この値だけでは原因まではわかりません。

ローカルのデバッガーで `InnerException` を確認します。`AuthenticationException` に詳しい情報が含まれている場合があります。メッセージの文面はプラットフォームによって異なり、証明書のエラーが列挙されるとは限りません。メッセージの文字列を解析して処理を分岐させるのは避けてください。

## なぜこれが起きるのか

診断情報に `SslPolicyErrors` が含まれている場合は、**設定されているフラグをすべて**確認します。たとえば、別のホスト用に発行された証明書が提示され、さらにチェーン内の中間証明書の有効期限も切れていることがあります。

- `RemoteCertificateNameMismatch` は、証明書がリクエスト先のホスト名と一致しないことを示します。チェーンにも問題がある可能性があります。
- `RemoteCertificateChainErrors` は、チェーンの検証で 1 件以上の問題が見つかったことを示します。証明書の期限切れ、中間証明書の不足、ルート証明書が信頼されていないことなどが考えられます。
- `RemoteCertificateNotAvailable` は、検証に必要な接続先の証明書を取得できなかったことを示します。これだけでポートの指定ミスとは断定できません。

## 最小限の再現

次の .NET 8 以降のコンソールアプリでは、メモリ上で例外を作成します。内部例外がなくても出力は `True` です。コンストラクターの `SecureConnectionError` を `NameResolutionError` に変えると `False` になります。接続を開かずにエラーの分類をテストできます。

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

## 修正の詳細

### サービスのアドレスと証明書を確認する

URL のスキーム、ホスト、ポートをサービスのドキュメントと照合します。入力ミスや意図せず使った別名があれば URL を修正します。証明書に名前が載っているという理由だけで、別のホストにリクエストを送ってはいけません。

アドレスが正しい場合は、そのホストに対してサーバーやリバースプロキシがどの証明書を選択するかをサービスの管理者に確認してもらいます。必要に応じて、正しい DNS 名をサブジェクト代替名 (SAN) に含めて証明書を再発行します。IP アドレスでアクセスするサービスの場合は、SAN の IP アドレス欄にそのアドレスを指定します。

### 証明書チェーンと HTTPS の設定を確認する

チェーンにエラーがある場合は、システムの日時を確認します。管理者には証明書の有効期間を確認し、期限切れのサーバー証明書を更新してもらいます。中間証明書が不足していれば、サーバーから送信するよう設定してもらいます。社内の認証局や管理対象のコンテナーを使っている場合は、その環境で承認されている信頼ポリシーを担当の管理者に確認してください。

証明書を取得できなかった場合は、指定したポートで HTTPS 接続を受け付けているか、その接続先に証明書が設定されているかを管理者に確認してもらいます。フラグの情報がない場合は、エラーの発生時刻を伝えてサーバーログと照合してもらいます。TLS バージョンや暗号スイートの不一致は考えられる原因の一つです。ネゴシエーションはプラットフォームに任せてください。

### ASP.NET Core のローカル開発環境を確認する

`dotnet dev-certs https --check` は、現在のユーザーに有効な開発用証明書があるかどうかを確認します。証明書の作成や信頼設定の変更は行いません。確認に成功しても、クライアントがその証明書を信頼しているか、アプリが実際にその証明書を提示しているかは別途確認が必要です。アプリの HTTPS 設定を確認し、有効な証明書がない場合はチームの環境構築手順に従ってください。

### ログに機密情報を残さない

先ほどの `IsTlsFailure` を既存の `HttpClient` と組み合わせます。次のメソッドはコンソールプロジェクト標準の `using` ディレクティブを前提としています。ログには固定のエラー分類だけを記録し、元の例外を再スローします。返されたレスポンスは呼び出し側で破棄します。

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

呼び出し側のログ出力も確認してください。例外の全文、URL、クエリパラメーター、ヘッダー、認証情報、リクエスト本文は、ログやサポートへの問い合わせに含めないでください。管理者にはまず、発生時刻、ランタイムのバージョン、OS、エラーの分類を伝えます。

## 落とし穴とバリエーション

- **ブラウザーでは成功し、コンテナーでは失敗する場合**は、設定や利用可能な中間証明書に違いがあるかもしれません。ある環境で成功しても、別の環境でその証明書が信頼されているとは限りません。
- **`OperationCanceledException` が発生した場合**は、呼び出し側によるキャンセルとタイムアウトを個別に確認します。どちらも、それだけで証明書の問題とは判断できません。

## 関連記事

- [HttpClient のタイムアウトと呼び出し側によるキャンセル](/ja/2026/05/fix-taskcanceledexception-a-task-was-canceled-httpclient/)
- [HttpClient、HttpClientFactory、Refit の比較](/ja/2026/05/httpclient-vs-httpclientfactory-vs-refit/)
- [ハンドラーを差し替えて HttpClient を単体テストする方法](/ja/2026/04/how-to-unit-test-code-that-uses-httpclient/)
- [ASP.NET Core 11 のグローバル例外処理](/ja/2026/04/how-to-add-a-global-exception-filter-in-aspnetcore-11/)

## 出典

Microsoft Learn

- [`SslPolicyErrors`](https://learn.microsoft.com/en-us/dotnet/api/system.net.security.sslpolicyerrors) · [`X509ChainStatusFlags`](https://learn.microsoft.com/en-us/dotnet/api/system.security.cryptography.x509certificates.x509chainstatusflags)
- [証明書の検証に関する規則 CA5359](https://learn.microsoft.com/en-us/dotnet/fundamentals/code-analysis/quality-rules/ca5359) · [TLS のベストプラクティス](https://learn.microsoft.com/en-us/dotnet/core/extensions/sslstream-best-practices)
- [`HttpRequestError`](https://learn.microsoft.com/en-us/dotnet/api/system.net.http.httprequesterror) · [`HttpRequestException` のコンストラクター](https://learn.microsoft.com/en-us/dotnet/api/system.net.http.httprequestexception.-ctor) · [`HttpClient.SendAsync`](https://learn.microsoft.com/en-us/dotnet/api/system.net.http.httpclient.sendasync)
- [`SslStream` の認証エラーの調査](https://learn.microsoft.com/en-us/dotnet/core/extensions/sslstream-troubleshooting) · [IP アドレスに対応する証明書の名前](https://learn.microsoft.com/en-us/dotnet/standard/security/cross-platform-cryptography)
- [`dotnet dev-certs` のオプション](https://learn.microsoft.com/en-us/dotnet/core/tools/dotnet-dev-certs) · [ログ内の機密データ](https://learn.microsoft.com/en-us/dotnet/core/extensions/data-redaction)
