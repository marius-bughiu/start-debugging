---
title: "Fix: The antiforgery token could not be decrypted in ASP.NET Core"
description: "Check the Data Protection key ring and application name when ASP.NET Core rejects an antiforgery token. Keep validation enabled on form submissions."
pubDate: 2026-06-12
template: error-page
tags:
  - "errors"
  - "aspnetcore"
  - "dotnet"
  - "dotnet-11"
---

ASP.NET Core reports `The antiforgery token could not be decrypted` when Data Protection can't read the token. If this starts after a deployment, check whether the instance handling the POST can still use the key and application name that protected the form.

The example below targets ASP.NET Core 10 and 11.

## The error in context

A POST after a deployment, scale-out or container replacement can produce an exception like this in the server logs.

```
Microsoft.AspNetCore.Antiforgery.AntiforgeryValidationException: The antiforgery token could not be decrypted.
 ---> System.Security.Cryptography.CryptographicException: The key {0cf0e637-...} was not found in the key ring.
   at Microsoft.AspNetCore.DataProtection.KeyManagement.KeyRingBasedDataProtector.UnprotectCore(...)
   at Microsoft.AspNetCore.Antiforgery.DefaultAntiforgeryTokenSerializer.Deserialize(String serializedToken)
```

`The key {guid} was not found in the key ring` means the key is unavailable to this instance. `The payload was invalid` can indicate a different application name or damaged data. Neither message belongs in the response.

## Why this happens

Data Protection encrypts antiforgery tokens and verifies their integrity. Several changes can prevent it from reading an earlier token.

- **Storage changed.** Defaults depend on the host. A restart can reuse persisted keys. In-memory keys last only for the process, and replacing a container can lose keys on its writable layer.
- **You scaled out.** A token issued by instance A lands on instance B, whose ring does not contain A's key.
- **The identity changed.** A new service account may lack access to the store or to the certificate protecting the keys.
- **The application name changed.** By default, the content root can determine the application discriminator. Moving the app can change it.

The [default key lifetime](https://learn.microsoft.com/en-us/aspnet/core/security/data-protection/implementation/key-management?view=aspnetcore-11.0) is 90 days. That interval governs rotation. Forms have no automatic 90-day expiry. An expired key can still decrypt older tokens if it remains available, readable and unrevoked.

## Minimal repro

Replace `Program.cs` in a `dotnet new web` project. This local demo explicitly keeps keys in memory so you can test a restart. Use only synthetic data.

```csharp
using System.Text.Encodings.Web;
using Microsoft.AspNetCore.Antiforgery;
using Microsoft.AspNetCore.DataProtection;

var builder = WebApplication.CreateBuilder(args);
builder.Services.AddAntiforgery();
// Local demo only. A restart invalidates old forms.
builder.Services.AddDataProtection()
    .UseEphemeralDataProtectionProvider();
var app = builder.Build();

app.MapGet("/", (HttpContext ctx, IAntiforgery af) =>
{
    var tokens = af.GetAndStoreTokens(ctx);
    var name = HtmlEncoder.Default.Encode(tokens.FormFieldName);
    var value = HtmlEncoder.Default.Encode(tokens.RequestToken!);
    return Results.Content($"""
        <form action="/submit" method="post">
          <input type="hidden" name="{name}" value="{value}">
          <label>Message <input name="message" required></label>
          <button type="submit">Submit</button>
        </form>
        """, "text/html");
});

app.MapPost("/submit", async (HttpContext ctx, IAntiforgery af) =>
{
    if (!ctx.Request.HasFormContentType)
        return Results.BadRequest();

    try
    {
        await af.ValidateRequestAsync(ctx);
    }
    catch (AntiforgeryValidationException)
    {
        return Results.BadRequest();
    }

    var form = await ctx.Request.ReadFormAsync();
    if (string.IsNullOrWhiteSpace(form["message"]))
        return Results.BadRequest();

    return Results.Text("OK");
});

app.Run();
```

Run `dotnet run --no-launch-profile -- --urls http://127.0.0.1:5000` and open `/`. `GetAndStoreTokens` sets the cookie if needed. The form carries the HTML-encoded request token. Submit a message for `200 OK`. Without the hidden field, the same POST returns a generic `400`. The handler validates the pair before processing the message.

Leave a fresh form open, restart this demo on the same address and submit it. The old pair now fails validation. Reload to get a new form.

## The fix, in detail

For deployment, replace the demo's ephemeral registration before `builder.Build()` with one of the following options. Only trusted replicas of the same application in the same environment should share a durable key ring. Call `SetApplicationName` explicitly with the same stable value on every such replica.

Restrict read and write access to the app. Choosing an explicit store replaces the default policy, so configure encryption at rest explicitly. In these snippets, `certificate` is an RSA `X509Certificate2` provisioned securely for the app. Each replica needs access to its private key to read the ring.

### 1. File share (UNC or mounted volume): simplest for VMs and bare metal

```csharp
// .NET 11, ASP.NET Core 11
builder.Services.AddDataProtection()
    .PersistKeysToFileSystem(new DirectoryInfo(@"\\fileserver\dpkeys\myapp"))
    .ProtectKeysWithCertificate(certificate)
    .SetApplicationName("MyApp");
```

In Kubernetes, mount a shared `PersistentVolume` (ReadWriteMany) and point `PersistKeysToFileSystem` at the mount path. The keys then outlive any single pod. This is the lowest-friction fix when you already have shared storage.

### 2. Database via EF Core: no extra infrastructure if you already have a DB

Add the [`Microsoft.AspNetCore.DataProtection.EntityFrameworkCore`](https://www.nuget.org/packages/Microsoft.AspNetCore.DataProtection.EntityFrameworkCore/) package and a context that implements `IDataProtectionKeyContext`:

```csharp
// .NET 11, EF Core 11
public class KeysDbContext : DbContext, IDataProtectionKeyContext
{
    public KeysDbContext(DbContextOptions<KeysDbContext> options) : base(options) { }
    public DbSet<DataProtectionKey> DataProtectionKeys => Set<DataProtectionKey>();
}
```

```csharp
// Program.cs
builder.Services.AddDbContext<KeysDbContext>(o =>
    o.UseSqlServer(builder.Configuration.GetConnectionString("Keys")));

builder.Services.AddDataProtection()
    .PersistKeysToDbContext<KeysDbContext>()
    .ProtectKeysWithCertificate(certificate)
    .SetApplicationName("MyApp");
```

The `DataProtectionKeys` table must be available to the app. The example uses the SQL Server provider for EF Core.

### 3. Azure Blob Storage: the clean choice for App Service and Azure Container Apps

Add [`Azure.Extensions.AspNetCore.DataProtection.Blobs`](https://www.nuget.org/packages/Azure.Extensions.AspNetCore.DataProtection.Blobs). Use a managed identity rather than a connection string:

```csharp
// .NET 11, ASP.NET Core 11
var credential = new ManagedIdentityCredential(ManagedIdentityId.SystemAssigned);
builder.Services.AddDataProtection()
    .PersistKeysToAzureBlobStorage(blobUri, credential)
    .ProtectKeysWithAzureKeyVault(keyUri, credential)
    .SetApplicationName("MyApp");
```

Add [`Azure.Extensions.AspNetCore.DataProtection.Keys`](https://www.nuget.org/packages/Azure.Extensions.AspNetCore.DataProtection.Keys) and `Azure.Identity`. Supply the blob URI (`blobUri`) and a versionless Key Vault key URI (`keyUri`). Retain the versions needed to read existing keys.

### 4. Redis with persistence

Use `Microsoft.AspNetCore.DataProtection.StackExchangeRedis` with durable persistence and protect the key ring from eviction and expiry. A disposable cache can lose the ring.

```csharp
// .NET 11, ASP.NET Core 11
var redis = ConnectionMultiplexer.Connect(builder.Configuration.GetConnectionString("Redis")!);
builder.Services.AddDataProtection()
    .PersistKeysToStackExchangeRedis(redis, "DataProtection-Keys")
    .ProtectKeysWithCertificate(certificate)
    .SetApplicationName("MyApp");
```

## Gotchas and variants

**Deployment slots.** Keep production and staging keys, credentials and application names separate. Never share secrets across trust boundaries. A different application name alone cannot secure a shared store.

**After a deployment.** Preserve the existing store, access to the original protector and the effective application name. A new ring with the same name cannot decrypt old tokens.

**Keep antiforgery validation enabled.** Reject invalid submissions with a generic `400` and ask the user to reload the form. Never return exception details or log tokens.

## Related reading

- [.NET 10.0.7 ships out-of-band to fix CVE-2026-40372 in ASP.NET Core Data Protection](/2026/04/dotnet-10-0-7-oob-cve-2026-40372-dataprotection/) covers an HMAC validation flaw in the same stack, and why you want your key ring patched.
- [How to implement refresh tokens in ASP.NET Core Identity](/2026/04/how-to-implement-refresh-tokens-in-aspnetcore-identity/) leans on Data Protection for the same encryption pipeline.
- [Blazor static SSR forms get client-side validation in .NET 11 Preview 5](/2026/06/blazor-static-ssr-client-side-validation-dotnet-11-preview-5/) is where antiforgery tokens show up on static-rendered Blazor forms.
- [How to persist state across the Blazor static-to-interactive render boundary in .NET 11](/2026/06/how-to-persist-state-across-the-blazor-static-to-interactive-render-boundary-in-dotnet-11/) deals with the related class of "state lost across a boundary" bugs.

## Sources

- [Antiforgery in ASP.NET Core](https://learn.microsoft.com/en-us/aspnet/core/security/anti-request-forgery?view=aspnetcore-11.0)
- [Configure ASP.NET Core Data Protection](https://learn.microsoft.com/en-us/aspnet/core/security/data-protection/configuration/overview?view=aspnetcore-11.0) - exact `PersistKeysTo*`, `ProtectKeysWith*`, and `SetApplicationName` APIs and package names.
- [Key storage providers in ASP.NET Core](https://learn.microsoft.com/en-us/aspnet/core/security/data-protection/implementation/key-storage-providers?view=aspnetcore-11.0) - file system, Azure Blob, Redis, and EF Core providers.
- [Data Protection key management and lifetime](https://learn.microsoft.com/en-us/aspnet/core/security/data-protection/configuration/default-settings?view=aspnetcore-11.0) - default 90-day lifetime and default storage locations.
- [dotnet/aspnetcore #47185: The antiforgery token could not be decrypted](https://github.com/dotnet/aspnetcore/issues/47185) - real-world reports and maintainer guidance.
