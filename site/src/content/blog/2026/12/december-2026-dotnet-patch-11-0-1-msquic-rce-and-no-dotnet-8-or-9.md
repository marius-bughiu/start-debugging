---
title: "December 2026 .NET patch: 11.0.1, a 9.8 MsQuic RCE, and no build for .NET 8 or 9"
description: "The December 8, 2026 servicing release ships .NET 11.0.1 and 10.0.16 with 24 and 23 CVEs, including a CVSS 9.8 MsQuic use-after-free on Windows and a NuGet source-mapping bypass. It is the first Patch Tuesday with no .NET 8 or .NET 9 update."
pubDate: 2026-12-09
tags:
  - "dotnet"
  - "security"
  - "dotnet-11"
  - "dotnet-10"
---

The [December 2026 servicing updates](https://devblogs.microsoft.com/dotnet/dotnet-and-dotnet-framework-december-2026-servicing-updates/) shipped on December 8. There are only two release lines this time: [.NET 11.0.1](https://github.com/dotnet/core/blob/main/release-notes/11.0/11.0.1/11.0.1.md) (SDK 11.0.101) and [.NET 10.0.16](https://github.com/dotnet/core/blob/main/release-notes/10.0/10.0.16/10.0.16.md) (SDKs 10.0.116 and 10.0.405). The release index now marks both .NET 8 and .NET 9 as `eol` as of November 10, 2026, so 8.0.34 and 9.0.23 were their last patches. Neither line gets a fix for anything below.

## The one to patch today: CVE-2026-135352

The list is long (24 CVEs for 11.0.1, 23 for 10.0.16), and most of them are ASP.NET Core denial-of-service fixes in MVC model binding, SignalR, Blazor, Kestrel HTTP/2 and HTTP/3, and Identity passkeys. The one that stands out is [CVE-2026-135352](https://github.com/dotnet/announcements/issues/535): a use-after-free (CWE-416) in MsQuic's receive path during QUIC path updates. It is rated Critical, CVSS 9.8, network-reachable with no privileges and no user interaction.

It affects .NET QUIC support on Windows (x86, x64, Arm64), which is what `System.Net.Quic` and HTTP/3 in Kestrel and `HttpClient` run on. The patched runtime packs are 10.0.16 and 11.0.1; every 10.0.x up to 10.0.15 and 11.0.0 are affected. A second MsQuic RCE, [CVE-2026-139922](https://github.com/dotnet/announcements/issues/536) (CVSS 8.1), is fixed in the same update, along with [CVE-2026-133293](https://github.com/dotnet/announcements/issues/533) (CVSS 8.1), a buffer lifetime bug in async socket operations on Windows.

If a Windows service has HTTP/3 enabled, it is reachable over QUIC:

```csharp
// .NET 10 / 11, Kestrel on Windows: this endpoint accepts QUIC traffic
builder.WebHost.ConfigureKestrel(options =>
{
    options.ListenAnyIP(5001, listen =>
    {
        listen.Protocols = HttpProtocols.Http1AndHttp2AndHttp3;
        listen.UseHttps();
    });
});
```

Self-contained and single-file apps carry their own runtime, so they need a rebuild against the new runtime pack, not only a server update. Check what actually runs:

```bash
dotnet --list-runtimes
# Microsoft.NETCore.App 10.0.16 [...]
# Microsoft.NETCore.App 11.0.1 [...]
```

## A .NET 10 SDK fix you install per feature band

[CVE-2026-136567](https://github.com/dotnet/announcements/issues/548) (CVSS 7.5) only appears in the .NET 10 notes. NuGet compared package source mapping patterns with culture-sensitive string comparison, so under some cultures a package could be restored from a source your `packageSourceMapping` was meant to exclude. The fix is in SDK 10.0.116 for the 10.0.1xx band and 10.0.405 for everything from 10.0.200 up. Each installed feature band is a separate servicing line, so a CI image with both a 10.0.1xx and a 10.0.4xx SDK needs both updated. The advisory also calls out updating Visual Studio when the SDK came with it; 18.12.2 and 18.13.0 carry SDK 11.0.101.

## The Enum.Equals JIT bug is gone

11.0.1 also carries the non-security backport [dotnet/runtime#137392](https://github.com/dotnet/runtime/pull/137392), confirmed in the `v11.0.0...v11.0.1` compare. That is the JIT fix for `enumValue.Equals(nullableEnum)` throwing `NullReferenceException` in optimized code, which broke iText, Testcontainers.Kafka and the Open XML SDK on 11.0.0. If you followed the workarounds in [the earlier write-up](/2026/12/fix-nullreferenceexception-enum-equals-nullable-enum-on-dotnet-11/), such as `DOTNET_JITMinOpts=1` or holding a service on `net10.0`, 11.0.1 is the point to remove them.

## What to do this week

Update to runtime 11.0.1 or 10.0.16, plus SDK 11.0.101, 10.0.116 or 10.0.405 depending on your band, and rebuild self-contained deployments and container images. If anything in production still runs .NET 8 or 9, this month's MsQuic and ASP.NET Core fixes are the first that will never reach it. Moving to .NET 10 (LTS) or .NET 11 is now the only patch path.
