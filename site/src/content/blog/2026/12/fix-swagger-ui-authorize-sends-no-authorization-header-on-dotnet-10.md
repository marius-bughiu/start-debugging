---
title: "Fix: Swagger UI's Authorize button sends no Authorization header on .NET 10"
description: "After moving to Swashbuckle 10, Authorize accepts the token but requests have no Authorization header and the locks are gone. Pass the document to OpenApiSecuritySchemeReference."
pubDate: 2026-12-26
template: error-page
tags:
  - "errors"
  - "aspnetcore"
  - "swagger"
  - "openapi"
  - "swashbuckle"
  - "dotnet-10"
---

If Swagger UI on .NET 10 shows the Authorize button and accepts your token, but the lock icons are gone and requests go out without an `Authorization` header, your security requirement is being written as an empty object. Pass the document as the second argument of the reference: `new OpenApiSecuritySchemeReference("Bearer", document)`. Without it, Microsoft.OpenApi 2.x and 3.x cannot resolve the scheme and silently drop it. The name must also match the one in `AddSecurityDefinition` exactly, including case.

```csharp
// .NET 10 or 11, Swashbuckle.AspNetCore 10.0.1 to 11.0.1
using Microsoft.OpenApi;

builder.Services.AddSwaggerGen(options =>
{
    options.AddSecurityDefinition("Bearer", new OpenApiSecurityScheme
    {
        Type = SecuritySchemeType.Http,
        Scheme = "bearer",
        BearerFormat = "JWT"
    });

    options.AddSecurityRequirement(document => new OpenApiSecurityRequirement
    {
        [new OpenApiSecuritySchemeReference("Bearer", document)] = []
        //                                            ^^^^^^^^ the part that is easy to miss
    });
});
```

The results below come from small repro apps run on macOS (Apple Silicon) with ASP.NET Core 10.0.10 and 11.0.0. I generated `swagger.json` with Swashbuckle.AspNetCore 10.0.1, 10.3.1 and 11.0.1, then ran a scripted login and request in Swagger UI against the 11.0.1 build.

## What the failure looks like

There is no exception, no build warning and no log entry. The clues are in the UI:

- The **Authorize** button is there, and after you submit a token the dialog switches to **Logout**.
- No operation has a lock icon.
- The generated curl command has no `Authorization` line, and your API answers `401 Unauthorized`.

This is the curl command Swagger UI produced after a successful login in the broken app:

```bash
curl -X 'GET' \
  'http://localhost:5801/secure' \
  -H 'accept: */*'
```

And with the document passed in, using the same token:

```bash
curl -X 'GET' \
  'http://localhost:5806/secure' \
  -H 'accept: */*' \
  -H 'Authorization: Bearer abc.def.ghi'
```

To confirm you have this problem and not a JWT validation problem, open `/swagger/v1/swagger.json` and look for the `security` property. The broken document contains an empty object:

```json
{
  "components": {
    "securitySchemes": {
      "Bearer": { "type": "http", "scheme": "bearer", "bearerFormat": "JWT" }
    }
  },
  "security": [ { } ]
}
```

The working one names the scheme:

```json
{
  "security": [ { "Bearer": [ ] } ]
}
```

If you already see `{ "Bearer": [ ] }` there and the request carries the header, Swagger is fine. Look at the token itself instead: [IDX14100, "JWT is not well formed"](/2026/12/fix-idx14100-jwt-is-not-well-formed-there-are-no-dots-in-aspnetcore/) is a common next stop.

## Why the requirement comes out empty

OpenAPI describes authentication in two parts. A security *scheme* says "this API knows about bearer tokens", and a security *requirement* says "this operation needs that scheme". The Authorize dialog is built from the schemes. The locks and the outgoing header are driven by the requirements. That is why half of the UI looks healthy.

Before Swashbuckle 10, you wrote the requirement with an `OpenApiReference` holding an id. Microsoft.OpenApi 2.0 replaced that with typed references which look up their target in a host document. The `hostDocument` constructor parameter is optional, so this compiles:

```csharp
// Swashbuckle.AspNetCore 10.x and 11.x: compiles, does nothing useful
options.AddSecurityRequirement(_ => new OpenApiSecurityRequirement
{
    [new OpenApiSecuritySchemeReference("Bearer")] = []
});
```

With no host document, the reference's `Target` is `null`. [The serializer in Microsoft.OpenApi 2.3.0](https://github.com/microsoft/OpenAPI.NET/blob/v2.3.0/src/Microsoft.OpenApi/Models/OpenApiSecurityRequirement.cs) filters on exactly that:

```csharp
// Microsoft.OpenApi 2.3.0, OpenApiSecurityRequirement.SerializeInternal
foreach (var securitySchemeAndScopesValuePair in this.Where(static p => p.Key?.Target is not null))
```

The object is opened, every unresolved entry is skipped, and the object is closed. You get `{}`.

An empty requirement object also has a meaning. In the [OpenAPI specification](https://spec.openapis.org/oas/v3.0.4.html#security-requirement-object), `{}` in the `security` array makes security optional, so anonymous access is allowed. The document is valid and it tells every client that no token is needed.

On the browser side, [swagger-js](https://github.com/swagger-api/swagger-js/blob/master/src/execute/oas3/build-request.js) loops over the keys of each requirement and adds a header for each key you have authorized. An empty object has no keys, so nothing is added.

## Which mistakes produce it

I ran seven configurations through three Swashbuckle versions. Every version gave the same `security` output for the same mistake:

| Configuration | `security` in the document | Usable |
| --- | --- | --- |
| Reference without `document` | `[{}]` | no |
| Reference `"bearer"`, definition `"Bearer"`, document passed | `[{}]` | no |
| Requirement added, `AddSecurityDefinition` missing | `[{}]` | no |
| Definition added, no requirement at all | absent | no |
| Operation filter, reference without `context.Document` | `[{}]` on the operation | no |
| Operation filter with `context.Document` | `[{"Bearer":[]}]` on the operation | yes |
| Reference with `document`, matching name | `[{"Bearer":[]}]` | yes |

The resolved package versions were Microsoft.OpenApi 2.3.0 for Swashbuckle 10.0.1, 2.7.5 for 10.3.1, and 3.11.0 for 11.0.1. Upgrading Swashbuckle will not fix this. Asking for a different `OpenApiVersion` will not either: on 10.3.1, Swagger 2.0 and OpenAPI 3.1 output had the same empty object.

The case mismatch behaves differently from before. With Swashbuckle 9.0.6 (Microsoft.OpenApi 1.x), a requirement for `"bearer"` against a definition called `"Bearer"` was written out as `{"bearer":[]}`, so the typo was at least visible in the JSON. From version 10 on, it disappears.

## Fix it globally or per endpoint

The snippet at the top is the global fix. `AddSecurityRequirement` now takes a `Func<OpenApiDocument, OpenApiSecurityRequirement>`, and Swashbuckle passes the document being generated. Use that argument, do not discard it, and build the requirement inside the lambda. An instance created outside it has no document to point at.

A global requirement puts a lock on every operation, including public ones. If you want locks only on endpoints that need a token, remove `AddSecurityRequirement` and use an operation filter. The document is available as `context.Document`:

```csharp
// .NET 11, Swashbuckle.AspNetCore 11.0.1
using Microsoft.AspNetCore.Authorization;
using Microsoft.OpenApi;
using Swashbuckle.AspNetCore.SwaggerGen;

public sealed class BearerRequirementFilter : IOperationFilter
{
    public void Apply(OpenApiOperation operation, OperationFilterContext context)
    {
        var metadata = context.ApiDescription.ActionDescriptor.EndpointMetadata;
        if (metadata.OfType<IAllowAnonymous>().Any() || !metadata.OfType<IAuthorizeData>().Any())
            return;

        operation.Security =
        [
            new OpenApiSecurityRequirement
            {
                [new OpenApiSecuritySchemeReference("Bearer", context.Document)] = []
            }
        ];
    }
}
```

Register it with `options.OperationFilter<BearerRequirementFilter>();` and keep the `AddSecurityDefinition` call. In my test an endpoint with `[Authorize]` got `[{"Bearer":[]}]`, while an endpoint with both `[Authorize]` and `[AllowAnonymous]` and one with no attributes got nothing. The filter reads endpoint metadata, so it does not see a fallback policy that protects everything by default. Use the global requirement in that case.

Fix both places if you use both. Operation-level `security` overrides the document-level one, so a filter that forgets `context.Document` writes `[{}]` on the operation and defeats a correct global requirement. The configuration in [Swashbuckle issue 3656](https://github.com/domaindrivendev/Swashbuckle.AspNetCore/issues/3656) has the omission in both the global requirement and the filter.

## The same trap in the built-in OpenAPI generator

`Microsoft.AspNetCore.OpenApi` uses the same library, so a transformer can make the same mistake. With version 10.0.10, omitting the document gave `[{}]` on the operation and passing it gave `[{"Bearer":[]}]`:

```csharp
// .NET 10, Microsoft.AspNetCore.OpenApi 10.0.10
builder.Services.AddOpenApi(options =>
{
    options.AddDocumentTransformer((document, context, ct) =>
    {
        document.Components ??= new OpenApiComponents();
        document.Components.SecuritySchemes ??= new Dictionary<string, IOpenApiSecurityScheme>();
        document.Components.SecuritySchemes["Bearer"] = new OpenApiSecurityScheme
        {
            Type = SecuritySchemeType.Http,
            Scheme = "bearer",
            BearerFormat = "JWT"
        };
        return Task.CompletedTask;
    });

    options.AddOperationTransformer((operation, context, ct) =>
    {
        if (context.Description.ActionDescriptor.EndpointMetadata.OfType<IAuthorizeData>().Any())
        {
            operation.Security =
            [
                new OpenApiSecurityRequirement
                {
                    [new OpenApiSecuritySchemeReference("Bearer", context.Document)] = []
                }
            ];
        }
        return Task.CompletedTask;
    });
});
```

For OAuth2 and OpenID Connect on top of this, see [adding OpenAPI authentication flows to Swagger UI](/2026/04/how-to-add-openapi-authentication-flows-to-swagger-ui-dotnet-11/).

## Make the mistake loud

Because nothing throws, it is worth adding a check. By the time Swashbuckle calls your lambda, the defined schemes are already in the document, so a small helper can reject an unknown name:

```csharp
// .NET 11, Swashbuckle.AspNetCore 11.0.1
static OpenApiSecuritySchemeReference Require(OpenApiDocument document, string id) =>
    document.Components?.SecuritySchemes?.ContainsKey(id) == true
        ? new OpenApiSecuritySchemeReference(id, document)
        : throw new InvalidOperationException($"No security scheme named '{id}' is defined.");

// usage
options.AddSecurityRequirement(document => new OpenApiSecurityRequirement
{
    [Require(document, "Bearer")] = []
});
```

With `"bearer"` against a `"Bearer"` definition, `/swagger/v1/swagger.json` now returns a 500 and the log names the missing scheme.

You can also check the generated file in CI. This counts empty requirement objects at any level of the document:

```bash
curl -s http://localhost:5000/swagger/v1/swagger.json \
  | jq '[.. | objects | .security? // empty | .[] | select(. == {})] | length'
```

It printed `1` for the broken app and `0` for the fixed one. If you deliberately use `{}` to mark an endpoint as optionally authenticated, expect those to be counted too.

## Header sent, but still 401

Once the requirement is right, two other setups can still send the wrong value. I entered tokens in Swagger UI and read back what the server received:

| Scheme definition | Typed in the dialog | Header received |
| --- | --- | --- |
| `Type = Http`, `Scheme = "bearer"` | `abc.def.ghi` | `Bearer abc.def.ghi` |
| `Type = Http`, `Scheme = "Bearer"` | `abc.def.ghi` | `Bearer abc.def.ghi` |
| `Type = Http`, `Scheme = "Bearer"` | `Bearer abc.def.ghi` | `Bearer Bearer abc.def.ghi` |
| `Type = ApiKey`, `Name = "Authorization"` | `abc.def.ghi` | `abc.def.ghi` |

- **`Http` adds the prefix for you.** Many older snippets keep a description that says "Enter 'Bearer' [space] and then your token". That text belongs to the `ApiKey` variant. With `Http`, following it doubles the prefix.
- **`ApiKey` sends the text as is.** Setting `Scheme = "Bearer"` on an `ApiKey` definition did not add a prefix. Switch to `SecuritySchemeType.Http`.
- **The casing of `Scheme` is harmless.** `"bearer"` and `"Bearer"` both worked. Only the definition's *name* is case-sensitive.

If your code does not compile yet, you are one step earlier: start with [OpenApiReference could not be found](/2026/08/fix-the-type-or-namespace-name-openapireference-could-not-be-found/). And if you use Scalar in place of Swagger UI, the cause is usually the same document problem, covered in [why Scalar ignores your bearer token](/2026/01/scalar-in-asp-net-core-why-your-bearer-token-is-ignored-net-10/).

## Related

- [Fix: the type or namespace name OpenApiReference could not be found](/2026/08/fix-the-type-or-namespace-name-openapireference-could-not-be-found/)
- [Migrate Swashbuckle IOperationFilter and ISchemaFilter to transformers](/2026/07/migrate-swashbuckle-ioperationfilter-and-ischemafilter-to-transformers-in-dotnet-11/)
- [Fix: cannot target OpenAPI 3.0 after upgrading Swashbuckle](/2026/08/fix-cannot-target-openapi-3-0-after-upgrading-swashbuckle-aspnetcore/)
- [How to add OpenAPI authentication flows to Swagger UI in .NET 11](/2026/04/how-to-add-openapi-authentication-flows-to-swagger-ui-dotnet-11/)

## Sources

- [Stack Overflow: Authentication not working in Swagger with .NET 10](https://stackoverflow.com/questions/79834574), where the accepted answer found the missing argument
- [Swashbuckle.AspNetCore: security definitions and requirements for bearer authentication](https://github.com/domaindrivendev/Swashbuckle.AspNetCore/blob/v11.0.1/docs/configure-and-customize-swaggergen.md#add-security-definitions-and-requirements-for-bearer-authentication)
- [Swashbuckle.AspNetCore: migrating to v10](https://github.com/domaindrivendev/Swashbuckle.AspNetCore/blob/master/docs/migrating-to-v10.md)
- [Microsoft.OpenApi v2 upgrade guide](https://github.com/microsoft/OpenAPI.NET/blob/main/docs/upgrade-guide-2.md)
- [swagger-js: applySecurities](https://github.com/swagger-api/swagger-js/blob/master/src/execute/oas3/build-request.js)
