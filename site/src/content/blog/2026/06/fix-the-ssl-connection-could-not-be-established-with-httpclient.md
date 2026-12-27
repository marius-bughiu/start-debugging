---
title: "Fix: The SSL connection could not be established with HttpClient"
description: "Diagnose HttpClient TLS failures by checking the URL, certificate and server configuration while keeping the platform’s HTTPS checks enabled."
pubDate: 2026-06-13
updatedDate: 2026-12-27
template: error-page
tags:
  - "errors"
  - "dotnet"
  - "httpclient"
---

**Keep the platform’s HTTPS validation enabled.** It checks that you’re talking to the intended server. Compare the URL with the service’s documented HTTPS address. If it matches, use the error details to narrow down what the service owner needs to fix.

## The error in context

`HttpRequestException: The SSL connection could not be established, see inner exception.`

On .NET 8 and later, `HttpRequestException.HttpRequestError` can identify the stage that failed. `SecureConnectionError` means the TLS handshake failed. It doesn’t tell you why.

Inspect `InnerException` locally in the debugger. You may find an `AuthenticationException` with more detail. Messages vary by platform, so don’t parse them or assume they always list certificate errors.

## Why this happens

When diagnostics include `SslPolicyErrors`, read **all** the flags. For example, the server might present a certificate for a different host and an expired intermediate certificate in the same handshake.

- `RemoteCertificateNameMismatch` means the certificate doesn’t match the requested host. The chain can still have errors.
- `RemoteCertificateChainErrors` means chain validation reported one or more problems. Possible causes include expiry, a missing intermediate or an untrusted root.
- `RemoteCertificateNotAvailable` means no remote certificate was available for validation. That alone doesn’t prove the port is wrong.

## Minimal repro

This .NET 8+ console example simulates the exception in memory. It prints `True` even without an inner exception. Change `SecureConnectionError` in the constructor to `NameResolutionError` and it prints `False`. This tests the classification without opening a connection.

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

## The fix, in detail

### Check the service address and certificate

Compare the scheme, host and port with the service documentation. Correct a typo or an unintended alias in the URL. Don’t redirect the request to a different host just because its name appears on a certificate.

If the address is right, ask the service owner to check which certificate the server or reverse proxy selects for that host. If necessary, have it reissued with the intended DNS name in the subject alternative names (SANs). For a service addressed by IP, use an IP SAN for that address.

### Check the chain and the HTTPS listener

For chain errors, check the system clock. Ask the operator to verify the validity dates, renew an expired server certificate and configure the server to send any missing intermediates. For a private issuer or a managed container, ask the responsible administrator to verify the approved trust policy for that environment.

If no certificate was available, have the operator confirm that the intended port serves HTTPS and that the listener has a certificate configured. If no flags are reported, ask them to correlate the failure time with server logs. A TLS version or cipher suite mismatch is only one possibility. Leave negotiation to the platform.

### Check the local ASP.NET Core development certificate

For local development, use `dotnet dev-certs https --check` to see whether the current user has a valid development certificate. The command doesn’t create a certificate or change trust. Success doesn’t establish that the client trusts it or that the app serves it. Check the app’s HTTPS configuration and follow your team’s setup instructions if the certificate is missing or invalid.

### Keep diagnostics private

Reuse `IsTlsFailure` with your existing `HttpClient`. This method uses the standard console project imports, logs only a fixed category and rethrows the original exception. The caller disposes the returned response.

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

Check what the caller logs, too. Keep raw exceptions, URLs, query strings, headers, credentials and request bodies out of logs and support tickets. For an administrator, start with the time, runtime version, operating system and error category.

## Gotchas and variants

- **Works in a browser but fails in a container?** The environments can differ in configuration or available intermediates. Success in one doesn’t establish trust in the other.
- **Seeing `OperationCanceledException`?** Check caller cancellation and timeouts separately. Neither proves a certificate problem.

## Related reading

- [HttpClient timeouts and caller cancellation](/2026/05/fix-taskcanceledexception-a-task-was-canceled-httpclient/)
- [HttpClient, HttpClientFactory and Refit compared](/2026/05/httpclient-vs-httpclientfactory-vs-refit/)
- [Unit testing HttpClient with a fake handler](/2026/04/how-to-unit-test-code-that-uses-httpclient/)
- [Global exception handling in ASP.NET Core 11](/2026/04/how-to-add-a-global-exception-filter-in-aspnetcore-11/)

## Sources

Microsoft Learn

- [`SslPolicyErrors`](https://learn.microsoft.com/en-us/dotnet/api/system.net.security.sslpolicyerrors) · [`X509ChainStatusFlags`](https://learn.microsoft.com/en-us/dotnet/api/system.security.cryptography.x509certificates.x509chainstatusflags)
- [CA5359 on certificate validation](https://learn.microsoft.com/en-us/dotnet/fundamentals/code-analysis/quality-rules/ca5359) · [TLS best practices](https://learn.microsoft.com/en-us/dotnet/core/extensions/sslstream-best-practices)
- [`HttpRequestError`](https://learn.microsoft.com/en-us/dotnet/api/system.net.http.httprequesterror) · [`HttpRequestException` constructors](https://learn.microsoft.com/en-us/dotnet/api/system.net.http.httprequestexception.-ctor) · [`HttpClient.SendAsync`](https://learn.microsoft.com/en-us/dotnet/api/system.net.http.httpclient.sendasync)
- [Troubleshoot `SslStream` authentication](https://learn.microsoft.com/en-us/dotnet/core/extensions/sslstream-troubleshooting) · [Certificate names for IP addresses](https://learn.microsoft.com/en-us/dotnet/standard/security/cross-platform-cryptography)
- [`dotnet dev-certs` options](https://learn.microsoft.com/en-us/dotnet/core/tools/dotnet-dev-certs) · [Sensitive data in logs](https://learn.microsoft.com/en-us/dotnet/core/extensions/data-redaction)
