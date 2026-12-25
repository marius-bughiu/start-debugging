---
title: "Why does XmlWriter change \\n to \\r\\n in C#, and how do I stop it?"
description: "XmlWriter defaults to NewLineHandling.Replace, so every line break in your text becomes Environment.NewLine. What None and Entitize really do, which .NET XML APIs are affected, and why XmlDocument then fails XSD maxLength."
pubDate: 2026-12-25
tags:
  - "xml"
  - "serialization"
  - "csharp"
  - "dotnet"
  - "dotnet-11"
---

**Short answer:** `XmlWriterSettings.NewLineHandling` defaults to `Replace`, which rewrites every `\n`, `\r` and `\r\n` in text content to `XmlWriterSettings.NewLineChars`. That property defaults to `Environment.NewLine`, so on Windows a `\n` in your string is written as `\r\n`. Set `NewLineHandling = NewLineHandling.Entitize` if the value must survive a write and a read unchanged, or `NewLineHandling.None` if you need the raw characters written exactly as they are. `StringWriter.NewLine` has no effect here, because `XmlWriter` never calls `WriteLine`.

`None` is the usual advice, but it loses data in attributes and does not protect a `\r`. The results below come from two console probes run on .NET 10.0.14 and .NET 11.0.0 on macOS arm64. The newline results were identical on both runtimes. Because the Unix default for `NewLineChars` is `\n`, I set it to `"\r\n"` explicitly wherever the Windows output matters.

## The repro: a StringWriter setting that does nothing

This is adapted from a [Stack Overflow question](https://stackoverflow.com/questions/79888396) about bank messages that failed schema validation after passing through a C# application:

```csharp
// .NET 11, C# 14
using System.Xml;

var settings = new XmlWriterSettings
{
    OmitXmlDeclaration = true,
    NewLineChars = "\r\n" // already the default on Windows
};

var output = new StringWriter { NewLine = "\n" }; // ignored by XmlWriter
using (var writer = XmlWriter.Create(output, settings))
{
    writer.WriteStartElement("Nm");
    writer.WriteString("te\nxt");
    writer.WriteEndElement();
}

Console.WriteLine(output.ToString().Contains("te\r\nxt")); // True
```

`TextWriter.NewLine` is only used by the `WriteLine` overloads. `XmlWriter` does its own newline processing as it scans the text, then hands finished characters to the `TextWriter`. The defaults are visible in the [`XmlWriterSettings` source](https://github.com/dotnet/runtime/blob/v10.0.0/src/libraries/System.Private.Xml/src/System/Xml/Core/XmlWriterSettings.cs), where `Initialize` sets `NewLineHandling.Replace` and `Environment.NewLine`. The .NET Framework reference source has the same `NewLineChars` default.

The platform dependence is easy to miss. The same code leaves `\n` alone on Linux and macOS, but there it converts `\r\n` to `\n`. A test that passes in a Linux CI container can fail on a Windows developer machine, much like the [startup-dependent defaults of `CurrentCulture`](/2026/12/currentculture-vs-currentuiculture-in-dotnet/).

## What Replace, Entitize and None write

With `NewLineChars = "\r\n"`, `WriteString` produced this for element text:

| Mode | input `a\nb` | input `a\r\nb` | input `a\rb` |
|---|---|---|---|
| `Replace` (default) | `a\r\nb` | `a\r\nb` | `a\r\nb` |
| `Entitize` | `a\nb` | `a&#xD;\nb` | `a&#xD;b` |
| `None` | `a\nb` | `a\r\nb` | `a\rb` |

And `WriteAttributeString` produced this for attribute values:

| Mode | input `a\nb` | input `a\r\nb` | input `a\rb` |
|---|---|---|---|
| `Replace` (default) | `a&#xA;b` | `a&#xD;&#xA;b` | `a&#xD;b` |
| `Entitize` | `a&#xA;b` | `a&#xD;&#xA;b` | `a&#xD;b` |
| `None` | `a\nb` | `a\r\nb` | `a\rb` |

`Replace` only rewrites line breaks in text. In attributes it behaves exactly like `Entitize`, and it also escapes tabs as `&#x9;`.

CDATA sections, comments and `WriteRaw` are included too. In `Replace` mode, all three had `\n` converted to `\r\n`. So wrapping the value in CDATA is not a way around the problem, and "raw" does not mean untouched. `Entitize` leaves line breaks in those three alone, since character references have no meaning inside CDATA or comments.

## Which mode survives a round trip

What gets written is only half of it. The XML specification requires a parser to [normalize line endings](https://www.w3.org/TR/REC-xml/#sec-line-ends): a literal `\r\n` or a lone `\r` is reported to the application as `\n`. Literal line breaks in attribute values are [turned into spaces](https://www.w3.org/TR/REC-xml/#AVNormalize). Character references such as `&#xD;` are exempt from both rules.

I wrote each value, then read it back with `XElement.Parse`, which uses a normalizing reader:

| Mode | text `\n` | text `\r\n` | text `\r` | attribute, any line break |
|---|---|---|---|---|
| `Replace` | kept | becomes `\n` | becomes `\n` | kept |
| `Entitize` | kept | kept | kept | kept |
| `None` | kept | becomes `\n` | becomes `\n` | becomes a space |

These results were the same with `NewLineChars` set to `"\r\n"` and to `"\n"`. Two conclusions follow:

- For a text value that only contains `\n`, the default `Replace` is harmless **if the consumer uses a conforming parser**. The `\r\n` on disk is read back as `\n`.
- `Entitize` is the only mode that preserved every input. `None` is the worst choice for attributes: a multi-line value comes back on one line.

## The fix: Entitize for data, None for exact characters

For most code that writes application data, use this:

```csharp
// .NET 11, C# 14
using System.Text;
using System.Xml;

var settings = new XmlWriterSettings
{
    Encoding = new UTF8Encoding(encoderShouldEmitUTF8Identifier: false),
    Indent = true,
    NewLineChars = "\n",                        // same layout on every OS
    NewLineHandling = NewLineHandling.Entitize  // keep line breaks in values
};
```

The two newline properties do different jobs. With `Entitize` or `None`, `NewLineChars` still controls the line breaks the writer inserts for indentation, but no longer touches your text. With `Indent = true`, `NewLineChars = "\r\n"` and `None`, the child value `x\ny` was written as:

```text
<e>\r\n  <c>x\ny</c>\r\n</e>
```

Setting `NewLineChars = "\n"` while leaving `Replace` on also stops the `\n` to `\r\n` conversion, and gives output that does not vary by operating system. It still flattens any `\r\n` in your data to `\n`.

Choose `None` when the consumer does not parse XML properly, or when it chokes on `&#xD;`, and your line breaks are in element text rather than attributes. One case where `Entitize` gets noisy is a Base64 string made with `Base64FormattingOptions.InsertLineBreaks`. That option inserts `\r\n`, so every wrapped line ends in `&#xD;`. Drop the option instead of changing the writer.

## XmlSerializer, XDocument and XmlDocument do not agree

You may never create an `XmlWriter` yourself. To see which APIs replace line breaks by default, I sent `a\r\nb|c\rd|e\nf` through each one. On macOS, an API using `Replace` turns all three breaks into `\n`:

| API | Default behavior |
|---|---|
| `XmlWriter.Create(...)` | Replaces |
| `XElement.ToString()`, `XDocument.Save(...)` | Replaces |
| `XmlSerializer.Serialize(Stream)` or `(TextWriter)` | Replaces |
| `XmlDocument.Save(XmlWriter)` with a default writer | Replaces |
| `XmlDocument.OuterXml`, `XmlDocument.Save(Stream)` or `(TextWriter)` | Writes unchanged |
| `new XmlTextWriter(...)` | Writes unchanged |
| `DataContractSerializer.WriteObject(Stream)` | Entitizes `\r` |

`XmlSerializer` deserves attention if you are migrating. In .NET Framework, .NET Core 3.1 and .NET 5, its `Stream` and `TextWriter` overloads created an [`XmlTextWriter`](https://github.com/dotnet/runtime/blob/v5.0.0/src/libraries/System.Private.Xml/src/System/Xml/Serialization/XmlSerializer.cs), which does not replace anything. [dotnet/runtime PR 54949](https://github.com/dotnet/runtime/pull/54949) switched them to `XmlWriter.Create`, and that shipped in .NET 6. I established that from the source at each release tag, not by running the older runtimes. The consequence is that a Windows service serializing `\n` values can start emitting `\r\n` after an upgrade, with no change to its own code.

Pass your own writer to take control:

```csharp
// .NET 11, C# 14
using System.Text;
using System.Xml;
using System.Xml.Serialization;

var settings = new XmlWriterSettings
{
    Encoding = new UTF8Encoding(false),
    Indent = true,
    NewLineHandling = NewLineHandling.Entitize
};

var serializer = new XmlSerializer(typeof(Payment));
using var stream = new MemoryStream();
using (var writer = XmlWriter.Create(stream, settings))
{
    serializer.Serialize(writer, new Payment { Name = "a\r\nb\rc\nd" });
}

stream.Position = 0;
var copy = (Payment)serializer.Deserialize(stream)!;
Console.WriteLine(copy.Name == "a\r\nb\rc\nd"); // True

public class Payment
{
    public string Name { get; set; } = "";
}
```

With plain `serializer.Serialize(stream, value)`, the same string came back as `a\nb\nc\nd`. If the element is missing altogether rather than altered, that is a different problem: see [why `XmlSerializer` skips a get-only property](/2026/12/fix-xmlserializer-skips-a-get-only-property-in-dotnet/).

For LINQ to XML the approach is the same. `XDocument.Save(XmlWriter)` and `XElement.Save(XmlWriter)` use your writer's settings, while `ToString()` gives you no newline option.

## Why XSD maxLength fails after the rewrite

The person asking the question had a value of 35 characters, `A`, 33 line feeds and `B`, against a schema with `maxLength="35"`. If each `\n` becomes `\r\n`, the string is 68 characters long. It sounds like an open and shut case, but by the spec a parser should turn those pairs back into single line feeds before validation. Whether that happens depends on how you load the document.

I validated the `\r\n` version of that element in several ways:

| How the XML was read | Length seen | Valid? |
|---|---|---|
| `XmlReader.Create(textReader, settings)` | 35 | Yes |
| `XDocument.Parse` then `Validate` | 35 | Yes |
| `XmlTextReader` with `Normalization = true` | 35 | Yes |
| `XmlTextReader` with defaults | over 35 | **No** |
| `XmlDocument.LoadXml` then `Validate` | 68 | **No** |

The failures read `The actual length is greater than the MaxLength value.`

`XmlTextReader.Normalization` [defaults to `false`](https://learn.microsoft.com/en-us/dotnet/api/system.xml.xmltextreader.normalization), and `XmlDocument` keeps the `\r` as well. I checked `LoadXml` and the `Load` overloads for a stream, a `TextReader` and a file name: all four returned `a\r\nb` from a document containing a literal `\r\n`. Wrapping an existing `XmlTextReader` in `XmlReader.Create` does not fix it either.

So there are two places to repair this. On the writing side, stop producing `\r\n`. On the reading side, which also covers files you did not produce, give `XmlDocument` a normalizing reader:

```csharp
// .NET 11, C# 14
var document = new XmlDocument();
using var reader = XmlReader.Create(stream);
document.Load(reader); // "a\r\nb" in the file is now "a\nb" in the DOM
```

Be careful with `Entitize` in this scenario. If the string already contains `\r\n`, the `&#xD;` references preserve every carriage return and **every** reader in the table sees 68 characters. Entitizing is correct, since that is what your string contains, but a strict length limit then needs the value normalized first:

```csharp
// .NET 11, C# 14
var normalized = value.ReplaceLineEndings("\n");
```

[`ReplaceLineEndings`](https://learn.microsoft.com/en-us/dotnet/api/system.string.replacelineendings) also converts less common breaks such as form feed and U+2028. If you search for line breaks with a regular expression instead, .NET 11 has [an option that makes `$` and `.` recognize all of them](/2026/04/regex-anynewline-dotnet-11-preview-3/).

## Cases that still surprise people

**Settings cannot be changed after creation.** `writer.Settings.NewLineHandling = ...` throws an `XmlException`: "The 'XmlWriterSettings.NewLineHandling' property is read only and cannot be set."

**Wrapping a writer does not turn replacement off.** Calling `XmlWriter.Create(existingWriter, new XmlWriterSettings { NewLineHandling = NewLineHandling.None })` over a default writer returned the *same instance*, still reporting `Replace`. The reverse does work: an outer `Replace` over an inner `None` adds replacement. If a library hands you a writer, the fix has to go where that writer is created.

**A `\r\n` split across two calls becomes two line breaks.** `WriteString("a\r")` followed by `WriteString("\nb")` in `Replace` mode produced `a\r\n\r\nb`. This can bite code that streams text through a fixed-size buffer. `Entitize` and `None` handle each character on its own, so they have no pair to misread.

**Copying XML is affected too.** With `Replace` and Windows line endings, `writer.WriteNode(reader, true)` turned the source `a&#xD;b` into `a\r\nb`. A pass-through step that is meant to leave a message alone needs `Entitize`. If nothing in the message has to change, copy the bytes and skip the XML writer.

**Hashes and string comparisons change.** Two outputs can be equivalent XML and still differ byte for byte. Fix `NewLineChars` explicitly before you compare snapshots or hash a file. Expected strings in tests add their own trap, because a [raw string literal](/2023/03/c-raw-string-literals/) takes its line breaks from the source file, and Git may check that file out with `\r\n`.

## Picking a setting

- Values must come back exactly as written: `Entitize`.
- Output must be identical on Windows and Linux: set `NewLineChars = "\n"` as well.
- Exact raw characters, for a consumer that is not a real XML parser: `None`, and keep line breaks out of attributes.
- You read with `XmlDocument`: load through `XmlReader.Create`, whatever the writer did.

### Read next

- [Fix: XmlSerializer silently skips a get-only property in .NET](/2026/12/fix-xmlserializer-skips-a-get-only-property-in-dotnet/)
- [CurrentCulture vs CurrentUICulture in .NET](/2026/12/currentculture-vs-currentuiculture-in-dotnet/)
- [`RegexOptions.AnyNewLine` in .NET 11](/2026/04/regex-anynewline-dotnet-11-preview-3/)
- [C# raw string literals](/2023/03/c-raw-string-literals/)

### Sources

- [`XmlWriterSettings.NewLineHandling`](https://learn.microsoft.com/en-us/dotnet/api/system.xml.xmlwritersettings.newlinehandling) and [`XmlWriterSettings.NewLineChars`](https://learn.microsoft.com/en-us/dotnet/api/system.xml.xmlwritersettings.newlinechars), Microsoft Learn
- [XML 1.0, section 2.11: End-of-Line Handling](https://www.w3.org/TR/REC-xml/#sec-line-ends), W3C
- [Use XmlWriter.Create instead of XmlTextWriter, dotnet/runtime PR 54949](https://github.com/dotnet/runtime/pull/54949)
- [Why does C#'s XmlWriter change a \n to a \r\n inside a text element?](https://stackoverflow.com/questions/79888396), Stack Overflow
