---
title: "How to flatten a nested JSON object to one property in System.Text.Json"
description: "Read [{\"id\":\"A\"}] into a List<string> with System.Text.Json. No built-in attribute does it, but an internal surrogate property does, without a custom converter. Compared with a converter and a JsonTypeInfo modifier on .NET 10 and .NET 11: round trips, null and missing ids, error paths, source generation and Native AOT."
pubDate: 2026-12-30
template: how-to
tags:
  - "dotnet"
  - "dotnet-11"
  - "csharp"
  - "system-text-json"
  - "json"
  - "native-aot"
---

**Short answer:** System.Text.Json has no attribute that maps `[{"id":"A"},{"id":"B"}]` straight to a `List<string>`, but you don't need a custom converter either. Put `[JsonIgnore]` on the `List<string>` you want to use, and add an `internal` property marked `[JsonInclude, JsonPropertyName("data")]` whose type matches the JSON and whose getter and setter translate to and from the list. It round-trips, reports exact error paths, and works with source generation and Native AOT. Write a converter when the same shape appears in many classes, and use a `JsonTypeInfo` modifier when you can't edit the class. All the code below ran on .NET 11.0.0 and .NET 10, built with SDK 11.0.100.

## The shape you have and the shape you want

An API wraps every value in an object:

```json
{ "data": [ { "id": "A" }, { "id": "B" } ], "total": 2 }
```

You want `report.Ids` to be a plain `List<string>` containing `A` and `B`. This is the situation in [a Stack Overflow question](https://stackoverflow.com/questions/79819446/can-i-deserialize-a-nested-json-property-in-place-of-its-object) whose author hoped to avoid both a converter and Json.NET.

Declaring `List<string>` directly fails, because the serializer finds an object where it needs a string. `[JsonPropertyName]` doesn't help: it takes a property name, not a path, so `"data.id"` would look for a property literally called `data.id`.

The wrapper type has to exist somewhere. What you can choose is whether the rest of your code ever sees it.

## Flatten it with a surrogate property

1. **Describe one JSON element.** Create a small internal type with the single property you care about. Unknown members in the JSON are skipped by default, so you don't have to list them.
2. **Hide the friendly property.** Mark the `List<string>` with `[JsonIgnore]`.
3. **Add the surrogate.** Give it the real JSON name, mark it `[JsonInclude]` because it isn't public, and translate in both directions.
4. **Decide what a bad element means.** Use `required` for a missing `id`, and throw `JsonException` for a null one.

```csharp
// .NET 11, C# 15 (also runs on .NET 10)
using System.Text.Json;
using System.Text.Json.Serialization;

public class Report
{
    [JsonIgnore]
    public List<string> Ids { get; set; } = [];

    [JsonInclude, JsonPropertyName("data")]
    internal List<IdItem>? IdsJson
    {
        get => Ids.ConvertAll(id => new IdItem { Id = id });
        set => Ids = value?.ConvertAll(item => item?.Id
            ?? throw new JsonException("Every element of \"data\" needs a non-null \"id\".")) ?? [];
    }

    public int Total { get; set; }
}

internal sealed class IdItem
{
    [JsonPropertyName("id")]
    public required string Id { get; init; }
}
```

Usage is ordinary:

```csharp
var options = new JsonSerializerOptions(JsonSerializerDefaults.Web);

var report = JsonSerializer.Deserialize<Report>(
    """{"data":[{"id":"A"},{"id":"B"}],"total":2}""", options)!;

Console.WriteLine(string.Join(", ", report.Ids));             // A, B
Console.WriteLine(JsonSerializer.Serialize(report, options)); // {"data":[{"id":"A"},{"id":"B"}],"total":2}
```

In a real app, keep `options` in a static field instead of creating it per call.

### The same trick for a single object

If the JSON has `"customer": {"id": "C1", "name": "Ann"}` and you only want the ID:

```csharp
// .NET 11, C# 15 (also runs on .NET 10)
public class Order
{
    [JsonIgnore]
    public string? CustomerId { get; set; }

    [JsonInclude, JsonPropertyName("customer")]
    internal IdItem? CustomerJson
    {
        get => CustomerId is null ? null : new IdItem { Id = CustomerId };
        set => CustomerId = value?.Id;
    }
}
```

Flattening loses data by design. Serializing that `Order` writes `{"customer":{"id":"C1"}}`, and `name` is gone. Don't send the result to an endpoint that treats missing members as deletions.

## What happens with null, missing and wrong values

This is where the approaches differ. I ran the same inputs through the `Report` class above, through the converter from the accepted Stack Overflow answer, and through the stricter converter in the next section. That accepted converter deserializes a `List<IdObject>` using a private record, then selects the IDs.

| Input for `data` | Surrogate property | Accepted-answer converter | Strict converter (below) |
| --- | --- | --- | --- |
| `[]` | empty list | empty list | empty list |
| `null` | empty list | **`null`** | **`null`** |
| property absent | initializer kept | initializer kept | initializer kept |
| `[{"id":"A"},{}]` | `JsonException` | `A` and a **null string** | `JsonException` |
| `[{"id":"A"},{"id":null}]` | `JsonException` | `A` and a **null string** | `JsonException` |
| `[{"id":"A"},null]` | `JsonException` | **`NullReferenceException`** | `JsonException` |
| `[{"id":"A"},{"id":7}]` | `JsonException` | `JsonException` | `JsonException` |

Two rows deserve attention:

- **A JSON `null` overwrites your `= []` initializer** when a converter is used. The serializer doesn't call a converter for null unless it overrides `HandleNull`, so it assigns `null` to a property declared non-nullable. The surrogate's setter does run, so `?? []` catches it.
- **Null strings in a `List<string>`** are easy to miss, because nullable reference types can't warn you about them. Without `required` and the `throw`, a surrogate does the same thing. If you would rather drop bad elements than fail, make `Id` a non-required `string?` and filter in the setter.

Error locations differ as well. For the numeric `id`, `JsonException.Path` was:

- surrogate: `$.data[1].id`, the full path;
- accepted converter: `$[1].id`, which has lost `data` because the nested `Deserialize` call starts a new root;
- strict converter: `$.data`, because the serializer can't see inside a hand-written `Read`.

The null check in the surrogate's setter also reports `$.data`, since the list is complete by the time the setter runs. If you're chasing one of these messages now, see [fixing "The JSON value could not be converted"](/2026/05/fix-jsonexception-the-json-value-could-not-be-converted/).

## Use a converter when many classes share the shape

Repeating a surrogate property in ten classes gets old. A converter puts the logic in one place, and reading tokens directly avoids the intermediate objects:

```csharp
// .NET 11, C# 15 (also runs on .NET 10)
public sealed class IdListConverter : JsonConverter<List<string>>
{
    public override List<string> Read(
        ref Utf8JsonReader reader, Type typeToConvert, JsonSerializerOptions options)
    {
        if (reader.TokenType != JsonTokenType.StartArray)
            throw new JsonException($"Expected an array, got {reader.TokenType}.");

        List<string> ids = [];
        while (reader.Read() && reader.TokenType != JsonTokenType.EndArray)
            ids.Add(ReadId(ref reader));
        return ids;
    }

    private static string ReadId(ref Utf8JsonReader reader)
    {
        if (reader.TokenType != JsonTokenType.StartObject)
            throw new JsonException($"Expected an object with an \"id\", got {reader.TokenType}.");

        string? id = null;
        while (reader.Read() && reader.TokenType != JsonTokenType.EndObject)
        {
            bool isId = reader.ValueTextEquals("id"u8);
            reader.Read(); // move from the property name to its value

            if (!isId)
                reader.Skip(); // jumps over nested objects and arrays
            else if (reader.TokenType == JsonTokenType.String)
                id = reader.GetString();
            else
                throw new JsonException($"\"id\" must be a string, got {reader.TokenType}.");
        }

        return id ?? throw new JsonException("Object has no \"id\".");
    }

    public override void Write(
        Utf8JsonWriter writer, List<string> value, JsonSerializerOptions options)
    {
        writer.WriteStartArray();
        foreach (string id in value)
        {
            writer.WriteStartObject();
            writer.WriteString("id"u8, id);
            writer.WriteEndObject();
        }
        writer.WriteEndArray();
    }
}
```

Apply it to the property, not to the options:

```csharp
public class ReportWithConverter
{
    [JsonConverter(typeof(IdListConverter)), JsonPropertyName("data")]
    public List<string> Ids { get; set; } = [];
}
```

Adding `IdListConverter` to `JsonSerializerOptions.Converters` would apply it to every `List<string>` in the object graph, including the ones that really are arrays of strings.

The `Skip()` call matters. An element such as `{"x":{"id":"no"},"id":"A"}` contains a nested `id`, and without skipping, the loop would walk into that object and lose track of the structure. A converter must also finish on the closing token of the value it was given. The docs describe the "read too much or not enough" exception you get otherwise, and the [custom JsonConverter guide](/2026/04/how-to-write-a-custom-jsonconverter-in-system-text-json/) covers those rules in more depth.

This version matches `id` exactly and ignores `PropertyNameCaseInsensitive`. The accepted answer's record has the opposite trait: its `id` member has no `[JsonPropertyName]`, so naming policies apply. With `JsonNamingPolicy.SnakeCaseUpper` it wrote `{"ID":"A"}`, while the explicitly named versions kept writing `id`.

## Use a modifier when you can't edit the class

If the type comes from a package or generated code, change its contract instead. The modifier below replaces the `data` property with one typed as `List<IdItem>`:

```csharp
// .NET 11, C# 15 (also runs on .NET 10)
using System.Text.Json.Serialization.Metadata;

public class ThirdPartyReport // imagine you can't touch this
{
    public List<string> Data { get; set; } = [];
}

public static class ReportContract
{
    public static void FlattenData(JsonTypeInfo info)
    {
        if (info.Type != typeof(ThirdPartyReport)) return;

        for (int i = 0; i < info.Properties.Count; i++)
        {
            if (!info.Properties[i].Name.Equals("data", StringComparison.OrdinalIgnoreCase)) continue;

            JsonPropertyInfo flat = info.CreateJsonPropertyInfo(typeof(List<IdItem>), "data");
            flat.Get = obj => ((ThirdPartyReport)obj).Data.ConvertAll(id => new IdItem { Id = id });
            flat.Set = (obj, value) => ((ThirdPartyReport)obj).Data =
                ((List<IdItem>?)value)?.ConvertAll(item => item?.Id
                    ?? throw new JsonException("Null \"id\" in \"data\".")) ?? [];
            info.Properties[i] = flat;
        }
    }
}
```

```csharp
var contractOptions = new JsonSerializerOptions(JsonSerializerDefaults.Web)
{
    TypeInfoResolver = new DefaultJsonTypeInfoResolver { Modifiers = { ReportContract.FlattenData } }
};
```

If you already have a converter, the modifier can be shorter: find the property and set its `CustomConverter`. There is more on this technique in [customizing source-generated serialization with a modifier](/2026/08/how-to-customize-source-generated-system-text-json-serialization-with-a-modifier/).

## Source generation and Native AOT

I published each approach with `PublishAot=true` for osx-arm64, using a `JsonSerializerContext`, and ran the native binary.

| Approach | .NET 10 | .NET 11 | AOT/trim warnings |
| --- | --- | --- | --- |
| `internal` surrogate | works | works | none |
| `private` surrogate | **`InvalidOperationException`** | works | `SYSLIB1038` on .NET 10 only |
| Token-reading converter | works | works | none |
| Accepted-answer converter | **`NotSupportedException`** | **`NotSupportedException`** | `IL2026`, `IL3050` |
| Modifier with `CreateJsonPropertyInfo` | works | works | `IL2026`, `IL3050` |

For the surrogate, the context needs only the root type:

```csharp
[JsonSourceGenerationOptions(JsonSerializerDefaults.Web)]
[JsonSerializable(typeof(Report))]
internal partial class AppJson : JsonSerializerContext;
```

Then call `JsonSerializer.Deserialize(json, AppJson.Default.Report)`.

**Why `internal` and not `private`.** With reflection, a private `[JsonInclude]` property works on .NET 8 and later. The source generator in .NET 10 and earlier can't reach it. My build produced warning `SYSLIB1038`, and the first use threw this (`Surrogate` and `DataJson` are the names in my test class, and the typo is in the runtime's message):

```text
InvalidOperationException: The property 'DataJson' on type 'Surrogate' which is annotated
with 'JsonIncludeAttribute' is not accesible by the source generator.
```

[Microsoft's docs](https://learn.microsoft.com/en-us/dotnet/standard/serialization/system-text-json/immutability) confirm that .NET 11 lifted the restriction. If you target only .NET 11, `private` hides the plumbing better. Otherwise use `internal`, with the context in the same assembly.

**Why the accepted converter fails.** It calls `JsonSerializer.Deserialize<List<IdObject>>` with the caller's options. Those options know only the types registered in the context, and `IdObject` is a private record nested in a generic converter, so you can't register it from outside. It remains a fine choice for a reflection-based app.

**The modifier** needs `List<IdItem>` registered with `[JsonSerializable]`, because the generator can't see a type you introduce at run time. The method is annotated as unsafe for trimming and AOT, so the warnings stay even though this case ran correctly.

## The Populate setting silently empties a surrogate

There is one trap in the surrogate pattern. With `PreferredObjectCreationHandling = JsonObjectCreationHandling.Populate`, the serializer adds items to the list returned by the getter instead of calling the setter. Here the getter returns a temporary copy, so the items go into an object nobody keeps. The first example gave me an `Ids` count of 0, with no exception.

If your options use `Populate`, opt the surrogate out:

```csharp
[JsonInclude, JsonPropertyName("data")]
[JsonObjectCreationHandling(JsonObjectCreationHandling.Replace)]
internal List<IdItem>? IdsJson { /* same accessors as before */ }
```

With that attribute the count was 2 again. The converter version wasn't affected.

## Which one to pick

- **One or two properties in classes you own:** surrogate property. It's the least code and has the best error paths.
- **The same wrapper across many classes:** the token-reading converter, applied per property.
- **A class you can't change:** a modifier.
- **You only need the IDs, once, and never write them back:** skip the mapping and use `JsonDocument` or `JsonNode`: `JsonNode.Parse(json)!["data"]!.AsArray().Select(n => (string)n!["id"]!).ToList()`.

### Read next

- [How to write a custom JsonConverter in System.Text.Json](/2026/04/how-to-write-a-custom-jsonconverter-in-system-text-json/)
- [How to customize source-generated serialization with a type-info resolver modifier](/2026/08/how-to-customize-source-generated-system-text-json-serialization-with-a-modifier/)
- [How to remove a property from a JsonElement](/2026/12/how-to-remove-a-property-from-a-jsonelement-in-system-text-json/)
- [How to make System.Text.Json ignore a property that has the required modifier](/2026/08/how-to-make-system-text-json-ignore-a-property-with-the-required-modifier/)

### Sources

- [How to write custom converters for JSON serialization](https://learn.microsoft.com/en-us/dotnet/standard/serialization/system-text-json/converters-how-to), MS Learn
- [Customize a JSON contract](https://learn.microsoft.com/en-us/dotnet/standard/serialization/system-text-json/custom-contracts), MS Learn
- [Use immutable types and properties](https://learn.microsoft.com/en-us/dotnet/standard/serialization/system-text-json/immutability), MS Learn (non-public members and source generation)
- [Can I deserialize a nested JSON property in place of its object](https://stackoverflow.com/questions/79819446/can-i-deserialize-a-nested-json-property-in-place-of-its-object), Stack Overflow, with the accepted converter by dbc
