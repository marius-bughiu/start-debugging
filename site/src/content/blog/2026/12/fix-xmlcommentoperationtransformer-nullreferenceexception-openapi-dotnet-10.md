---
title: "Fix: NullReferenceException in XmlCommentOperationTransformer (Scalar 'Document could not be loaded') on .NET 10"
description: "Scalar shows 'could not be loaded' after upgrading to .NET 10 and the log blames XmlCommentOperationTransformer. It is a bug in Microsoft.AspNetCore.OpenApi 10.0.0, fixed in 10.0.1."
pubDate: 2026-12-23
template: error-page
tags:
  - "errors"
  - "aspnetcore"
  - "openapi"
  - "scalar"
  - "dotnet-10"
---

Your document transformer is not the problem. `Microsoft.AspNetCore.OpenApi` 10.0.0 ships a source generator whose `XmlCommentOperationTransformer` dereferences null whenever a controller route contains a parameter that the action does not bind, such as `{tenant}` in `[Route("api/{tenant}/orders")]`. Update the package to 10.0.1 or later (10.0.16 is the current 10.0 release) and the document loads again. If you cannot update yet, add the missing parameter to the action signature, or remove the generator from compilation. I reproduced the failure and each fix below on macOS with SDK 10.0.302, the ASP.NET Core 10.0.10 runtime, and Scalar.AspNetCore 2.11.0.

## The error in context

In the browser, Scalar renders an empty page with this heading:

```
Document 'my-api' could not be loaded
```

The browser console adds two lines, and neither one names the cause:

```
Failed to load resource: the server responded with a status of 500 (Internal Server Error)
Failed to fetch document 'my-api': request was not successful
```

The useful information is in the server log. The long hash in the type name differs per project:

```
System.NullReferenceException: Object reference not set to an instance of an object.
   at Microsoft.AspNetCore.OpenApi.Generated.<OpenApiXmlCommentSupport_generated>F88057EB...__XmlCommentOperationTransformer.TransformAsync(OpenApiOperation operation, OpenApiOperationTransformerContext context, CancellationToken cancellationToken)
   at Microsoft.AspNetCore.OpenApi.OpenApiDocumentService.GetOperationsAsync(...)
   at Microsoft.AspNetCore.OpenApi.OpenApiDocumentService.GetOpenApiPathsAsync(...)
   at Microsoft.AspNetCore.OpenApi.OpenApiDocumentService.GetOpenApiDocumentAsync(...)
```

Scalar is only the messenger here. Request `/openapi/my-api.json` directly and you get the same 500. Swagger UI, or any client generator reading that URL, would fail on it too.

## Why the bearer transformer gets blamed

This usually shows up during a .NET 9 to .NET 10 upgrade. That upgrade also moves you to Microsoft.OpenApi 2.x, which breaks the classic `BearerSecuritySchemeTransformer` at compile time. You rewrite it, the project finally builds, and the first request to the document fails. The code you just touched looks guilty.

The stack trace says otherwise. The exception is thrown under `GetOperationsAsync`, while the framework is still building operations. Document transformers run after that, so yours has not executed yet. I confirmed it by removing every document transformer from the repro: 10.0.0 still returned 500.

The generated transformer is new in .NET 10. It comes from the source generator inside `Microsoft.AspNetCore.OpenApi` that copies XML doc comments into the document, which is why you see a class you never wrote. It also explains why staying on package version 9.0.x "works": that version has no such generator.

This is the line the 10.0.0 generator emits:

```csharp
// Microsoft.AspNetCore.OpenApi 10.0.0, generated code
foreach (var parameterDescription in context.Description.ParameterDescriptions)
{
    var metadata = parameterDescription.ModelMetadata;
    if (metadata.MetadataKind == ModelMetadataKind.Property
```

`ModelMetadata` describes the model a parameter binds to. If a route template declares `{tenant}` and no action parameter binds it, API Explorer still lists `tenant` as a path parameter, but there is no model to describe and the property is null. The 10.0.1 generator adds the missing guard:

```csharp
// Microsoft.AspNetCore.OpenApi 10.0.1, generated code
if (metadata is not null
    && metadata.MetadataKind == ModelMetadataKind.Property
```

The bug was reported as [dotnet/aspnetcore issue 63757](https://github.com/dotnet/aspnetcore/issues/63757) and fixed in [pull request 63872](https://github.com/dotnet/aspnetcore/pull/63872). The pull request merged on November 17, 2025, too late for 10.0.0. Comparing the generator source across release tags shows the check present from `v10.0.1` onward, and .NET 10.0.1 was released on December 9, 2025.

## Minimal repro

One controller is enough. There is no security scheme and no custom transformer:

```csharp
// .NET 10, Microsoft.AspNetCore.OpenApi 10.0.0, Scalar.AspNetCore 2.11.0
using Microsoft.AspNetCore.Mvc;
using Scalar.AspNetCore;

var builder = WebApplication.CreateBuilder(args);
builder.Services.AddControllers();
builder.Services.AddOpenApi("my-api");

var app = builder.Build();
app.MapOpenApi();
app.MapScalarApiReference("/docs", o => o.AddDocument("my-api"));
app.MapControllers();
app.Run();

[ApiController]
[Route("api/{tenant}/orders")]
public class OrdersController : ControllerBase
{
    /// <summary>Gets one order.</summary>
    /// <param name="id">Order id.</param>
    [HttpGet("{id}")]
    public ActionResult<string> Get(int id) => "order " + id;
}
```

The action never mentions `tenant`. That is a common and legitimate pattern, because middleware or a tenant resolver often reads the value from `HttpContext.Request.RouteValues` instead.

Here is what `/openapi/my-api.json` returned for each variation:

| Package | Variation | Status |
| --- | --- | --- |
| 10.0.0 | `{tenant}` in the controller route, not bound | 500 |
| 10.0.0 | Same, with no document transformers registered | 500 |
| 10.0.0 | `{tenant}` in the `[HttpGet]` template, not bound | 500 |
| 10.0.0 | Same as row 1, `GenerateDocumentationFile` set to `false` | 500 |
| 10.0.0 | `tenant` added to the action signature | 200 |
| 10.0.0 | No `{tenant}` in the route | 200 |
| 10.0.0 | Generator removed from compilation | 200 |
| 10.0.0 | Minimal API with an unbound `{unused}` segment | 200 |
| 10.0.0 | `v{version:apiVersion}` with Asp.Versioning 10.0.0 | 200 |
| 10.0.1 | `{tenant}` not bound | 200 |
| 10.0.16 | `{tenant}` not bound | 200 |
| 11.0.0 | `{tenant}` not bound, on .NET 11 | 200 |

Two rows are worth a second look. Turning off the XML documentation file does **not** help, because the generator still emits the transformer and its parameter loop. And a versioned URL segment is not a trigger when `Asp.Versioning.Mvc.ApiExplorer` is installed, whether or not `SubstituteApiVersionInUrl` is on.

## The fix, in order of preference

### 1. Update the package

```bash
dotnet add package Microsoft.AspNetCore.OpenApi --version 10.0.16
```

The buggy code is compiled into your assembly by the NuGet package. Updating the runtime or the hosting bundle on the server therefore changes nothing: my repro crashed on the 10.0.10 runtime because the *package* was 10.0.0. Update the reference, rebuild, and redeploy.

Although 10.0.1 contains the fix, go to the latest patch. Versions 10.0.0 and 10.0.1 both depend on Microsoft.OpenApi 2.0.0, and restore flags it:

```
warning NU1903: Package 'Microsoft.OpenApi' 2.0.0 has a known high severity vulnerability, https://github.com/advisories/GHSA-v5pm-xwqc-g5wc
```

Package 10.0.16 requires Microsoft.OpenApi 2.13.0 or later within 2.x, and the warning is gone.

If your solution uses central package management, check `Directory.Packages.props` too. A `10.0.0` pinned there is easy to miss.

### 2. Bind the route parameter

If you are stuck on 10.0.0, give the parameter a model by declaring it:

```csharp
// .NET 10, Microsoft.AspNetCore.OpenApi 10.0.0
/// <param name="tenant">Tenant slug.</param>
/// <param name="id">Order id.</param>
[HttpGet("{id}")]
public ActionResult<string> Get(string tenant, int id) => "order " + id;
```

This also improves the document, since you can now describe `tenant` in the XML comments. The drawback is that a single missed action takes down the whole document.

To find them all, list every parameter that has no metadata. This endpoint works even while the OpenAPI document is failing:

```csharp
// .NET 10, development only
using Microsoft.AspNetCore.Mvc.ApiExplorer;

app.MapGet("/debug/unbound-route-parameters",
    (IApiDescriptionGroupCollectionProvider explorer) =>
        explorer.ApiDescriptionGroups.Items
            .SelectMany(group => group.Items)
            .SelectMany(api => api.ParameterDescriptions
                .Where(p => p.ModelMetadata is null)
                .Select(p => $"{api.HttpMethod} {api.RelativePath}: {p.Name}")))
    .ExcludeFromDescription();
```

For the repro it returns:

```json
["GET api/{tenant}/orders/{id}: tenant"]
```

### 3. Remove the XML comment generator

If you do not use XML comments in your API documentation, you can drop the generator. This is the approach [the documentation describes](https://learn.microsoft.com/en-us/aspnet/core/fundamentals/openapi/openapi-comments?view=aspnetcore-10.0) for disabling the feature:

```xml
<!-- .NET 10, Microsoft.AspNetCore.OpenApi 10.0.0 -->
<Target Name="DisableOpenApiXmlGenerator" BeforeTargets="CoreCompile">
  <ItemGroup>
    <Analyzer Remove="@(Analyzer)"
              Condition="'%(Filename)' == 'Microsoft.AspNetCore.OpenApi.SourceGenerators'" />
  </ItemGroup>
</Target>
```

You lose every summary and parameter description that came from `///` comments, so treat it as a stopgap and delete the target once the package is updated.

## A bearer and server transformer that works on .NET 10

With the crash gone, the two transformers people usually carry over from .NET 9 look like this:

```csharp
// .NET 10, Microsoft.AspNetCore.OpenApi 10.0.16, Microsoft.OpenApi 2.13.0
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.OpenApi;
using Microsoft.OpenApi;

internal sealed class BearerSecuritySchemeTransformer(
    IAuthenticationSchemeProvider schemes) : IOpenApiDocumentTransformer
{
    public async Task TransformAsync(
        OpenApiDocument document,
        OpenApiDocumentTransformerContext context,
        CancellationToken cancellationToken)
    {
        if (!(await schemes.GetAllSchemesAsync()).Any(s => s.Name == "Bearer"))
        {
            return;
        }

        document.Components ??= new OpenApiComponents();
        document.Components.SecuritySchemes ??= new Dictionary<string, IOpenApiSecurityScheme>();
        document.Components.SecuritySchemes["Bearer"] = new OpenApiSecurityScheme
        {
            Type = SecuritySchemeType.Http,
            Scheme = "bearer",
            BearerFormat = "JWT"
        };

        foreach (var operation in document.Paths.Values.SelectMany(p => p.Operations ?? []))
        {
            operation.Value.Security ??= [];
            operation.Value.Security.Add(new OpenApiSecurityRequirement
            {
                [new OpenApiSecuritySchemeReference("Bearer", document)] = []
            });
        }
    }
}
```

The path prefix for an app behind an ingress is a short delegate:

```csharp
// .NET 10, Microsoft.AspNetCore.OpenApi 10.0.16, Scalar.AspNetCore 2.11.0
builder.Services.AddOpenApi("my-api", options =>
{
    options.AddDocumentTransformer<BearerSecuritySchemeTransformer>();
    options.AddDocumentTransformer((document, _, _) =>
    {
        document.Servers = [new() { Url = "/orders" }];
        return Task.CompletedTask;
    });
});

app.MapScalarApiReference("/docs", o => o
    .AddDocument("my-api")
    .AddPreferredSecuritySchemes("Bearer"));
```

Scalar resolved the relative server against the page origin, opened with Bearer selected, and generated this request:

```bash
curl 'http://localhost:5362/orders/api/{tenant}/orders/1' \
  --header 'Authorization: Bearer YOUR_SECRET_TOKEN'
```

Without `AddPreferredSecuritySchemes`, the authentication panel started at "No authentication selected" for the same document, and you had to pick Bearer by hand.

## Lookalikes that survive the update

**The document loads, but Scalar sends no `Authorization` header.** Check the second argument of `OpenApiSecuritySchemeReference`. Without the host document, the reference cannot resolve, and the requirement serializes as an empty object:

```json
"security": [ { } ]
```

There is no exception and no warning. The nasty part is that Scalar still showed the Bearer token field, because the scheme exists under `components`, but its generated curl command had no `Authorization` header. A reference name that does not match the registered scheme, such as `"bearerAuth"` against `"Bearer"`, produces the same empty object. If your document looks right and the token is still dropped, [why Scalar ignores your Bearer token](/2026/01/scalar-in-asp-net-core-why-your-bearer-token-is-ignored-net-10/) covers the contract side.

**The build fails before you ever see a 500.** `CS0246` on `OpenApiReference` is the Microsoft.OpenApi 2.x API change, with a full mapping in [the OpenApiReference fix](/2026/08/fix-the-type-or-namespace-name-openapireference-could-not-be-found/). `CS0200` inside `OpenApiXmlCommentSupport.generated.cs` means someone forced Microsoft.OpenApi 3.x onto the .NET 10 package, covered in [the IOpenApiMediaType.Example fix](/2026/11/fix-cs0200-iopenapimediatype-example-cannot-be-assigned-to-it-is-read-only/).

**A `NullReferenceException` whose top frame is your own transformer.** That one really is yours. Microsoft.OpenApi 2.x no longer pre-creates collections, so `operation.Security` and `Components.SecuritySchemes` can be null. The `??=` lines above are there for that reason.

**The same Scalar message with a 404 in the console.** The document name and the URL do not match. `AddOpenApi("my-api")` serves `/openapi/my-api.json`, so Scalar needs `AddDocument("my-api")` as well.

## Related

- [How to serve OpenAPI docs with Scalar instead of Swagger UI](/2026/08/how-to-serve-openapi-docs-with-scalar-instead-of-swagger-ui-in-aspnetcore-11/)
- [Customizing OpenAPI with operation and schema transformers](/2026/07/how-to-customize-openapi-with-operation-and-schema-transformers-in-aspnetcore-11/)
- [Fix: the interceptors feature is not enabled in this namespace](/2026/08/fix-the-interceptors-feature-is-not-enabled-in-this-namespace-microsoft-aspnetcore-openapi/), another failure from the same source generator

## Sources

- [dotnet/aspnetcore issue 63757](https://github.com/dotnet/aspnetcore/issues/63757), the original report.
- [dotnet/aspnetcore pull request 63872](https://github.com/dotnet/aspnetcore/pull/63872), the null check and its test for unused route parameters.
- [XmlCommentGenerator.Emitter.cs at v10.0.0](https://github.com/dotnet/aspnetcore/blob/v10.0.0/src/OpenApi/gen/XmlCommentGenerator.Emitter.cs) and [at v10.0.1](https://github.com/dotnet/aspnetcore/blob/v10.0.1/src/OpenApi/gen/XmlCommentGenerator.Emitter.cs).
- [OpenAPI XML documentation comment support in ASP.NET Core](https://learn.microsoft.com/en-us/aspnet/core/fundamentals/openapi/openapi-comments?view=aspnetcore-10.0), Microsoft Learn.
- [.NET 10.0.1 release notes](https://github.com/dotnet/core/blob/main/release-notes/10.0/10.0.1/10.0.1.md).
- [The Stack Overflow question](https://stackoverflow.com/questions/79823708) that shows the error next to the bearer transformer.
