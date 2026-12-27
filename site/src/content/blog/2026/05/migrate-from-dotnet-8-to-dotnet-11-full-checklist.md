---
title: "Migrate from .NET 8 to .NET 11: the full checklist"
description: "Move from .NET 8 to .NET 11 with a stable SDK, check breaking changes, run a published ASP.NET Core health endpoint and plan rollback."
pubDate: 2026-05-28
updatedDate: 2026-11-02
template: migration
tags:
  - "migration"
  - "dotnet-8"
  - "dotnet-11"
  - "csharp-14"
  - "ef-core-11"
---

**Correction — 2 November 2026:** .NET 11 was incorrectly described as a released LTS version. This checklist also corrects SDK pinning, package selection, hosting, serialization, EF collection queries, locking, and rollback advice. Earlier claims of migration results were not supported by recorded tests.

.NET 8 support ended on **10 November 2026**. [Microsoft’s support policy](https://dotnet.microsoft.com/en-us/platform/support/policy/dotnet-core) lists the same end date for .NET 10 LTS and .NET 11 STS, **14 November 2028**. Keep the chosen runtime patched and redeploy your app. Installing a new SDK alone leaves deployed apps unchanged.

## 1. Capture the baseline and select the SDK

Record the deployed runtime, build SDK, operating system, package graph, test results, and representative production behavior. A green baseline helps find regressions but doesn't prove later failures are caused by the migration.

```bash
dotnet --info
dotnet --list-sdks
dotnet --version
dotnet restore
dotnet list package --include-transitive
dotnet test -c Release
```

Run the baseline in the solution directory before changing SDKs. Install a [stable .NET 11 SDK](https://dotnet.microsoft.com/en-us/download/dotnet/11.0) locally and in CI. Place this `global.json` at the solution root to [select the SDK](https://learn.microsoft.com/en-us/dotnet/core/tools/global-json). The project file selects the target framework.

```json
{
  "sdk": {
    "version": "11.0.100",
    "rollForward": "latestFeature",
    "allowPrerelease": false
  }
}
```

Run `dotnet --version` there. `latestFeature` selects the highest installed stable 11.0 SDK from 11.0.100 onward. For an exact SDK with a locked dependency graph, set `version` to the full SDK version installed in both environments and `rollForward` to `disable`. With only stable SDKs installed, an exact RC pin fails with “A compatible .NET SDK was not found”.

## 2. Retarget and review dependencies individually

To try the smoke check separately, copy `global.json` into an empty directory and save this as `Smoke.csproj` there.

```xml
<Project Sdk="Microsoft.NET.Sdk.Web">
  <PropertyGroup>
    <TargetFramework>net11.0</TargetFramework>
    <Nullable>enable</Nullable>
    <ImplicitUsings>enable</ImplicitUsings>
  </PropertyGroup>
</Project>
```

Leave the language version at its SDK/TFM default unless you need to pin it. C# 14 shipped with .NET 10.

Do **not** update every `Microsoft.*` package to version 11. Products have independent version lines. Check each package's supported target frameworks, dependencies, provider compatibility, and release status. Align EF Core packages, provider, design package, and tools as their documentation requires. Review `Directory.Packages.props` when central package management is enabled. A package targeting `net8.0` can remain compatible; NuGet does not automatically prefer an older .NET Standard asset just because the app targets a newer runtime.

## 3. Review every intervening change list

Read the [.NET 9](https://learn.microsoft.com/en-us/dotnet/core/compatibility/9.0), [.NET 10](https://learn.microsoft.com/en-us/dotnet/core/compatibility/10.0), and [.NET 11](https://learn.microsoft.com/en-us/dotnet/core/compatibility/11) compatibility lists, plus your framework/provider notes. The .NET 11 list explicitly remains a work in progress.

- **BinaryFormatter:** Since .NET 9, the built-in implementation throws; the API types still exist. Prefer another format. The [migration guide](https://learn.microsoft.com/en-us/dotnet/standard/serialization/binaryformatter-migration-guide/) also describes reading NRBF payloads without constructing arbitrary serialized types. Conversion is not inherently restricted to running the old application on .NET 8.
- **Hosting:** `WebHostBuilder`, `IWebHost`, and `WebHost` were [marked obsolete in .NET 10](https://learn.microsoft.com/en-us/aspnet/core/breaking-changes/10/webhostbuilder-deprecated?view=aspnetcore-10.0). That is not evidence that all `IWebHostBuilder` or `ConfigureWebHostDefaults` code was removed. Prefer `WebApplication.CreateBuilder` for new code, and handle actual diagnostics.
- **EF queries:** For SQL Server, EF8 introduced the JSON-parameter collection strategy; [EF10's newer default uses scalar parameters](https://learn.microsoft.com/en-us/ef/core/what-is-new/ef-core-10.0/whatsnew#improved-translation-for-parameterized-collection). Inspect SQL and execution plans against your real provider/database. Adding `ToList()` indiscriminately can move work into memory; it isn't a general translation fix.
- **Serialization and compilation:** Test real JSON contracts, dates, numeric values, enum handling, and polymorphism. Investigate specific compiler diagnostics, including span conversion changes, instead of assuming every array overload loses to a span overload.
- **Locks:** `System.Threading.Lock` and Monitor are both reentrant. A statically typed `Lock` uses a different mechanism from a reference cast to `object`; don't mix them for the same protected state. Changing locks is optional, not a retargeting requirement.
- [**Azure Functions 4.x**](https://learn.microsoft.com/en-us/azure/azure-functions/dotnet-isolated-process-guide#supported-versions) supports .NET 11 in the isolated worker model. It requires `Azure.Functions.Sdk` 1.0.1 or later and an explicit `Microsoft.Azure.Functions.Worker` reference. Check language and hosting plan support before retargeting.

## 4. Verify the deployed artifact

This complete `Program.cs` provides a small smoke endpoint; it does not configure a production application's authentication, controllers, or database:

```csharp
var builder = WebApplication.CreateBuilder(args);
var app = builder.Build();
app.MapGet("/health", () => Results.Ok(new { status = "ok" }));
app.Run();
```

```bash
dotnet restore
dotnet build -c Release --no-restore
dotnet test -c Release --no-build
dotnet publish -c Release --self-contained false
dotnet bin/Release/net11.0/publish/Smoke.dll --urls http://127.0.0.1:5080
```

From a second terminal, check the published app. This sample has no test project, so a successful `dotnet test` alone tells you nothing about the endpoint.

```bash
curl -i http://127.0.0.1:5080/health
```

On macOS arm64 with SDK 11.0.101 and ASP.NET Core 11.0.1, the response was HTTP 200 with `{"status":"ok"}`. Stop the server with Ctrl+C. A framework-dependent deployment needs the matching runtime on the host. For a self-contained deployment, specify the target RID and `--self-contained true`, then test on that OS.

Beyond a smoke endpoint, exercise authentication, authorization, read/write contracts, database transactions, background jobs, and rollback in staging. Measure performance against an agreed workload. If using trimming or AOT, resolve the actual publish warnings and run the published result; annotations cannot make arbitrary runtime code generation work under Native AOT.

## 5. Keep rollback compatible

Retain the previous deployable artifact and configuration. Database schema, persisted payloads, messages, and authentication state determine whether old and new versions can coexist. A first write does not automatically make rollback impossible, and an SDK change alone does not create a database migration. Use compatible schema changes and rehearse traffic reversal before cutover.

The local check covered this minimal web app. It did not exercise a production migration, EF or database upgrades, Azure deployment or performance.

## Further primary references

- [System.Threading.Lock](https://learn.microsoft.com/en-us/dotnet/api/system.threading.lock?view=net-10.0)
- [C# 14 span overload resolution](https://learn.microsoft.com/en-us/dotnet/core/compatibility/core-libraries/10.0/csharp-overload-resolution)
- [.NET application publishing](https://learn.microsoft.com/en-us/dotnet/core/deploying/)
