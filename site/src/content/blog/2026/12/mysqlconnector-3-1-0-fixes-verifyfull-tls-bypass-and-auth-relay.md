---
title: "MySqlConnector 3.1.0: SslMode=VerifyFull Was Not Verifying Enough"
description: "MySqlConnector 3.1.0 fixes two high-severity TLS flaws in VerifyCA and VerifyFull, plus a Windows credential leak. NuGet audit does not flag 3.0.0 yet, and MariaDB zero-configuration TLS is now opt-in."
pubDate: 2026-12-27
tags:
  - "mysql"
  - "mariadb"
  - "security"
  - "dotnet"
---

[MySqlConnector 3.1.0](https://github.com/mysql-net/MySqlConnector/releases/tag/3.1.0), released on December 25, 2026, fixes three security issues in the ADO.NET driver for MySQL and MariaDB. Two are rated high, and they affect the people who did the careful thing: setting `SslMode` to `VerifyCA` or `VerifyFull`. Version 3.0.0 is affected by all three, and 3.1.0 is the only patched version the advisories list.

## Two ways past certificate verification

**[Forged certificates with `SslCa`](https://github.com/mysql-net/MySqlConnector/security/advisories/GHSA-w59r-f6h9-v29h)** (2.3.6 to 3.0.0). The driver checked only the last certificate in the chain the server sent, not the server's own. An attacker in the middle could send a forged certificate followed by your CA's public one, and the connection succeeded normally. Expired certificates passed too. You are exposed if the CA in `SslCa` is not also trusted by the operating system.

**[Authentication relay](https://github.com/mysql-net/MySqlConnector/security/advisories/GHSA-7mx5-fvfm-f6jj)** (2.4.0 to 3.0.0). To support MariaDB's zero-configuration TLS, an untrusted certificate was accepted provisionally and checked after login. By then the client had sent its authentication response, which an attacker could relay to the real server to log in as you. Your app sees `SSL Authentication Error`, but the attacker's session stays open.

The third issue, [rated medium](https://github.com/mysql-net/MySqlConnector/security/advisories/GHSA-jx6c-6rxp-3j2m), goes back to 0.47.0: an unverified server could request GSSAPI authentication and make a Windows client send an NTLMv2 response for the account running the process.

## NuGet audit will not tell you yet

I restored 3.0.0 with the .NET SDK 11.0.100 on December 27, and `dotnet list package --vulnerable` reported nothing. The advisories are published on the repository, but were not yet in the GitHub Advisory Database. A clean audit is not evidence that you are safe, so check the resolved version:

```bash
dotnet list package --include-transitive | grep MySqlConnector
```

Include the transitive packages, because EF Core providers bring the driver along. `Pomelo.EntityFrameworkCore.MySql` 9.0.0 resolves MySqlConnector 2.4.0 by default. A direct reference overrides it:

```xml
<PackageReference Include="MySqlConnector" Version="3.1.0" />
```

That combination restores and builds, but I did not run Pomelo queries against a server with it. It is a major version jump, so read the [3.0.0 breaking changes](https://github.com/mysql-net/MySqlConnector/releases/tag/3.0.0) and run your integration tests.

## Connections that may stop working

The fixes are strict by default, so some setups will fail after the upgrade:

- **MariaDB zero-configuration TLS** is now opt-in. A self-signed certificate that used to work with `VerifyFull` fails the handshake.
- **Revoked certificates** are rejected with `VerifyFull` and `SslCa`, unless `SkipCertificateRevocationCheck=True`.
- **GSSAPI logins** need `ServerSPN` if the connection string also has a password.

For the first one, prefer giving the client your CA:

```csharp
using MySqlConnector;

var builder = new MySqlConnectionStringBuilder
{
    Server = "db.internal",
    UserID = "app",
    Database = "shop",
    SslMode = MySqlSslMode.VerifyFull,
    SslCa = "/etc/ssl/mariadb/ca.pem",
};
```

`DeferCertificateValidation=True` restores the old behavior, but the [documentation](https://mysqlconnector.net/connection-options/) is clear that the relay remains possible when you enable it. It also can't be combined with `SslCa`.

One change is unrelated to TLS: a command now throws `InvalidOperationException` when its ambient `TransactionScope` has already completed, for example after a timeout. Previously it ran, and committed, outside any transaction. If that exception appears after upgrading, it is showing you writes that were never protected.

If you are on `SslMode=Preferred`, the default, or `Required`, the two high-severity issues are out of scope for a worse reason: those modes never authenticate the server at all.
