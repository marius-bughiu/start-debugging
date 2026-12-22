---
title: "Fix: IDX14100: JWT is not well formed, there are no dots (.) in ASP.NET Core"
description: "If the token is a valid JWT, IDX14100 usually hides a Microsoft.IdentityModel version mismatch. Read the inner exception, then align the packages or fix the client."
pubDate: 2026-12-22
template: error-page
tags:
  - "errors"
  - "aspnetcore"
  - "jwt"
  - "nuget"
  - "dotnet-11"
---

If ASP.NET Core rejects a token with `IDX14100: JWT is not well formed, there are no dots (.)`, look at the **inner exception** first. If it is a `MissingMethodException`, your token is fine: `Microsoft.IdentityModel.Tokens` is newer than `Microsoft.IdentityModel.JsonWebTokens`, and you fix it by moving all `Microsoft.IdentityModel.*` packages to one version. If there is no inner exception, or it repeats IDX14100, the message is literal: the client sent something that is not a JWT, such as `Bearer undefined` or an opaque access token.

The error often shows up after moving from .NET 7 or earlier to .NET 8, 9, 10 or 11, because `AddJwtBearer` switched to a different token handler in .NET 8. I ran the cases below through `TestServer` with `Microsoft.AspNetCore.Authentication.JwtBearer` versions from 7.0.20 to 11.0.0. The 11.0.0 package ran on ASP.NET Core 11.0.0. The older packages ran in a `net10.0` app on the 10.0.10 runtime, so those results isolate the package versions, not the older runtimes. Everything ran on macOS.

## The error in context

This is the log from JwtBearer 8.0.11 when the client sends `Authorization: Bearer undefined`:

```text
info: Microsoft.AspNetCore.Authentication.JwtBearer.JwtBearerHandler[1]
      Failed to validate the token.
      Microsoft.IdentityModel.Tokens.SecurityTokenMalformedException: IDX14100: JWT is not well formed, there are no dots (.).
      The token needs to be in JWS or JWE Compact Serialization Format. (JWS): 'EncodedHeader.EndcodedPayload.EncodedSignature'. (JWE): 'EncodedProtectedHeader.EncodedEncryptedKey.EncodedInitializationVector.EncodedCiphertext.EncodedAuthenticationTag'.
```

The client only sees this:

```text
HTTP/1.1 401 Unauthorized
WWW-Authenticate: Bearer error="invalid_token"
```

The log entry is written at `Information` level. The default `appsettings.json` template sets `Microsoft.AspNetCore` to `Warning`, so you may not see it at all until you raise the level for `Microsoft.AspNetCore.Authentication`.

## Why a valid token can report no dots

There are three separate things going on.

**The handler changed in .NET 8.** Up to .NET 7, `JwtBearerHandler` used `JwtSecurityTokenHandler`. Since .NET 8 it uses `JsonWebTokenHandler` by default, which is [a documented breaking change](https://learn.microsoft.com/en-us/dotnet/core/compatibility/aspnet-core/8.0/securitytoken-events). The same bad token gives a different message on each side. With JwtBearer 7.0.20, `Bearer undefined` logged `No SecurityTokenValidator available for token.` With 8.0.11 it logged IDX14100. So a client bug you had before the upgrade can look like a new one.

**Old versions put the wrong label on every read failure.** In `Microsoft.IdentityModel.JsonWebTokens` before 7.6.1, `JsonWebTokenHandler` caught any exception thrown while reading the token and rethrew it as IDX14100. That includes one dot instead of two, a header that is not Base64Url, and a claim with the wrong JSON type. [PR #2618](https://github.com/AzureAD/azure-activedirectory-identitymodel-extensions-for-dotnet/pull/2618) removed the wrapper, and the changelog lists it under 7.6.1.

**A version mismatch throws while reading the token.** `JsonWebTokens` calls internal methods in `Microsoft.IdentityModel.Tokens`, and those are not a stable contract between releases. If NuGet gives you a newer `Tokens` with an older `JsonWebTokens`, the call fails with `MissingMethodException`. The old wrapper then turns that into "there are no dots".

The second point is why JwtBearer 8.0.x is affected so often. The 8.0.1 package depends on IdentityModel 7.1.2, and so did every later 8.0.x package I checked up to 8.0.28. Version 8.0.29 is the first one I found that resolves 7.7.3.

## Reproduce it with a valid token

Two package references are enough:

```xml
<!-- net10.0 project: restores without a version conflict, rejects every JWT -->
<ItemGroup>
  <PackageReference Include="Microsoft.AspNetCore.Authentication.JwtBearer" Version="8.0.11" />
  <PackageReference Include="Microsoft.IdentityModel.Tokens" Version="8.0.1" />
</ItemGroup>
```

NuGet allows this because `JsonWebTokens` 7.1.2 asks for `Tokens` >= 7.1.2, and 8.0.1 satisfies that. The build succeeds too. Then a correctly signed, unexpired HS256 token returns `401`, with this exception chain:

```text
SecurityTokenMalformedException: IDX14100: JWT is not well formed, there are no dots (.).
  MissingMethodException: Method not found: 'Byte[] Microsoft.IdentityModel.Tokens.Base64UrlEncoder.UnsafeDecode(System.ReadOnlyMemory`1<Char>)'.
```

I then changed one version at a time, using both a static signing key and an `Authority` with a fake metadata endpoint:

| JwtBearer | Extra reference | Valid token, static key | Valid token, `Authority` |
| --- | --- | --- | --- |
| 8.0.11 | none, or `Tokens` 7.2.0 / 7.3.1 | 200 | 200 |
| 8.0.11 | `Tokens` 7.4.0, 7.5.0 or 7.7.1 | 401, IDX14100 | 401, IDX14100 |
| 8.0.11 | `JsonWebTokens` 8.19.2 | 200 | 401, IDX10500 |
| 8.0.11 | `System.IdentityModel.Tokens.Jwt` 8.0.1 or 8.19.2 | 200 | 401, IDX10500 |
| 8.0.11 | `Protocols.OpenIdConnect` 8.19.2 | 200 | 200 |
| 10.0.0 | `Tokens` 8.1.0 or 8.2.0 | 401, bare `MissingMethodException` | same |
| 10.0.0 | `Tokens` 8.4.0 to 8.19.2 | 401, IDX14102 | 401, IDX14102 |
| 10.0.0 | `Tokens` + `Protocols.OpenIdConnect` 8.19.2 | 200 | 200 |
| 10.0.10 | `Tokens` 8.19.2 | 200 | 200 |

Two rows deserve attention:

- **.NET 10 has the same bug under another number.** JwtBearer 10.0.0 brings IdentityModel 8.0.1, which no longer has the wrapper. The mismatch therefore appears as `IDX14102: Unable to decode the header`, again with a `MissingMethodException` inside.
- **A partial fix moves the error.** Raising only `JsonWebTokens` or `System.IdentityModel.Tokens.Jwt` cures IDX14100, but with an `Authority` the 7.1.2 `Protocols.OpenIdConnect` package no longer loads the signing keys properly. You get `IDX10500: Signature validation failed. No security keys were provided` instead.

## Fix 1: put every IdentityModel package on one version

Start with what was actually restored:

```bash
# .NET SDK 8 or later
dotnet list package --include-transitive
```

A broken project looks like this, with two different versions in the same family:

```text
> Microsoft.IdentityModel.Abstractions                 8.19.0
> Microsoft.IdentityModel.JsonWebTokens                8.0.1
> Microsoft.IdentityModel.Logging                      8.19.0
> Microsoft.IdentityModel.Protocols                    8.0.1
> Microsoft.IdentityModel.Protocols.OpenIdConnect      8.0.1
> System.IdentityModel.Tokens.Jwt                      8.0.1
```

`dotnet nuget why <project> Microsoft.IdentityModel.Tokens` then shows which package asked for the newer one. From here you have three options, best first.

**Remove the direct reference.** If your project references `Microsoft.IdentityModel.Tokens` only to use `SymmetricSecurityKey` or `TokenValidationParameters`, you do not need it. JwtBearer already brings it in at a matching version.

**Update JwtBearer to the latest patch of your major version.** Recent patches moved to newer IdentityModel packages: 8.0.29 resolves 7.7.3, while 9.0.18, 10.0.10 and 11.0.0 all resolve 8.19.2. This helps only if nothing else still pulls `Tokens` past that version.

**Reference `Protocols.OpenIdConnect` at the version you need.** It sits at the top of the dependency chain, so it raises everything below it:

```xml
<!-- JwtBearer 8.0.11 with the whole IdentityModel family on 8.19.2 -->
<ItemGroup>
  <PackageReference Include="Microsoft.AspNetCore.Authentication.JwtBearer" Version="8.0.11" />
  <PackageReference Include="Microsoft.IdentityModel.Protocols.OpenIdConnect" Version="8.19.2" />
</ItemGroup>
```

With that single extra line, all seven packages resolved to 8.19.2 and both token types returned `200`.

In a solution that uses central package management, share one property and turn on transitive pinning, so no project can drift:

```xml
<!-- Directory.Packages.props -->
<Project>
  <PropertyGroup>
    <ManagePackageVersionsCentrally>true</ManagePackageVersionsCentrally>
    <CentralPackageTransitivePinningEnabled>true</CentralPackageTransitivePinningEnabled>
    <IdentityModelVersion>8.19.2</IdentityModelVersion>
  </PropertyGroup>
  <ItemGroup>
    <PackageVersion Include="Microsoft.AspNetCore.Authentication.JwtBearer" Version="8.0.11" />
    <PackageVersion Include="Microsoft.IdentityModel.Tokens" Version="$(IdentityModelVersion)" />
    <PackageVersion Include="Microsoft.IdentityModel.Protocols.OpenIdConnect" Version="$(IdentityModelVersion)" />
  </ItemGroup>
</Project>
```

Pinning cuts both ways. If you pin only `Microsoft.IdentityModel.Tokens` to silence a vulnerability warning, you create exactly the mismatch described here.

## Fix 2: find out what the client really sent

If the packages match, the token is the problem. These are the results for malformed input. JwtBearer 10.0.16 and 11.0.0 gave the same results, as did 8.0.29:

| What arrives | JwtBearer 8.0.11 | JwtBearer 10.0.16 / 11.0.0 |
| --- | --- | --- |
| `Bearer undefined`, `Bearer null` | IDX14100 | IDX14100 |
| `Bearer <opaque token>` | IDX14100 | IDX14100 |
| Token with its dots still URL-encoded (`%2E`) | IDX14100 | IDX14100 |
| `Bearer Bearer <jwt>` | IDX14100, inner IDX14102 | IDX14102 |
| `Bearer "<jwt>"` (quoted) | IDX14100, inner IDX14102 | IDX14102 |
| `Bearer {"accessToken":"<jwt>"}` | IDX14100, inner IDX14102 | IDX14102 |
| Token without a signature part | IDX14100, inner IDX14120 | IDX14120 |
| `iat` claim is a string | IDX14100, inner IDX14101 | IDX14101 |
| `<jwt>` with no scheme, or `Bearer` with nothing after it | 401, no exception | 401, no exception |

A doubled `Bearer` prefix is commonly suggested as the cause of IDX14100. That holds only for the older packages. On current versions it gives IDX14102, so a plain IDX14100 there means the string has no usable dot in it.

To see which row you are in without writing credentials to the log, record the shape of the header and the innermost exception:

```csharp
// .NET 11, C# 14, Microsoft.AspNetCore.Authentication.JwtBearer 11.0.0
options.Events = new JwtBearerEvents
{
    OnAuthenticationFailed = context =>
    {
        var logger = context.HttpContext.RequestServices
            .GetRequiredService<ILoggerFactory>().CreateLogger("JwtDiagnostics");

        string header = context.Request.Headers.Authorization.ToString();
        logger.LogWarning(
            "JWT rejected. Header length {Length}, dots {Dots}, spaces {Spaces}, quoted {Quoted}. Cause: {Cause}",
            header.Length, header.Count(c => c == '.'), header.Count(c => c == ' '),
            header.Contains('"'), context.Exception.GetBaseException().Message);

        return Task.CompletedTask;
    }
};
```

For `Bearer undefined` it printed:

```text
JWT rejected. Header length 16, dots 0, spaces 1, quoted False. Cause: IDX14100: JWT is not well formed, there are no dots (.). ...
```

How to read it:

- **Length 11 or 16, no dots.** The header is `Bearer null` or `Bearer undefined`. The JavaScript client read the token before login finished, or under the wrong storage key.
- **Longer, no dots.** It is an opaque token. Some identity providers issue one when you do not request an audience for your API. The bearer tokens from `MapIdentityApi` are also [not JWTs](https://learn.microsoft.com/en-us/aspnet/core/security/authentication/identity-api-authorization), so `AddJwtBearer` cannot read them. Use `AddBearerToken` for those.
- **Two dots, two spaces.** The prefix is doubled. This is common in Swagger UI, where an `Http` security scheme adds `Bearer` for you.
- **Two dots, quoted.** The client used the raw JSON response body as the token. Deserialize it first.

If you read the token yourself from a cookie, the scheme prefix is yours to remove. The handler strips `Bearer ` only from the `Authorization` header, not from `context.Token`:

```csharp
// .NET 11, C# 14: goes next to OnAuthenticationFailed above
OnMessageReceived = context =>
{
    string? cookie = context.Request.Cookies["access_token"];
    if (!string.IsNullOrEmpty(cookie))
    {
        const string prefix = "Bearer ";
        context.Token = cookie.StartsWith(prefix, StringComparison.OrdinalIgnoreCase)
            ? cookie[prefix.Length..].Trim()
            : cookie;
    }
    return Task.CompletedTask;
}
```

## Gotchas and lookalikes

- **`UseSecurityTokenValidators = true` is not a fix.** It brings back the pre-.NET 8 handler and is often recommended for this error. With mismatched packages (JwtBearer 8.0.11, `Tokens` 8.0.1) the same valid token still got a `401`, now with `IDX10225: Lifetime validation failed. The token is missing an Expiration Time`. The `exp` claim was there. The old handler could not read it with mismatched assemblies either.
- **With that option on, a malformed token raises no event.** In my run on 11.0.0, `OnAuthenticationFailed` never fired for `Bearer undefined`, so your diagnostics go quiet while the `401` stays.
- **A token that decodes on jwt.io proves nothing about your packages.** It only rules out the client-side causes.
- **The build gives no hint.** No mismatched combination above produced a version conflict from restore or the compiler. If you want protection, add an integration test that sends one valid token to a protected endpoint.
- **A 401 with no exception in the log is a different problem.** The handler did not run or found no token. See [why a valid JWT still returns 401](/2026/06/fix-aspnetcore-jwt-returns-401-even-with-valid-token/).

## Related

- [Setting up JWT bearer authentication in a minimal API](/2026/07/how-to-set-up-jwt-bearer-authentication-in-a-minimal-api-in-aspnetcore-11/) is the clean baseline to compare your configuration with.
- [Validating a JWT's issuer, audience and lifetime](/2026/06/how-to-validate-a-jwts-issuer-audience-and-lifetime-in-aspnetcore-11/) covers the errors you may see once the token can be read.
- [Why your bearer token is ignored in Scalar](/2026/01/scalar-in-asp-net-core-why-your-bearer-token-is-ignored-net-10/) handles the case where the header never leaves the API explorer.
- [Migrating a solution to central package management](/2026/08/migrate-a-dotnet-solution-to-central-package-management-with-directory-packages-props/) explains the `Directory.Packages.props` setup used above.

## Sources

- [Security token events return a JsonWebToken](https://learn.microsoft.com/en-us/dotnet/core/compatibility/aspnet-core/8.0/securitytoken-events), the .NET 8 breaking change.
- [Issue #2577: Method not found when reading a JWT](https://github.com/AzureAD/azure-activedirectory-identitymodel-extensions-for-dotnet/issues/2577), the same `UnsafeDecode` failure reported by a user.
- [PR #2618: Fix over-reporting of IDX14100](https://github.com/AzureAD/azure-activedirectory-identitymodel-extensions-for-dotnet/pull/2618) and the [IdentityModel changelog](https://github.com/AzureAD/azure-activedirectory-identitymodel-extensions-for-dotnet/blob/dev/CHANGELOG.md).
- [`JsonWebToken.cs` at 8.19.2](https://github.com/AzureAD/azure-activedirectory-identitymodel-extensions-for-dotnet/blob/8.19.2/src/Microsoft.IdentityModel.JsonWebTokens/JsonWebToken.cs), where IDX14100 and IDX14102 are thrown.
- [dotnet/aspnetcore#52286](https://github.com/dotnet/aspnetcore/issues/52286), a .NET 8 upgrade report where the inner exception shows a leftover `Bearer ` prefix.
- The Stack Overflow question [IDX14100: JWT is not well formed](https://stackoverflow.com/questions/79478683).
