---
title: "How to remove a property from a JsonElement in System.Text.Json"
description: "JsonElement is read-only, so there is no Remove. Parse into a JsonObject and call Remove, filter the properties through a Utf8JsonWriter, or splice the original bytes with Utf8JsonReader when the output must keep its exact formatting. Tested on .NET 11.0.0 and .NET 10.0.10, with escaping, duplicate keys, nested removal and a BenchmarkDotNet run on small and 1 MB payloads."
pubDate: 2026-12-14
template: how-to
tags:
  - "dotnet"
  - "dotnet-11"
  - "csharp"
  - "system-text-json"
  - "json"
---

**Short answer:** you can't. `JsonElement` (and the `JsonDocument` behind it) is a read-only view over the original UTF-8 bytes, so it has no `Remove`. On .NET 6 and later, parse into the mutable DOM instead: `var obj = JsonNode.Parse(json)!.AsObject(); obj.Remove("RemoveMe"); string output = obj.ToJsonString();`. That prints `{"Name":"Fred","Age":10}`, on one line, because `ToJsonString()` does not indent by default. If you already hold a `JsonElement`, `JsonObject.Create(element)` gives you the same mutable object. Two things the one-liner does not tell you: `ToJsonString()` re-escapes strings (`Zoë` comes back as `Zo\u00EB`), and a document with a duplicate property name throws `ArgumentException`. Both are fixable, and both are covered below. Everything here was run on .NET 11.0.0 (SDK 11.0.100) and repeated on .NET 10.0.10 with identical output.

## Why JsonElement has no Remove

System.Text.Json ships two DOMs, and the [DOM guide on MS Learn](https://learn.microsoft.com/en-us/dotnet/standard/serialization/system-text-json/use-dom) is explicit about the split: `JsonDocument` builds a read-only DOM with `Utf8JsonReader` and exposes it through `JsonElement`; `JsonNode` (namespace `System.Text.Json.Nodes`) builds a DOM that "can be changed after it's created."

A `JsonElement` is a small struct holding a reference to its `JsonDocument` and an index into that document's metadata table. The document keeps the original UTF-8 bytes and a flat list of token positions. There is no per-property object you could unlink, so a `Remove` would mean rewriting the backing buffer and every index after it. The type is designed for fast reads, and the library simply does not offer mutation on it.

`JsonSerializer.Deserialize<JsonElement>(json)` (what most people reach for first) produces exactly that read-only element. The fix is not to fight it, but to pick the right representation for the job:

1. **You need to edit the tree**: use `JsonNode` / `JsonObject`.
2. **You only need to drop properties while copying**: stream the `JsonElement` into a `Utf8JsonWriter` and skip what you don't want.
3. **You need the output byte-for-byte identical to the input, minus one property**: splice the original bytes using positions from `Utf8JsonReader`.

## The repro

This is the shape of the question as it is usually asked (a single-line JSON string, one property to remove, and output that must stay on one line):

```csharp
// .NET 11, C# 14
using System.Text.Json;

var element = JsonSerializer.Deserialize<JsonElement>(
    """{"Name":"Fred","Age":10,"RemoveMe":"???"}""");

Console.WriteLine(element.GetProperty("RemoveMe")); // ???
// element.Remove("RemoveMe");   // CS1061: 'JsonElement' does not contain a definition for 'Remove'
```

## Option 1: JsonObject.Remove (the usual answer)

```csharp
// .NET 11, C# 14 (works the same on .NET 6+)
using System.Text.Json.Nodes;

string input = """{"Name":"Fred","Age":10,"RemoveMe":"???"}""";

JsonObject obj = JsonNode.Parse(input)!.AsObject();
bool removed = obj.Remove("RemoveMe");    // true
string output = obj.ToJsonString();

Console.WriteLine(output);                // {"Name":"Fred","Age":10}
```

`JsonNode.Parse` returns `JsonNode?` (it returns `null` for the literal `null`), and `AsObject()` throws `InvalidOperationException: The node must be of type 'JsonObject'.` if the root is an array or a value. `Remove` returns `false` when the property is not there, so you do not need a `ContainsKey` check first.

If the code receives a `JsonElement` from somewhere else (a minimal API parameter, a `JsonDocument` you already parsed, a `Dictionary<string, JsonElement>` from deserialization), convert it rather than re-parsing a string:

```csharp
// .NET 11, C# 14
JsonElement element = JsonSerializer.Deserialize<JsonElement>(input);

JsonObject copy = JsonObject.Create(element)!;
copy.Remove("RemoveMe");

Console.WriteLine(copy.ToJsonString());   // {"Name":"Fred","Age":10}
Console.WriteLine(element);               // {"Name":"Fred","Age":10,"RemoveMe":"???"}  (unchanged)
```

The original element is untouched. `JsonObject.Create` builds a node tree on top of the element, and the removal only affects that tree.

`ToJsonString()` with no arguments writes compact JSON, which is what the "keep it on one line" requirement wants. Pass `new JsonSerializerOptions { WriteIndented = true }` if you ever want the opposite.

### Nested properties and arrays

`JsonNode` indexers make nested removal short:

```csharp
// .NET 11, C# 14
var node = JsonNode.Parse("""
    {"user":{"id":1,"password":"x"},"items":[{"id":1,"secret":"a"},{"id":2,"secret":"b"}]}
    """)!;

node["user"]!.AsObject().Remove("password");
foreach (JsonNode? item in node["items"]!.AsArray())
    item!.AsObject().Remove("secret");

Console.WriteLine(node.ToJsonString());
// {"user":{"id":1},"items":[{"id":1},{"id":2}]}
```

### Property order and RemoveAt

`JsonObject` keeps properties in document order. Removing and re-adding a property moves it to the end:

```csharp
// .NET 11, C# 14 (IndexOf and RemoveAt need .NET 9+)
var o = JsonNode.Parse("""{"a":1,"b":2,"c":3}""")!.AsObject();
o.Remove("b");
o["b"] = 9;
Console.WriteLine(o.ToJsonString());      // {"a":1,"c":3,"b":9}
Console.WriteLine(o.IndexOf("c"));        // 1
o.RemoveAt(0);
Console.WriteLine(o.ToJsonString());      // {"c":3,"b":9}
```

[`JsonObject.IndexOf`](https://learn.microsoft.com/en-us/dotnet/api/system.text.json.nodes.jsonobject.indexof) and [`JsonObject.RemoveAt`](https://learn.microsoft.com/en-us/dotnet/api/system.text.json.nodes.jsonobject.removeat) arrived in .NET 9. On .NET 6 to 8, remove by name.

### Case-insensitive names

`Remove` is case-sensitive by default. `obj.Remove("removeme")` returns `false` for a property named `RemoveMe`. Turn on `PropertyNameCaseInsensitive` when parsing and it matches:

```csharp
// .NET 11, C# 14
var ci = JsonNode.Parse(input, new JsonNodeOptions { PropertyNameCaseInsensitive = true })!.AsObject();
Console.WriteLine(ci.Remove("removeme")); // True
```

## Option 2: filter through a Utf8JsonWriter

If you never need to edit the tree and only want a copy without certain properties, you can skip the node allocation and write the surviving properties straight from the `JsonElement`:

```csharp
// .NET 11, C# 14
using System.Buffers;
using System.Text;
using System.Text.Json;

static string WithoutProperty(JsonElement element, string name)
{
    var buffer = new ArrayBufferWriter<byte>();
    using (var writer = new Utf8JsonWriter(buffer))
    {
        writer.WriteStartObject();
        foreach (JsonProperty property in element.EnumerateObject())
        {
            if (!property.NameEquals(name))
                property.WriteTo(writer);
        }
        writer.WriteEndObject();
    }
    return Encoding.UTF8.GetString(buffer.WrittenSpan);
}

Console.WriteLine(WithoutProperty(element, "RemoveMe")); // {"Name":"Fred","Age":10}
```

`JsonProperty.NameEquals` compares against the unescaped name without allocating a string, and `JsonProperty.WriteTo` copies the name and the whole value (including nested objects) into the writer. For removals below the root, recurse:

```csharp
// .NET 11, C# 14
static void WriteFiltered(JsonElement el, Utf8JsonWriter w, IReadOnlySet<string> drop)
{
    switch (el.ValueKind)
    {
        case JsonValueKind.Object:
            w.WriteStartObject();
            foreach (var p in el.EnumerateObject())
            {
                if (drop.Contains(p.Name)) continue;
                w.WritePropertyName(p.Name);
                WriteFiltered(p.Value, w, drop);
            }
            w.WriteEndObject();
            break;
        case JsonValueKind.Array:
            w.WriteStartArray();
            foreach (var item in el.EnumerateArray()) WriteFiltered(item, w, drop);
            w.WriteEndArray();
            break;
        default:
            el.WriteTo(w);
            break;
    }
}
```

Run against the nested sample above with `drop = {"password", "secret"}`, it prints the same `{"user":{"id":1},"items":[{"id":1},{"id":2}]}` as the `JsonNode` version. Remember to dispose the `JsonDocument` if you created one with `JsonDocument.Parse`; it rents pooled buffers.

## What both options change in your JSON

The question that started this ("serialise it with the exact same formatting it had before") hides a trap. Both options above re-serialize. Whitespace goes away, which is usually what you want, but escaping changes too. Here is a deliberately awkward input, run through both on .NET 11.0.0:

```text
input      : { "Name": "Zoë <b>&</b>", "Path": "C:\\temp", "Esc": "\u00e9", "Price": 1.10, "Big": 12345678901234567890123, "Exp": 1E+2, "RemoveMe": 1 }
JsonNode   : {"Name":"Zo\u00EB \u003Cb\u003E\u0026\u003C/b\u003E","Path":"C:\\temp","Esc":"\u00E9","Price":1.10,"Big":12345678901234567890123,"Exp":1E+2}
writer     : {"Name":"Zo\u00EB \u003Cb\u003E\u0026\u003C/b\u003E","Path":"C:\\temp","Esc":"\u00E9","Price":1.10,"Big":12345678901234567890123,"Exp":1E+2}
```

What the run shows:

- **Numbers are preserved as written.** `1.10` stays `1.10`, `1E+2` stays `1E+2`, and a 23-digit integer that fits in no .NET numeric type survives untouched. Values parsed into a `JsonNode` stay backed by their original `JsonElement` until you replace them, so nothing is round-tripped through `double`.
- **Strings are re-escaped with the default encoder.** `JavaScriptEncoder.Default` escapes non-ASCII characters and HTML-sensitive characters (`<`, `>`, `&`), so `Zoë` becomes `Zo\u00EB`. An input that already used `\u00e9` comes back as `\u00E9` (upper case), so even "already escaped" text is not byte-identical.
- **The two options produce the same document.** Parsing both outputs and comparing them with [`JsonElement.DeepEquals`](https://learn.microsoft.com/en-us/dotnet/api/system.text.json.jsonelement.deepequals) (.NET 9+) returns `true`.

The output is still valid, semantically equal JSON. If a human reads it, or something compares raw strings, pass a relaxed encoder:

```csharp
// .NET 11, C# 14
using System.Text.Encodings.Web;

var relaxed = new JsonSerializerOptions { Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping };
Console.WriteLine(obj.ToJsonString(relaxed));
// {"Name":"Zoë <b>&</b>","Path":"C:\\temp","Esc":"é","Price":1.10,"Big":12345678901234567890123,"Exp":1E+2}

// Utf8JsonWriter equivalent:
// new Utf8JsonWriter(buffer, new JsonWriterOptions { Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping })
```

`UnsafeRelaxedJsonEscaping` is "unsafe" only in the sense that the result should not be embedded raw into HTML or a `<script>` block. For an API body or a file it is the setting that keeps text readable. Note that it now unescapes `\u00e9` into `é`, so it is still not a byte-for-byte copy.

## Option 3: keep every other byte exactly as it was

When the requirement really is "the same text, minus one property" (signed payloads, golden-file tests, diffs that should show a one-line change), don't re-serialize at all. `Utf8JsonReader` exposes `TokenStartIndex` and `BytesConsumed`, which is enough to find the byte range of one top-level property and cut it out:

```csharp
// .NET 11, C# 14 (Utf8JsonReader.Skip and ValueTextEquals exist since .NET Core 3.0)
using System.Text;
using System.Text.Json;

public static class JsonSplice
{
    // Removes a top-level property and leaves every other byte of the input untouched.
    public static string RemoveProperty(string json, string name)
    {
        byte[] utf8 = Encoding.UTF8.GetBytes(json);
        var reader = new Utf8JsonReader(utf8);
        if (!reader.Read() || reader.TokenType != JsonTokenType.StartObject)
            throw new JsonException("Expected a JSON object.");

        long prevValueEnd = -1;              // end of the previous property's value
        while (reader.Read() && reader.TokenType == JsonTokenType.PropertyName)
        {
            long nameStart = reader.TokenStartIndex;
            bool match = reader.ValueTextEquals(name);
            reader.Read();
            reader.Skip();                    // jump over nested objects/arrays
            long valueEnd = reader.BytesConsumed;

            if (match)
            {
                long cutStart, cutEnd;
                if (prevValueEnd >= 0) { cutStart = prevValueEnd; cutEnd = valueEnd; } // drop ", name: value"
                else
                {
                    cutStart = nameStart;
                    reader.Read();
                    cutEnd = reader.TokenType == JsonTokenType.PropertyName
                        ? reader.TokenStartIndex  // first property: drop "name: value, "
                        : valueEnd;               // only property
                }
                return Encoding.UTF8.GetString(utf8.AsSpan(0, (int)cutStart))
                     + Encoding.UTF8.GetString(utf8.AsSpan((int)cutEnd));
            }
            prevValueEnd = valueEnd;
        }
        return json; // not found: unchanged
    }
}
```

The cut always takes one comma with it: the one before the property, or the one after it when the property is first. Output from the check run:

```text
{"Name":"Fred","Age":10,"RemoveMe":"???"}
  -> {"Name":"Fred","Age":10}
{ "RemoveMe": [1, {"x": 2}],  "Name": "Zoë",
  "Esc": "\u00e9" }
  -> { "Name": "Zoë",
  "Esc": "\u00e9" }
{"Name":"Fred", "RemoveMe":1 ,"Age":10}
  -> {"Name":"Fred" ,"Age":10}
{"RemoveMe":1}
  -> {}
{"Name":"x","Remove\u004De":true}
  -> {"Name":"x"}
{"A":1,"A":2,"RemoveMe":3}
  -> {"A":1,"A":2}
```

Line breaks, the odd space before a comma, `Zoë`, and the lower-case `\u00e9` all survive. `ValueTextEquals` compares the *unescaped* name, so a property written as `"Remove\u004De"` still matches `RemoveMe`. Because `Utf8JsonReader` validates everything it reads, invalid JSON before the removed property throws `JsonException` instead of producing garbage. Bytes after the cut are not re-validated, so run a `JsonDocument.Parse` over the result if the input is untrusted. This version removes only the first match at the top level; call it in a loop for duplicates, or extend the depth check for nested paths.

## Duplicate property names break JsonNode

JSON allows duplicate names in practice (the RFC only says they "SHOULD" be unique), and `JsonDocument` accepts them by default. `JsonObject` is a dictionary, so it does not:

```text
input      : {"A":1,"A":2,"RemoveMe":3}
JsonNode   : ArgumentException: An item with the same key has already been added. Key: A (Parameter 'key')
writer     : {"A":1,"A":2}
splice     : {"A":1,"A":2}
```

The exception is lazy. `JsonNode.Parse` succeeds, and the throw happens on the first operation that materializes the object's dictionary (in the run above, `Count` and `Remove` both threw). If you accept JSON from clients you do not control, either reject duplicates up front or use one of the element-based options. Since .NET 10, [`JsonDocumentOptions.AllowDuplicateProperties`](https://learn.microsoft.com/en-us/dotnet/api/system.text.json.jsondocumentoptions.allowduplicateproperties) (default `true`) lets you make the reader strict:

```csharp
// .NET 10+, C# 14
JsonDocument.Parse(json, new JsonDocumentOptions { AllowDuplicateProperties = false });
// JsonException: Duplicate property 'A' encountered during deserialization.
```

## How fast each option is

Measured with BenchmarkDotNet 0.15.8 on .NET 11.0.0 (SDK 11.0.100), Apple M4, macOS, run with `--inProcess` because 0.15.8 does not recognize `net11.0` as an out-of-process toolchain. Each method takes a `string`, removes one top-level property, and returns a `string`. "small" is the 41-byte sample from the question; "1MB" is an object with `id`, `RemoveMe` and an `items` array of about 15,400 small objects. The setup asserts that all three methods return identical strings before measuring.

| Method         | Size  |      Mean | Ratio | Allocated | Alloc ratio |
|----------------|-------|----------:|------:|----------:|------------:|
| JsonNodeRemove | small |  305.2 ns |  1.00 |     856 B |        1.00 |
| WriterFilter   | small |  255.8 ns |  0.84 |     712 B |        0.83 |
| Splice         | small |   95.6 ns |  0.31 |     240 B |        0.28 |
| JsonNodeRemove | 1MB   |  3,817 us |  1.00 |   5.16 MB |        1.00 |
| WriterFilter   | 1MB   |  3,685 us |  0.97 |   2.86 MB |        0.56 |
| Splice         | 1MB   |    251 us |  0.07 |   4.77 MB |        0.93 |

Read it this way:

- **For typical request-sized JSON, pick by readability.** The gap between `JsonNode` and the writer filter is about 50 ns on the small payload, and both are well under a microsecond.
- **`JsonNode` is not slow on big documents, because it is lazy.** On the 1 MB payload it was within 4% of the writer filter. The `items` array is never turned into thousands of nodes: values stay backed by the parsed `JsonDocument` and are copied out as raw JSON when written. The price shows up in memory instead (5.16 MB allocated vs 2.86 MB). That changes as soon as your code walks into the array, for example the nested `foreach` removal shown earlier, which materializes every item.
- **Splicing is in a different class** (about 15x faster on 1 MB) because it never re-encodes anything: one validation pass with `Utf8JsonReader` and two memory copies. Most of its 4.77 MB is the UTF-8 byte array plus the two halves and the final string; if your input is already UTF-8 bytes (a request body, a file), returning `byte[]` instead of `string` removes most of that.

## Gotchas worth knowing before you ship

- **`JsonSerializer.Deserialize<JsonObject>(json)` also works** and gives the same mutable object as `JsonNode.Parse(json)!.AsObject()`. `JsonSerializer.Serialize(obj)` then writes it compact. Either pair is fine; just do not mix in `JsonElement` if you plan to mutate.
- **A `JsonNode` can have only one parent.** Moving a removed child into another object works (`Remove` detaches it), but adding a node that is still attached elsewhere throws `InvalidOperationException`. Use `DeepClone()` (covered in [deep cloning and deep equality of a JsonNode](/2023/10/deep-cloning-and-deep-equality-of-a-jsonnode/)) when you need a copy.
- **Removing properties from a typed model is a serializer job, not a DOM job.** If the JSON comes from your own class, `[JsonIgnore]` or a [custom JsonConverter](/2026/04/how-to-write-a-custom-jsonconverter-in-system-text-json/) is cleaner than editing a DOM after the fact, and if the goal is to drop empty values, see [how to skip empty string properties in System.Text.Json](/2026/11/how-to-skip-empty-string-properties-in-system-text-json/).
- **Newtonsoft.Json habits do not carry over.** `JObject.Remove` plus `ToString(Formatting.None)` is the Json.NET equivalent, but its escaping defaults are its own, so do not expect identical output after a migration. The wider mapping is in [System.Text.Json vs Newtonsoft.Json in 2026](/2026/05/system-text-json-vs-newtonsoft-json-in-2026/), and the `JsonNode` additions from .NET 8 are in [the JsonNode API updates post](/2023/10/jsonnode-net-8-api-updates/).

## Sources

- [Use a JSON DOM in System.Text.Json](https://learn.microsoft.com/en-us/dotnet/standard/serialization/system-text-json/use-dom) (MS Learn)
- [`JsonObject.Remove`](https://learn.microsoft.com/en-us/dotnet/api/system.text.json.nodes.jsonobject.remove), [`JsonObject.Create`](https://learn.microsoft.com/en-us/dotnet/api/system.text.json.nodes.jsonobject.create), [`JsonObject.RemoveAt`](https://learn.microsoft.com/en-us/dotnet/api/system.text.json.nodes.jsonobject.removeat) (MS Learn API reference)
- [`JsonDocumentOptions.AllowDuplicateProperties`](https://learn.microsoft.com/en-us/dotnet/api/system.text.json.jsondocumentoptions.allowduplicateproperties) and [`JsonElement.DeepEquals`](https://learn.microsoft.com/en-us/dotnet/api/system.text.json.jsonelement.deepequals) (MS Learn API reference)
- [How to customize character encoding with System.Text.Json](https://learn.microsoft.com/en-us/dotnet/standard/serialization/system-text-json/character-encoding) (MS Learn)
- [How can I remove a property from JsonElement?](https://stackoverflow.com/questions/79647453) (Stack Overflow, the question this post answers in depth)
