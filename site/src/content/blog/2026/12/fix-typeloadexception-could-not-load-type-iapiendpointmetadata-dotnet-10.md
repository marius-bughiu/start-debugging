---
title: "Fix: TypeLoadException \"Could not load type 'Microsoft.AspNetCore.Http.Metadata.IApiEndpointMetadata'\" after upgrading to .NET 10"
description: "IApiEndpointMetadata only existed in .NET 10 Preview 7. A package built against that preview, usually Scalar.AspNetCore 2.7.x, throws on GA. Update Scalar.AspNetCore to 2.8.0 or later."
pubDate: 2026-12-17
template: error-page
tags:
  - "errors"
  - "dotnet"
  - "dotnet-10"
  - "aspnet-core"
  - "openapi"
---

If an ASP.NET Core app crashes on .NET 10 with `System.TypeLoadException: Could not load type 'Microsoft.AspNetCore.Http.Metadata.IApiEndpointMetadata'`, a NuGet package in your app was compiled against .NET 10 Preview 7, the only build of ASP.NET Core where that interface existed. In practice the package is almost always `Scalar.AspNetCore` 2.7.0 to 2.7.4. Update it to 2.8.0 or later (3.x is current) and the error is gone. Nothing in your own code needs to change.

Everything below was reproduced on .NET SDK 10.0.302 with ASP.NET Core runtime 10.0.10 (osx-arm64, Apple M4), `Microsoft.AspNetCore.OpenApi` 10.0.0, and every `Scalar.AspNetCore` release from 2.7.0 to 2.11.10 plus 3.5.2. The failure is a metadata mismatch inside a managed assembly, so it is the same on Windows, Linux, and in containers.

## The error in context

Depending on your middleware, it shows up either at startup or on the first request. With `UseAuthorization()` in the pipeline, the authorization middleware builds its policy cache from every endpoint when the host starts, so the app never comes up:

```
crit: Microsoft.AspNetCore.Hosting.Diagnostics[6]
      Application startup exception
      System.TypeLoadException: Could not load type 'Microsoft.AspNetCore.Http.Metadata.IApiEndpointMetadata' from assembly 'Microsoft.AspNetCore.Http.Abstractions, Version=10.0.0.0, Culture=neutral, PublicKeyToken=adb9793829ddae60'.
         at Microsoft.AspNetCore.Http.Generated.<GeneratedRouteBuilderExtensions_g>F1CF4A868CB56A5BF97597F10D6C8538B691269B18EC257D6C3A7AE7A339203A4__GeneratedRouteBuilderExtensionsCore.<>c.<MapGet0>b__2_0(MethodInfo methodInfo, RequestDelegateFactoryOptions options)
         at Microsoft.AspNetCore.Routing.RouteEndpointDataSource.CreateRouteEndpointBuilder(RouteEntry entry, RoutePattern groupPrefix, IReadOnlyList`1 groupConventions, IReadOnlyList`1 groupFinallyConventions)
         at Microsoft.AspNetCore.Routing.RouteEndpointDataSource.GetGroupedEndpoints(RouteGroupContext context)
         at Microsoft.AspNetCore.Routing.RouteGroupBuilder.GroupEndpointDataSource.GetGroupedEndpointsWithNullablePrefix(...)
         at Microsoft.AspNetCore.Routing.CompositeEndpointDataSource.CreateEndpointsUnsynchronized()
         at Microsoft.AspNetCore.Routing.CompositeEndpointDataSource.EnsureEndpointsInitialized()
         at Microsoft.AspNetCore.Routing.CompositeEndpointDataSource.get_Endpoints()
         at Microsoft.AspNetCore.Routing.DataSourceDependentCache`1.Initialize()
         ...
         at Microsoft.AspNetCore.Authorization.Policy.AuthorizationPolicyCache..ctor(EndpointDataSource dataSource)
         ...
         at Microsoft.AspNetCore.Hosting.GenericWebHostService.StartAsync(CancellationToken cancellationToken)
```

Without authorization, the host starts and the first request that makes routing materialize its endpoints fails with a 500 and the same exception logged under `Microsoft.AspNetCore.Server.Kestrel[13]`.

Two details in that trace are the clue. The top frame is `GeneratedRouteBuilderExtensions_g...MapGet0`, which is code emitted by the minimal API Request Delegate Generator (RDG), not code you wrote. And the hash `F1CF4A868CB56A5BF97597F10D6C8538B691269B18EC257D6C3A7AE7A339203A4` is identical in the Stack Overflow report and in the repro below, because it identifies a source file inside the Scalar package, not inside your project.

## Why this happens

`IApiEndpointMetadata` was added in .NET 10 Preview 7 as part of the change that stops cookie authentication from redirecting API endpoints to a login page ([dotnet/aspnetcore#62894](https://github.com/dotnet/aspnetcore/pull/62894)). API review then renamed it before RC1 in [dotnet/aspnetcore#63283](https://github.com/dotnet/aspnetcore/pull/63283), merged on 2025-08-16. The shipped type is `IDisableCookieRedirectMetadata`, joined by `IAllowCookieRedirectMetadata` for the opt-out. In .NET 10 GA and every servicing release, `IApiEndpointMetadata` does not exist.

The RDG emits a small file-local class that implements this marker interface into every generated `GeneratedRouteBuilderExtensions.g.cs`. With the GA generator (version 10.0.10 here) it looks like this:

```csharp
// Emitted by Microsoft.AspNetCore.Http.RequestDelegateGenerator 10.0.10
file sealed class DisableCookieRedirectMetadata : IDisableCookieRedirectMetadata
{
    public static readonly DisableCookieRedirectMetadata Instance = new();

    private DisableCookieRedirectMetadata()
    {
    }

    public static void AddMetadataIfMissing(EndpointBuilder builder)
    {
        if (!builder.Metadata.Any(m => m is IDisableCookieRedirectMetadata))
        {
            builder.Metadata.Add(Instance);
        }
    }
}
```

The Preview 7 generator emitted the same shape against `IApiEndpointMetadata`. A library that turns on the RDG (libraries do this to stay trimming and [Native AOT compatible](/2026/04/how-to-use-native-aot-with-aspnetcore-minimal-apis/)) and was compiled with the Preview 7 SDK ships that type reference baked into its IL. Restoring the package on .NET 10 GA does not recompile it. When routing builds the endpoint and calls the generated metadata callback, the runtime tries to resolve `Microsoft.AspNetCore.Http.Metadata.IApiEndpointMetadata` in the GA `Microsoft.AspNetCore.Http.Abstractions` assembly, finds nothing, and throws. It is a classic [binary breaking change](/2026/10/what-is-the-difference-between-a-source-breaking-and-a-binary-breaking-change-in-a-dotnet-library/): legal between previews, fatal for anyone who shipped a binary built against one.

Scalar.AspNetCore added a `net10.0` target in 2.7.0, during the Preview 7 window, and `MapScalarApiReference()` maps its UI with `MapGet` through the RDG. I downloaded every 2.7.x to 2.11.x package from nuget.org and checked the `lib/net10.0/Scalar.AspNetCore.dll` metadata for each interface name:

| Scalar.AspNetCore | Packed | References `IApiEndpointMetadata` | References `IDisableCookieRedirectMetadata` |
| --- | --- | --- | --- |
| 2.6.x and earlier | - | no `net10.0` target, not affected | - |
| 2.7.0 | 2025-08-22 | yes | no |
| 2.7.1, 2.7.2 | 2025-08-25 | yes | no |
| 2.7.3 | 2025-09-08 | yes | no |
| 2.7.4 | 2025-09-09 | yes | no |
| 2.8.0 | 2025-09-09 | no | yes |
| 2.8.1 to 2.11.10 | 2025-09 to 2025-12 | no | yes |

Packages before 2.7.0 do not crash because NuGet picks their `net9.0` assembly, which was compiled against the ASP.NET Core 9 shared framework and never referenced the preview interface.

## Minimal repro

```xml
<!-- .NET 10, SDK 10.0.302, ASP.NET Core runtime 10.0.10 -->
<Project Sdk="Microsoft.NET.Sdk.Web">
  <PropertyGroup>
    <TargetFramework>net10.0</TargetFramework>
    <Nullable>enable</Nullable>
    <ImplicitUsings>enable</ImplicitUsings>
  </PropertyGroup>
  <ItemGroup>
    <PackageReference Include="Microsoft.AspNetCore.OpenApi" Version="10.0.0" />
    <PackageReference Include="Scalar.AspNetCore" Version="2.7.2" />
  </ItemGroup>
</Project>
```

```csharp
// .NET 10, C# 14, Scalar.AspNetCore 2.7.2
using Scalar.AspNetCore;

var builder = WebApplication.CreateBuilder(args);
builder.Services.AddOpenApi();
builder.Services.AddAuthorization();

var app = builder.Build();
app.UseAuthorization();
app.MapOpenApi();
app.MapScalarApiReference();
app.MapGet("/hello", () => "world");

await app.StartAsync();
using var http = new HttpClient { BaseAddress = new Uri(app.Urls.First()) };
Console.WriteLine((int)(await http.GetAsync("/scalar")).StatusCode);
await app.StopAsync();
```

`dotnet run` with 2.7.2 logs `Application startup exception` and the `TypeLoadException` above. Remove `AddAuthorization()` and `UseAuthorization()` and the host starts, but the `/scalar` request returns `500`. Results on runtime 10.0.10, same code, only the package version changed:

| Scalar.AspNetCore | `/scalar` status |
| --- | --- |
| 2.7.2 | `TypeLoadException`, 500 |
| 2.7.4 | `TypeLoadException`, 500 |
| 2.8.0 | 200 |
| 3.5.2 | 200 |

## Fix 1: update Scalar.AspNetCore

Bump the package to any version at or above 2.8.0. If there is no reason to pin an old line, take the latest:

```bash
# .NET SDK 10.0.302
dotnet add package Scalar.AspNetCore
```

With [Central Package Management](/2026/08/migrate-a-dotnet-solution-to-central-package-management-with-directory-packages-props/), as in the Stack Overflow question, the version lives in `Directory.Packages.props`, not in the project file:

```xml
<!-- Directory.Packages.props, .NET 10 -->
<PackageVersion Include="Scalar.AspNetCore" Version="2.8.0" />
```

2.8.0 is the smallest change that fixes the crash. Going to 3.x is a major version and may need code changes in your `MapScalarApiReference` options, so read the Scalar changelog if you jump that far. Either way, rebuild and redeploy: the old `Scalar.AspNetCore.dll` sits in `bin` and in any published output until you do. If you deploy a container image, make sure the image is rebuilt, not just the project.

If you came here from the Scalar UI side of things, the guide to [serving OpenAPI docs with Scalar instead of Swagger UI](/2026/08/how-to-serve-openapi-docs-with-scalar-instead-of-swagger-ui-in-aspnetcore-11/) covers the current API surface.

## Fix 2: find the offending assembly when it is not Scalar

The stack trace names a generated type, not an assembly, so the first job is to find which DLL holds the stale reference. Three approaches, fastest first.

Search the build output for the interface name. Type names are stored as plain UTF-8 in the assembly's `#Strings` metadata heap, so a byte search works:

```bash
# macOS / Linux, from the project directory after a build
grep -a -l "IApiEndpointMetadata" bin/Debug/net10.0/*.dll
# bin/Debug/net10.0/Scalar.AspNetCore.dll
```

```powershell
# Windows PowerShell
Select-String -Path bin\Debug\net10.0\*.dll -Pattern IApiEndpointMetadata -List | Select-Object Path
```

Any hit other than nothing is a package built against Preview 7. The ASP.NET Core shared framework itself is not in `bin`, so you will not get false positives from it.

Or catch the exception and ask the runtime. `TypeLoadException.TargetSite` is the generated method that failed to compile, and its declaring type lives in the guilty assembly:

```csharp
// .NET 10, C# 14: temporary diagnostic around host start
try
{
    await app.StartAsync();
}
catch (TypeLoadException ex)
{
    Console.WriteLine($"Missing type: {ex.TypeName}");
    Console.WriteLine($"Thrown from:  {ex.TargetSite?.DeclaringType?.Assembly.FullName}");
    return;
}
```

With 2.7.2 this prints:

```
Missing type: Microsoft.AspNetCore.Http.Metadata.IApiEndpointMetadata
Thrown from:  Scalar.AspNetCore, Version=2.7.2.0, Culture=neutral, PublicKeyToken=null
```

Then confirm which package version brings that assembly in, including transitive references:

```bash
# .NET SDK 10.0.302
dotnet package list --include-transitive
```

```
   Top-level Package                   Requested   Resolved
   > Microsoft.AspNetCore.OpenApi      10.0.0      10.0.0
   > Scalar.AspNetCore                 2.7.2       2.7.2
```

On older SDKs the command is `dotnet list package --include-transitive`. If the assembly comes from a transitive dependency, `bin/Debug/net10.0/<App>.deps.json` shows which package owns the DLL under `"targets"` (look for `"lib/net10.0/<Name>.dll"`), and you can override it with a direct `PackageReference` to a fixed version. If no fixed version exists, the package author has to rebuild with the GA SDK. There is no binding redirect or shim that can bring back a type the framework no longer contains, so until a fixed build exists the only workaround is to stop calling the API that maps the affected endpoint.

## Gotchas and lookalikes

- **"It worked on my machine but fails in CI or Docker."** A floating version (`2.*` with `CentralPackageFloatingVersionsEnabled`) or a lock file that pins 2.7.x in one environment but not in another produces exactly this split. Check `packages.lock.json` and the resolved version in `obj/project.assets.json`, not just the version you think you asked for.
- **`Microsoft.AspNetCore.Http` 2.3.0 in the project.** The question's project also references this ancient package. It is not what causes this crash, but a 2.x ASP.NET Core package has no business in a `net10.0` project that already has the shared framework, so remove it while you are there.
- **Your own code referencing `IApiEndpointMetadata`.** If you wrote against the Preview 7 API, you get a compile error (`CS0246` or `CS0234`), not a `TypeLoadException`. Switch to `IDisableCookieRedirectMetadata`, or use the `DisableCookieRedirect()` extension. The background on what that metadata does is in the post on [why API endpoints return 401 instead of redirecting to the login page on .NET 10](/2026/09/fix-aspnetcore-api-endpoints-return-401-instead-of-redirecting-to-login-dotnet-10/). Some documentation written during Preview 7 still uses the old name, which is why searches for it keep landing on stale pages.
- **Other `TypeLoadException` and `MissingMethodException` after upgrades.** Same family, different missing member. The general method (find the assembly, find who compiled it against what) is in [fixing "Could not load file or assembly" in a published app](/2026/05/fix-could-not-load-file-or-assembly-in-published-app/), and a recent concrete case is the [OpenAI 2.14 TypeLoadException fixed in Microsoft.Extensions.AI 10.10.1](/2026/09/microsoft-extensions-ai-10-10-1-fixes-openai-2-14-typeloadexception/).
- **Packages built against RC1 or RC2 are fine.** Scalar 2.8.0 was packed on RC1 day and runs on 10.0.10 without issue, because the cookie-redirect interfaces did not change again after the rename. The trap is specifically Preview 7.

## Related

- [Why ASP.NET Core API endpoints return 401 instead of redirecting to login on .NET 10](/2026/09/fix-aspnetcore-api-endpoints-return-401-instead-of-redirecting-to-login-dotnet-10/)
- [How to serve OpenAPI docs with Scalar instead of Swagger UI](/2026/08/how-to-serve-openapi-docs-with-scalar-instead-of-swagger-ui-in-aspnetcore-11/)
- [Source-breaking vs binary-breaking changes in a .NET library](/2026/10/what-is-the-difference-between-a-source-breaking-and-a-binary-breaking-change-in-a-dotnet-library/)
- [Fix "Could not load file or assembly" in a published .NET app](/2026/05/fix-could-not-load-file-or-assembly-in-published-app/)
- [Native AOT with ASP.NET Core minimal APIs](/2026/04/how-to-use-native-aot-with-aspnetcore-minimal-apis/)

## Sources

- [Stack Overflow: Could not load type 'Microsoft.AspNetCore.Http.Metadata.IApiEndpointMetadata'](https://stackoverflow.com/questions/79821351), the original report and the accepted "upgrade Scalar" answer.
- [dotnet/aspnetcore#62894: Avoid cookie login redirects for known API endpoints](https://github.com/dotnet/aspnetcore/pull/62894), where `IApiEndpointMetadata` was introduced for Preview 7.
- [dotnet/aspnetcore#63283: Address API review feedback for what was IApiEndpointMetadata](https://github.com/dotnet/aspnetcore/pull/63283), the rename to `IDisableCookieRedirectMetadata` in RC1.
- [aspnet/Announcements#525: Cookie login redirects are disabled for known API endpoints](https://github.com/aspnet/Announcements/issues/525), the breaking-change notice.
- [Scalar.AspNetCore on NuGet](https://www.nuget.org/packages/Scalar.AspNetCore), version history and the package files inspected above.
- [Request Delegate Generator overview on Microsoft Learn](https://learn.microsoft.com/aspnet/core/fundamentals/aot/request-delegate-generator/rdg), what the generator emits and when it runs.
