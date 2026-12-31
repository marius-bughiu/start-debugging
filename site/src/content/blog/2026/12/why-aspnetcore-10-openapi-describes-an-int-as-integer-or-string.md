---
title: "Why does ASP.NET Core 10 OpenAPI describe an int as integer or string with a regex pattern?"
description: "ASP.NET Core 10 writes int as type [integer, string] plus a pattern because web JSON options accept quoted numbers. Three ways to get a plain integer back, and what each one breaks."
pubDate: 2026-12-27
tags:
  - "aspnetcore"
  - "openapi"
  - "system-text-json"
  - "kiota"
  - "nswag"
  - "dotnet-10"
  - "dotnet-11"
---

ASP.NET Core 10 and 11 describe an `int` as `"type": ["integer", "string"]` with a regex because your API really does accept `"5"` where it expects `5`. Web apps run System.Text.Json with `JsonNumberHandling.AllowReadingFromString`, and the .NET 10 OpenAPI generator started writing that into the schema. To get a plain `integer` back, set `NumberHandling` to `Strict` with `ConfigureHttpJsonOptions`, even if you only use controllers. If clients might already send quoted numbers, leave the serializer alone and remove the string type with a schema transformer.

```csharp
// .NET 10 or 11, Microsoft.AspNetCore.OpenApi 10.0.16 or 11.0.1
using System.Text.Json.Serialization;

// Controls the OpenAPI document (all endpoints) and minimal API bodies
builder.Services.ConfigureHttpJsonOptions(o =>
    o.SerializerOptions.NumberHandling = JsonNumberHandling.Strict);

// Controls what controllers accept. Has no effect on the document
builder.Services.AddControllers().AddJsonOptions(o =>
    o.JsonSerializerOptions.NumberHandling = JsonNumberHandling.Strict);
```

The schemas and status codes below come from one small test app with minimal API and controller endpoints. I ran it on macOS (Apple Silicon) on ASP.NET Core 9.0.23, 10.0.14 and 11.0.0, with `Microsoft.AspNetCore.OpenApi` 9.0.23, 10.0.16 and 11.0.1.

## What changed between .NET 9 and .NET 10

Take one model and a few ways of passing an `int`:

```csharp
// .NET 9, 10 and 11
app.MapGet("/route/{id}", (int id) => id);
app.MapGet("/constrained/{id:int}", (int id) => id);
app.MapGet("/query", (int page, int? size) => page);
app.MapPost("/orders", (Order o) => o);

public class Order
{
    public int Id { get; set; }
    public int? Quantity { get; set; }
    public decimal Price { get; set; }
}
```

With default settings, the generated schemas are:

| Where | .NET 9 | .NET 10 and 11 |
| --- | --- | --- |
| `Order.Id` | `integer` | `["integer", "string"]` + pattern |
| `Order.Quantity` (`int?`) | `integer`, `nullable: true` | `["null", "integer", "string"]` + pattern |
| `Order.Price` (`decimal`) | `number` | `["number", "string"]` + pattern |
| `/query?page=` and `/route/{id}` | `integer` | `["integer", "string"]` + pattern |
| `/constrained/{id:int}` | `integer` | `integer` + pattern |

For `Order.Id`, the .NET 10 output is:

```json
{
  "pattern": "^-?(?:0|[1-9]\\d*)$",
  "type": ["integer", "string"],
  "format": "int32"
}
```

The pattern applies only to the string form. In JSON Schema, `pattern` ignores values that are not strings, so it says "if you send this as a string, it must look like an integer".

What did **not** change is the API. The .NET 9 app returned 200 for `{"id":"5"}` too. Its document simply did not say so.

## Where the string type comes from

ASP.NET Core creates its JSON options from the `Web` defaults, which [allow quoted numbers](https://learn.microsoft.com/en-us/dotnet/api/system.text.json.jsonserializerdefaults). The OpenAPI generator passes those options to `JsonSchemaExporter`, and the exporter reports what the options permit. Microsoft has [closed the reports as by design](https://github.com/dotnet/aspnetcore/issues/64920), saying a change of default would break too many existing apps.

Two details make the result look stranger than it is:

- **Route and query values use the same exporter.** They never pass through System.Text.Json at run time, but their schemas are built from the same options. That is why `page` gets a string type.
- **Responses use the same schema as requests.** The serializer always writes `5`, never `"5"`, but `Order` is one shared component, so a client reading the document has to assume either form.

The `{id:int}` constraint fixes the `type` because the generator sets it again from the constraint. It leaves the pattern behind, which is harmless on an integer.

## Fix 1: strict numbers, if you control the clients

There are two separate `JsonOptions` classes, and this is where most attempts go wrong. The document reads only the minimal API one, the one behind `ConfigureHttpJsonOptions`. I posted `{"id":"5"}` to both kinds of endpoint under each combination:

| `Strict` set on | Schema for `int` | Minimal API | Controller |
| --- | --- | --- | --- |
| nothing | `["integer", "string"]` | 200 | 200 |
| `AddJsonOptions` only | `["integer", "string"]` | 200 | **400** |
| `ConfigureHttpJsonOptions` only | `integer` | **400** | 200 |
| both | `integer` | **400** | **400** |

The middle rows are the traps. With `AddJsonOptions` only, your controllers reject quoted numbers while the document still advertises them. With `ConfigureHttpJsonOptions` only, a controller app gets a clean document and no change in behavior, which may be exactly what you want.

Setting both makes the document and the API agree, but it is a breaking change for anyone who sends `"5"`. JavaScript front ends that post raw form values are the usual case. They will start getting [the JSON value could not be converted](/2026/05/fix-jsonexception-the-json-value-could-not-be-converted/) errors.

Query strings are unaffected. `?page=5` returned 200 in every configuration.

## Fix 2: change the document, not the API

If you cannot rule out clients that send strings, keep the serializer as it is and drop the string type from numeric schemas:

```csharp
// .NET 10 or 11, Microsoft.AspNetCore.OpenApi 10.0.16 or 11.0.1
using Microsoft.AspNetCore.OpenApi;
using Microsoft.OpenApi;

builder.Services.AddOpenApi(o => o.AddSchemaTransformer<NumericSchemaTransformer>());

public sealed class NumericSchemaTransformer : IOpenApiSchemaTransformer
{
    public Task TransformAsync(OpenApiSchema schema,
        OpenApiSchemaTransformerContext context, CancellationToken ct)
    {
        const JsonSchemaType numeric = JsonSchemaType.Integer | JsonSchemaType.Number;

        if (schema.Type is { } type
            && (type & numeric) != 0
            && type.HasFlag(JsonSchemaType.String))
        {
            schema.Type = type & ~JsonSchemaType.String;
            schema.Pattern = null;
        }

        return Task.CompletedTask;
    }
}
```

`JsonSchemaType` is a flags enum, so clearing one bit keeps `Null` intact: `int?` becomes `["null", "integer"]`. In my run this cleaned up route, query and body schemas, list items, `long`, `decimal` and `double`. It left the regex on a `string` property with `[RegularExpression]` alone, because that schema has no numeric type. `{"id":"5"}` still returned 200 on both endpoint kinds.

The document is now slightly narrower than the API, which is what .NET 9 gave you. For more on this extension point, see [customizing the document with operation and schema transformers](/2026/07/how-to-customize-openapi-with-operation-and-schema-transformers-in-aspnetcore-11/).

## Fix 3: one type or property at a time

The attribute form works when only some models should be strict:

```csharp
// .NET 10 or 11, C# 14
[JsonNumberHandling(JsonNumberHandling.Strict)]
public class Order
{
    public int Id { get; set; }
    public int? Quantity { get; set; }
}
```

It changes both the schema and the behavior, for minimal APIs and controllers alike. There is one difference between versions:

| Property under the attribute | .NET 10 schema | .NET 11 schema | `"5"` in the body |
| --- | --- | --- | --- |
| `int Id` | `integer` | `integer` | 400 |
| `int? Quantity` | `["null", "integer", "string"]` + pattern | `["null", "integer"]` | 400 |

So on .NET 10 the document is wrong for nullable numbers under the attribute: it offers a string that the API rejects. Putting the attribute directly on the `int?` property gave the same result. Use the global option or the transformer there.

The attribute also cannot help with route and query parameters, since there is no property to put it on.

## What NSwag and Kiota generate from it

Whether this matters to you depends mostly on your client generator. I ran the .NET 10 documents through several versions of both, using their library packages, and looked at `Order.Id` in the C# output:

| Generator | OpenAPI 3.1 (default) | OpenAPI 3.0 |
| --- | --- | --- |
| NSwag 14.6.1, 14.6.3, 14.8.0 | `int` | **`Id3`**, an empty wrapper class |
| Kiota 1.29.0 to 1.34.1 | **`UntypedNode`** | `int?` |
| Kiota 1.35.0 to 1.40.0 | `int?` | `int?` |

**Kiota: upgrade first.** Older versions print this warning and fall back to an untyped value. For query parameters the fallback is `string`:

```text
OpenAPI warning: #/paths/~1route~1{id}/get/parameters/0/schema - The format int32
is not supported by Kiota for the type Integer, String and the string type will be used.
```

[Kiota 1.35.0](https://github.com/microsoft/kiota/blob/main/CHANGELOG.md) maps a numeric type combined with `string` to the numeric type. On that version or later, you need no server change to get `int?` in the client.

**NSwag: do not switch to OpenAPI 3.0 as a workaround.** Setting `OpenApiVersion` to `OpenApi3_0` looks like the way back to .NET 9 output, but it is worse here. OpenAPI 3.0 has no type arrays, so the generator writes an `anyOf`:

```json
{
  "pattern": "^-?(?:0|[1-9]\\d*)$",
  "anyOf": [{ "type": "integer" }, { "type": "string" }],
  "format": "int32"
}
```

NSwag turns each of those into its own class with no value in it, so `QueryAsync(int page, int? size)` becomes `QueryAsync(Page page, Size size)`. If you must publish 3.0, combine it with the transformer from Fix 2. With both in place, NSwag 14.8.0 went back to `int` and `int?`.

Older Kiota had its own problem with 3.0: `int?` properties still came out as `UntypedNode` through 1.34.1.

If you are choosing between the two tools, start with [generating a strongly typed client from an OpenAPI spec](/2026/04/how-to-generate-strongly-typed-client-from-openapi-spec-dotnet-11/).

## Which fix to choose

- **Your generator already produces `int`:** do nothing. The document is accurate.
- **You use Kiota before 1.35.0:** upgrade it.
- **Public API, or clients you cannot check:** use the transformer. Nothing changes on the wire.
- **New API, or you own every client:** set `Strict` in both places, so the document and the API agree.
- **Controllers only, and you want the smallest change:** set `Strict` in `ConfigureHttpJsonOptions` only. Add a comment, because the next reader will assume it is a mistake.

One pattern to avoid is mapping each type by hand and forgetting some of them. The [Stack Overflow question](https://stackoverflow.com/questions/79827241) behind this post mapped `int?` and `decimal` but not `int`, so only the required parameter came out as a string. Checking for the numeric and string flags together covers every numeric type at once.

## Related

- [Nullable enums in .NET 10 built-in OpenAPI vs Swashbuckle](/2026/11/nullable-enums-in-dotnet-10-built-in-openapi-vs-swashbuckle/)
- [Migrate from Swashbuckle to the built-in OpenAPI generator](/2026/06/migrate-from-swashbuckle-to-built-in-openapi-in-dotnet-11/)
- [How to mark a controller action's response as nullable](/2026/10/how-to-mark-a-controller-action-response-as-nullable-in-aspnetcore-openapi/)
- [How to customize the OpenAPI document with transformers](/2026/07/how-to-customize-openapi-with-operation-and-schema-transformers-in-aspnetcore-11/)

## Sources

- [Microsoft Learn: OpenAPI metadata, numeric types](https://learn.microsoft.com/en-us/aspnet/core/fundamentals/openapi/include-metadata?view=aspnetcore-10.0&tabs=minimal-apis#numeric-types)
- [Microsoft Learn: What's new in ASP.NET Core 10](https://learn.microsoft.com/en-us/aspnet/core/release-notes/aspnetcore-10.0)
- [dotnet/aspnetcore #61038: integers have an additional string type with pattern](https://github.com/dotnet/aspnetcore/issues/61038)
- [dotnet/aspnetcore #64920: OpenApi default number types](https://github.com/dotnet/aspnetcore/issues/64920)
- [microsoft/kiota #6541](https://github.com/microsoft/kiota/issues/6541), the issue behind the 1.35.0 change
