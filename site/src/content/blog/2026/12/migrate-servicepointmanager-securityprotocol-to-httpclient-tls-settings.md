---
title: "Migrate ServicePointManager.SecurityProtocol to per-handler TLS settings on HttpClient (.NET 9, 10, 11)"
description: "ServicePointManager.SecurityProtocol does nothing for HttpClient on .NET Core and .NET 5+, and SYSLIB0014 flags it on .NET 9+. Delete it, or pin TLS per handler with SocketsHttpHandler.SslOptions.EnabledSslProtocols, HttpClientHandler.SslProtocols, or IHttpClientFactory. Verified on .NET 11.0.0 against a local Kestrel endpoint, plus the macOS TLS 1.3 trap on 11.0.0 and 10.0.10."
pubDate: 2026-12-14
template: migration
tags:
  - "migration"
  - "dotnet"
  - "dotnet-11"
  - "httpclient"
  - "tls"
---

On .NET 9, .NET 10 and .NET 11, the line `ServicePointManager.SecurityProtocol = SecurityProtocolType.Tls12 | SecurityProtocolType.Tls13;` raises SYSLIB0014, and for `HttpClient` it has done nothing since .NET Core: the setting is never read by `SocketsHttpHandler`. The right migration is usually to delete the line and let the OS negotiate (`SslProtocols.None`, which is the default). If a compliance rule forces you to pin versions, set them per handler: `SocketsHttpHandler.SslOptions.EnabledSslProtocols`, `HttpClientHandler.SslProtocols`, or the same handler configured through `IHttpClientFactory` with `ConfigurePrimaryHttpMessageHandler`. The only code that still obeys `ServicePointManager.SecurityProtocol` is legacy `HttpWebRequest` and `WebClient`, which is a reason to migrate those too, not to keep the line.

Everything below was run on macOS 27.0.1 with the .NET 11.0.0 runtime (SDK 11.0.100), against a local Kestrel endpoint that only speaks TLS 1.2, with the macOS TLS 1.3 behaviour cross-checked on .NET 10.0.10. The complete program is at the end so you can run it on your own OS.

## What the compiler is telling you

Upgrade a project that came from .NET Framework to .NET 9 or later and the global TLS switch in `Program.cs` lights up:

```text
warning SYSLIB0014: 'ServicePointManager' is obsolete: 'WebRequest, HttpWebRequest,
ServicePoint, and WebClient are obsolete. Use HttpClient instead. Settings on
ServicePointManager no longer affect SslStream or HttpClient.'
```

That is the exact text the .NET 11.0.100 SDK prints. The last sentence is the important one. `WebRequest`, `HttpWebRequest` and `WebClient` have carried SYSLIB0014 since .NET 6; the [SYSLIB0014 page](https://learn.microsoft.com/en-us/dotnet/fundamentals/syslib-diagnostics/syslib0014) lists `ServicePointManager` as joining them starting in .NET 9.

The line existed for a good reason on .NET Framework. Older .NET Framework versions (4.5 and earlier) did not offer TLS 1.2 by default, so every app that talked to a modern API had to opt in globally. Since .NET Framework 4.7 the default is `SystemDefault`, and on .NET Core the networking stack was rewritten: `HttpClient` sits on `SocketsHttpHandler`, which builds its own `SslClientAuthenticationOptions` per connection and never consults `ServicePointManager`. On .NET 11 the defaults are:

```csharp
// .NET 11.0.0, C# 14 - print the defaults
Console.WriteLine(ServicePointManager.SecurityProtocol);           // SystemDefault (0)
Console.WriteLine(new HttpClientHandler().SslProtocols);           // None
Console.WriteLine(new SocketsHttpHandler().SslOptions.EnabledSslProtocols); // None
```

`SslProtocols.None` does not mean "no TLS". It means "let the operating system choose", which on any supported OS today is TLS 1.3 when both sides support it and TLS 1.2 otherwise.

## Proof that the global switch is ignored

The repro starts Kestrel on `https://localhost:5443` pinned to TLS 1.2 only, with an in-memory self-signed certificate. The endpoint echoes `ITlsHandshakeFeature.Protocol`, so the server tells you what was actually negotiated. A client-side `EventListener` on the `System.Net.Security` event source reads the protocol from the `HandshakeStop` event, so both sides are reported.

The trick is to set `ServicePointManager.SecurityProtocol` to `Tls13` only. If `HttpClient` honoured it, a TLS 1.3-only client could not talk to a TLS 1.2-only server.

```csharp
// .NET 11.0.0, C# 14
ServicePointManager.SecurityProtocol = SecurityProtocolType.Tls13; // SYSLIB0014

using var client = new HttpClient(new SocketsHttpHandler
{
    SslOptions = { RemoteCertificateValidationCallback = TrustTestCert }
});
Console.WriteLine(await client.GetStringAsync("https://localhost:5443/"));
```

Output on .NET 11.0.0:

```text
1 SPM=Tls13, HttpClient(SocketsHttpHandler default)  OK   server negotiated Tls12 (client event: Tls12)
```

The connection succeeded over TLS 1.2. The global "TLS 1.3 only" setting was not applied. The same request through the legacy API behaves differently:

```text
2 SPM=Tls13, HttpWebRequest  FAIL WebException: The SSL connection could not be established, see inner exception.
                               -> HttpRequestException: The SSL connection could not be established, see inner exception.
                               -> AuthenticationException: Authentication failed, see inner exception.
                               -> PlatformNotSupportedException: The requested security protocol is not supported.
```

`HttpWebRequest` on modern .NET is a shim over `HttpClient`, and its [source](https://github.com/dotnet/runtime/blob/main/src/libraries/System.Net.Requests/src/System/Net/HttpWebRequest.cs) copies `ServicePointManager.SecurityProtocol` into its handler parameters and later casts it straight into `handler.SslOptions.EnabledSslProtocols`. So the setting is honoured by `HttpWebRequest` and by `WebClient` (which sits on top of it), and ignored by everything you write with `HttpClient`. (The `PlatformNotSupportedException` is a macOS detail covered below.)

That split is the whole migration problem. Deleting the line can change behaviour in the legacy corners of a codebase, and keeping it changes nothing for the modern ones.

## What changes when you migrate

| Area | Behaviour after migration | Severity |
| --- | --- | --- |
| `HttpClient` / `IHttpClientFactory` clients | None. They never read `ServicePointManager`. | none |
| `HttpWebRequest`, `WebClient` | Lose the global pin and use the OS default unless you migrate them to `HttpClient` | medium |
| Clients that must refuse TLS 1.2 | Need an explicit per-handler `EnabledSslProtocols = Tls13` | medium |
| macOS developer machines | A TLS 1.3-only client throws `PlatformNotSupportedException` unless Network.framework is enabled | high for Mac teams |
| `SslStream` you create yourself | Already per-instance via `SslClientAuthenticationOptions`; unaffected | none |

## Pre-flight checklist

- Search the solution for `SecurityProtocol`, `ServicePointManager`, `WebRequest.Create`, `HttpWebRequest` and `WebClient`. The first two tell you where the pin lives, the last three tell you who still obeys it.
- Know why the pin exists. "A security audit required TLS 1.2 minimum" is satisfied by the OS default on every supported OS; "the partner API breaks on TLS 1.3" is a real reason to pin per client.
- Note your deployment OS. Linux uses OpenSSL, Windows uses SChannel, macOS uses Apple's stacks, and each decides what `SslProtocols.None` means.

## Migration steps

1. Delete the global assignment and rebuild.
   Remove `ServicePointManager.SecurityProtocol = ...` from `Program.cs` or `Startup.cs`. Verify: the build no longer reports SYSLIB0014 for that line, and every `HttpClient` call behaves exactly as before, because it never read the value.

2. Pin TLS on a `SocketsHttpHandler` where a policy requires it.
   This is the handler `HttpClient` uses on every platform except browser WASM and the mobile native handlers, so it is the most direct place to say what you mean:

```csharp
// .NET 9+ (tested on .NET 11.0.0, C# 14)
using System.Net.Security;
using System.Security.Authentication;

var handler = new SocketsHttpHandler
{
    SslOptions = new SslClientAuthenticationOptions
    {
        EnabledSslProtocols = SslProtocols.Tls12 | SslProtocols.Tls13
    },
    PooledConnectionLifetime = TimeSpan.FromMinutes(5)
};
var client = new HttpClient(handler); // keep it for the app's lifetime
```

   Verify: log the negotiated protocol (step 6) and confirm it is one you allowed.

3. Or use `HttpClientHandler.SslProtocols` if your code is built around `HttpClientHandler`.
   On .NET Core and .NET 5+, `HttpClientHandler` wraps a `SocketsHttpHandler`, and its `SslProtocols` property ends up in the same `EnabledSslProtocols`. In the repro, `HttpClientHandler { SslProtocols = SslProtocols.Tls13 }` failed against the TLS 1.2-only endpoint with the identical exception chain as the `SocketsHttpHandler` version, which is what you want from a pin. Verify: same as step 2.

```csharp
// .NET 9+ (tested on .NET 11.0.0, C# 14)
var client = new HttpClient(new HttpClientHandler
{
    SslProtocols = SslProtocols.Tls12 | SslProtocols.Tls13
});
```

4. Move the pin into `IHttpClientFactory` registration for DI apps.
   Use `ConfigureHttpClientDefaults` to restore the "applies to every client" semantics the global switch had, and a named or typed client for the exceptions:

```csharp
// .NET 9+ with Microsoft.Extensions.Http (tested on .NET 11.0.0, C# 14)
builder.Services.ConfigureHttpClientDefaults(http =>
    http.ConfigurePrimaryHttpMessageHandler(() => new SocketsHttpHandler
    {
        SslOptions = { EnabledSslProtocols = SslProtocols.Tls12 | SslProtocols.Tls13 }
    }));

// one partner that must never fall back to TLS 1.2
builder.Services.AddHttpClient("partner-tls13")
    .ConfigurePrimaryHttpMessageHandler(() => new SocketsHttpHandler
    {
        SslOptions = { EnabledSslProtocols = SslProtocols.Tls13 }
    });
```

   If something else (Aspire service defaults, a library) already created the primary handler and you only want to adjust it, the overload that receives the existing handler avoids replacing it:

```csharp
// .NET 9+ (tested on .NET 11.0.0, C# 14)
builder.Services.AddHttpClient("strict")
    .ConfigurePrimaryHttpMessageHandler((handler, services) =>
    {
        ((SocketsHttpHandler)handler).SslOptions.EnabledSslProtocols = SslProtocols.Tls13;
    });
```

   That cast assumes the primary handler is a `SocketsHttpHandler`, which is the factory default on .NET 9 and later. Verify: resolve each named client and log its negotiated protocol; in the repro the defaults client negotiated TLS 1.2 against the TLS 1.2 endpoint, and both TLS 1.3-only clients failed, as intended.

5. Replace the remaining `HttpWebRequest` and `WebClient` calls.
   Once the global line is gone, these fall back to `SystemDefault`, which is the same OS-negotiated default `HttpClient` uses. That is fine for almost everyone, but the honest fix is to port them to `HttpClient` so the TLS setting lives in one place. If you cannot port a call yet, keep the pin scoped: set `ServicePointManager.SecurityProtocol` right before that code path with a `#pragma warning disable SYSLIB0014` and a comment pointing to the migration ticket. Verify: `dotnet build -warnaserror:SYSLIB0014` passes everywhere except the suppressed block.

6. Verify the negotiated protocol, not the configuration.
   Configuration tells you what the client offered. The handshake tells you what happened. The cheapest client-side check is an `EventListener` on `System.Net.Security`, which works with any server:

```csharp
// .NET 9+ (tested on .NET 11.0.0 and 10.0.10, C# 14)
using System.Diagnostics.Tracing;
using System.Security.Authentication;

sealed class TlsVersionListener : EventListener
{
    protected override void OnEventSourceCreated(EventSource source)
    {
        if (source.Name == "System.Net.Security")
            EnableEvents(source, EventLevel.Informational);
    }

    protected override void OnEventWritten(EventWrittenEventArgs e)
    {
        if (e.EventName == "HandshakeStop" && e.Payload is { Count: > 0 })
            Console.WriteLine($"TLS handshake: {(SslProtocols)Convert.ToInt32(e.Payload[0])}");
    }
}
```

   Create one `TlsVersionListener` at startup in a test or diagnostics build. In production, `dotnet-counters` and `dotnet-trace` read the same event source without code changes. Verify: the logged value matches your policy for every outbound host you care about.

## The full result matrix

Against the Kestrel endpoint pinned to TLS 1.2, .NET 11.0.0 on macOS 27.0.1, default Apple TLS stack:

```text
1 SPM=Tls13, HttpClient(SocketsHttpHandler default)    OK   server negotiated Tls12 (client event: Tls12)
2 SPM=Tls13, HttpWebRequest                            FAIL ... PlatformNotSupportedException: The requested security protocol is not supported.
3 SocketsHttpHandler EnabledSslProtocols=Tls12         OK   server negotiated Tls12 (client event: Tls12)
3 SocketsHttpHandler EnabledSslProtocols=Tls13         FAIL ... PlatformNotSupportedException: The requested security protocol is not supported.
3 SocketsHttpHandler EnabledSslProtocols=Tls12, Tls13  OK   server negotiated Tls12 (client event: Tls12)
3 SocketsHttpHandler EnabledSslProtocols=Tls11         FAIL ... SslException: bad protocol version
4 HttpClientHandler SslProtocols=Tls13                 FAIL ... PlatformNotSupportedException: The requested security protocol is not supported.
5a factory default client (Tls12|Tls13)                OK   server negotiated Tls12 (client event: Tls12)
5b factory 'tls13only'                                 FAIL ... PlatformNotSupportedException: The requested security protocol is not supported.
5c factory 'strict' (configure callback)               FAIL ... PlatformNotSupportedException: The requested security protocol is not supported.
6 server default, client default                       OK   server negotiated Tls12 (client event: Tls12)
```

Every per-handler setting was honoured, and the only API that obeyed the global switch was `HttpWebRequest`. Asking for `Tls11` also produces a compile-time `SYSLIB0039` warning ("TLS versions 1.0 and 1.1 have known vulnerabilities and are not recommended"), and the handshake fails at runtime because the server refuses it.

## The macOS TLS 1.3 trap

Look closely at the failures above. A TLS 1.3-only client talking to a TLS 1.2-only server should fail with a protocol mismatch. On macOS it fails earlier, with `PlatformNotSupportedException`, because the default macOS implementation of `SslStream` is built on Apple's SecureTransport, which has no TLS 1.3. The same thing happens against a public server that does support TLS 1.3 (`https://www.cloudflare.com/cdn-cgi/trace`), on both runtimes tested:

```text
.NET 11.0.0 and 10.0.10, macOS 27.0.1, default stack
None   -> 200, negotiated Tls12
Tls13  -> PlatformNotSupportedException: The requested security protocol is not supported.
Tls12  -> 200, negotiated Tls12
```

So a team on Macs that "hardens" its clients to TLS 1.3 only will break every request on every developer laptop while CI on Linux stays green. .NET 10 added an opt-in client implementation on Network.framework, which does speak TLS 1.3 ([dotnet/runtime#117428](https://github.com/dotnet/runtime/pull/117428)). Turn it on with the `System.Net.Security.UseNetworkFramework` AppContext switch or the `DOTNET_SYSTEM_NET_SECURITY_USENETWORKFRAMEWORK=1` environment variable:

```xml
<!-- .NET 10+ project file: client-side TLS 1.3 on macOS -->
<ItemGroup>
  <RuntimeHostConfigurationOption Include="System.Net.Security.UseNetworkFramework" Value="true" />
</ItemGroup>
```

With the switch on, the same public endpoint reports:

```text
.NET 11.0.0 and 10.0.10, macOS 27.0.1, UseNetworkFramework=true
None   -> 200, negotiated Tls13
Tls13  -> 200, negotiated Tls13
Tls12  -> 200, negotiated Tls12
```

Two caveats from the same runs. First, this is client-side only: Kestrel on macOS still negotiated TLS 1.2 as a server. Second, with the switch on, a default client against the default (unpinned) local Kestrel endpoint failed on 11.0.0 with `IOException: Received an unexpected EOF or 0 bytes from the transport stream`, while the same client against the TLS 1.2-pinned endpoint worked. The Network.framework path is still receiving handshake fixes (see [dotnet/runtime#134260](https://github.com/dotnet/runtime/pull/134260), merged in December 2026), so treat the switch as something to enable deliberately and test against your real servers, not as a blanket default. Linux and Windows were not tested for this post; both have native TLS 1.3 client support on current OS versions, so this trap is specific to macOS.

## Rollback

The migration is fully reversible: put the `ServicePointManager.SecurityProtocol` line back and suppress SYSLIB0014. But be clear about what rollback restores. It brings back the pin for `HttpWebRequest` and `WebClient` only. It never affected `HttpClient` on .NET Core or .NET 5+, so if a TLS problem appears after the migration in `HttpClient` code, the global line is not the cause and will not fix it. Look at the per-handler settings and the inner exception instead.

## Gotchas worth checking before you ship

- **Pinning only `Tls12` blocks TLS 1.3.** Old Framework guidance said "set Tls12". Copied verbatim into `EnabledSslProtocols`, that caps you at TLS 1.2 forever. Use `Tls12 | Tls13`, or better, leave it at `None`.
- **`SslProtocols.Default` is not the default.** It means SSL 3.0 plus TLS 1.0, and on .NET 11 using it raises CS0618 ("SslProtocols.Default has been deprecated and is not supported"). The default you want is `SslProtocols.None`.
- **A handler instance is the unit of configuration.** `new HttpClient()` with no handler gets its own `SocketsHttpHandler` with defaults. If you pin TLS on one handler and create clients elsewhere with `new HttpClient()`, those clients are unpinned. `ConfigureHttpClientDefaults` closes that gap for factory clients only.
- **`ClientWebSocket` has its own handler.** Since .NET 7 you can pass the configured `HttpMessageInvoker` to `ClientWebSocket.ConnectAsync(Uri, HttpMessageInvoker, CancellationToken)` so websockets share the same TLS settings.
- **Mobile and WASM handlers ignore `SslOptions`.** .NET MAUI on Android and iOS defaults to the platform handlers (`AndroidMessageHandler`, `NSUrlSessionHandler`), and Blazor WebAssembly uses the browser's fetch. There the OS or browser owns TLS, so do not expect `SocketsHttpHandler.SslOptions` to govern those requests; this was not tested for this post.
- **The certificate trick in the repro is for tests only.** The program trusts its own self-signed certificate by thumbprint. Do not copy a validation callback that returns `true` into production code.

## The complete repro

Save as `Program.cs` next to a `Microsoft.NET.Sdk.Web` project targeting `net11.0` (or `net10.0`), then `dotnet run`. It needs no installed certificate and no network access except for the optional public-endpoint check.

```csharp
// .NET 11.0.0 (also runs on .NET 10), C# 14
// Project: <Project Sdk="Microsoft.NET.Sdk.Web"> with <TargetFramework>net11.0</TargetFramework>
using System.Diagnostics.Tracing;
using System.Net;
using System.Net.Security;
using System.Security.Authentication;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using Microsoft.AspNetCore.Connections.Features;

using var tls = new TlsEventListener();
X509Certificate2 cert = CreateCert();

var builder = WebApplication.CreateSlimBuilder();
builder.Logging.ClearProviders();
builder.WebHost.ConfigureKestrel(k =>
{
    k.ListenLocalhost(5443, o => o.UseHttps(cert, https => https.SslProtocols = SslProtocols.Tls12));
    k.ListenLocalhost(5444, o => o.UseHttps(cert)); // server default
});
var app = builder.Build();
app.MapGet("/", (HttpContext ctx) =>
    $"server negotiated {ctx.Features.Get<ITlsHandshakeFeature>()!.Protocol}");
await app.StartAsync();

bool Trust(object? _, X509Certificate? c, X509Chain? __, SslPolicyErrors ___) =>
    c is not null && c.GetCertHashString() == cert.Thumbprint;

async Task Run(string name, Func<Task<string>> call)
{
    tls.Last = null;
    try { Console.WriteLine($"{name,-52} OK   {await call()} (client event: {tls.Last})"); }
    catch (Exception ex) { Console.WriteLine($"{name,-52} FAIL {ex.GetBaseException().GetType().Name}: {ex.GetBaseException().Message}"); }
}

#pragma warning disable SYSLIB0014
ServicePointManager.SecurityProtocol = SecurityProtocolType.Tls13;
await Run("SPM=Tls13, HttpClient", async () =>
{
    using var c = new HttpClient(new SocketsHttpHandler { SslOptions = { RemoteCertificateValidationCallback = Trust } });
    return await c.GetStringAsync("https://localhost:5443/");
});
await Run("SPM=Tls13, HttpWebRequest", async () =>
{
    var req = WebRequest.CreateHttp("https://localhost:5443/");
    req.ServerCertificateValidationCallback = Trust;
    using var resp = await req.GetResponseAsync();
    return await new StreamReader(resp.GetResponseStream()).ReadToEndAsync();
});
ServicePointManager.SecurityProtocol = SecurityProtocolType.SystemDefault;
#pragma warning restore SYSLIB0014

foreach (var p in new[] { SslProtocols.Tls12, SslProtocols.Tls13, SslProtocols.Tls12 | SslProtocols.Tls13 })
{
    await Run($"SocketsHttpHandler {p}", async () =>
    {
        using var c = new HttpClient(new SocketsHttpHandler
        {
            SslOptions = { EnabledSslProtocols = p, RemoteCertificateValidationCallback = Trust }
        });
        return await c.GetStringAsync("https://localhost:5443/");
    });
}

Console.WriteLine($"{System.Runtime.InteropServices.RuntimeInformation.OSDescription}, .NET {Environment.Version}");
await app.StopAsync();

static X509Certificate2 CreateCert()
{
    using var rsa = RSA.Create(2048);
    var req = new CertificateRequest("CN=localhost", rsa, HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1);
    var san = new SubjectAlternativeNameBuilder();
    san.AddDnsName("localhost");
    req.CertificateExtensions.Add(san.Build());
    req.CertificateExtensions.Add(new X509EnhancedKeyUsageExtension([new Oid("1.3.6.1.5.5.7.3.1")], false));
    using var c = req.CreateSelfSigned(DateTimeOffset.UtcNow.AddDays(-1), DateTimeOffset.UtcNow.AddDays(30));
    // round-trip through PFX so the macOS TLS stack can use the private key
    return X509CertificateLoader.LoadPkcs12(c.Export(X509ContentType.Pfx, "x"), "x");
}

sealed class TlsEventListener : EventListener
{
    public string? Last;
    protected override void OnEventSourceCreated(EventSource s)
    {
        if (s.Name == "System.Net.Security") EnableEvents(s, EventLevel.Informational);
    }
    protected override void OnEventWritten(EventWrittenEventArgs e)
    {
        if (e.EventName == "HandshakeStop" && e.Payload is { Count: > 0 })
            Last = ((SslProtocols)Convert.ToInt32(e.Payload[0])).ToString();
    }
}
```

On Linux or Windows (not run for this post), expect the `Tls13` rows to fail with a handshake error instead of `PlatformNotSupportedException`, because those clients can offer TLS 1.3 and the server refuses it. That is the same outcome for the right reason.

## Related

- When a pinned handler cannot agree with the server, the error you see is the one in [fixing "The SSL connection could not be established" with HttpClient](/2026/06/fix-the-ssl-connection-could-not-be-established-with-httpclient/), which walks the inner exceptions.
- Deciding where those handlers live is covered in [HttpClient vs IHttpClientFactory vs Refit](/2026/05/httpclient-vs-httpclientfactory-vs-refit/).
- A primary handler you replace is still wrapped by the resilience pipeline, so check [why a DelegatingHandler does not run on each retry](/2026/09/fix-delegatinghandler-not-running-on-each-retry-with-addstandardresiliencehandler/) before layering handlers.
- To test the TLS configuration without the network, see [how to unit test code that uses HttpClient](/2026/04/how-to-unit-test-code-that-uses-httpclient/).

## Sources

- [SYSLIB0014: WebRequest, HttpWebRequest, ServicePoint, WebClient are obsolete](https://learn.microsoft.com/en-us/dotnet/fundamentals/syslib-diagnostics/syslib0014), Microsoft Learn.
- [ServicePointManager.SecurityProtocol](https://learn.microsoft.com/en-us/dotnet/api/system.net.servicepointmanager.securityprotocol), Microsoft Learn.
- [`HttpWebRequest.cs` in dotnet/runtime](https://github.com/dotnet/runtime/blob/main/src/libraries/System.Net.Requests/src/System/Net/HttpWebRequest.cs), where `ServicePointManager.SecurityProtocol` is copied into `SslOptions.EnabledSslProtocols`.
- [SslClientAuthenticationOptions.EnabledSslProtocols](https://learn.microsoft.com/en-us/dotnet/api/system.net.security.sslclientauthenticationoptions.enabledsslprotocols), Microsoft Learn.
- [TLS/SSL best practices for .NET](https://learn.microsoft.com/en-us/dotnet/core/extensions/sslstream-best-practices), Microsoft Learn.
- [dotnet/runtime#117428: Client-side TLS 1.3 support on OSX](https://github.com/dotnet/runtime/pull/117428), the `UseNetworkFramework` switch.
- [ClientWebSocket.ConnectAsync(Uri, HttpMessageInvoker, CancellationToken)](https://learn.microsoft.com/en-us/dotnet/api/system.net.websockets.clientwebsocket.connectasync), Microsoft Learn.
- The question that prompted this post: [Stack Overflow 79711368](https://stackoverflow.com/questions/79711368).
