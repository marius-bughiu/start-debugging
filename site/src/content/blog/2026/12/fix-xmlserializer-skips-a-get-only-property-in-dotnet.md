---
title: "Fix: XmlSerializer silently skips a get-only (computed) property in .NET"
description: "XmlSerializer only writes public properties that have a public setter, so a computed get-only property vanishes without an error. Four fixes tested on .NET 10 and 11, plus the private-setter exception and the decimal formatting trap."
pubDate: 2026-12-16
tags:
  - "xml"
  - "serialization"
  - "csharp"
  - "dotnet"
  - "dotnet-11"
---

**Short answer:** `XmlSerializer` only maps public properties that have a **public setter** (collections are the one exception). A get-only property such as `public string AmountAsString => Value.ToString("F2");` is dropped while the type is being mapped, so it never shows up in the XML and nothing throws, not even when you put `[XmlElement]` on it. Give the property a public setter (a no-op `set { }`, an `init` accessor, or a real setter that parses the value back), or take over the output with `IXmlSerializable`. If the goal is just "two decimals in the XML", skip the string property entirely and round the `decimal` itself. Every result below comes from one probe run on .NET 11.0.0 (SDK 11.0.100) and .NET 10.0.10 (SDK 10.0.302) on macOS arm64; both runtimes printed identical output.

## The repro: two properties that never reach the XML

This is the shape of the [Stack Overflow question](https://stackoverflow.com/questions/79950869) that keeps getting asked in one form or another: a `decimal` plus a formatted string version of it.

```csharp
// .NET 11, C# 14
using System.Xml.Serialization;

public class DecimalTestCase
{
    [XmlElement("IAmDecimal")]
    public decimal Value { get; set; }

    [XmlElement("IAmString")]
    public string AmountAsString => Value.ToString("c2");

    [XmlElement("IAmAlsoString")]
    public string AnotherTry
    {
        get { return Value.ToString("c2"); }
    }
}

var serializer = new XmlSerializer(typeof(DecimalTestCase));
serializer.Serialize(Console.Out, new DecimalTestCase { Value = 123.1234m });
```

Output on both runtimes (namespaces stripped for readability):

```xml
<DecimalTestCase><IAmDecimal>123.1234</IAmDecimal></DecimalTestCase>
```

Neither `IAmString` nor `IAmAlsoString` appears. The `[XmlElement]` attribute does not help, and neither does `[XmlAttribute]`: a get-only property tagged as an attribute was skipped the same way in the probe. The expression-bodied form (`=>`) and the block-bodied getter compile to exactly the same thing, a property with a getter and no setter, so they fail the same way.

## Why XmlSerializer drops get-only properties

`XmlSerializer` is a round-trip serializer. When you construct one, it builds a mapping for the type that has to work in both directions, and it generates the reader and the writer together. A member that it cannot assign during deserialization is not part of the contract, so it is not written either.

The rule lives in `StructModel.GetPropertyModel` in `System.Private.Xml` ([Models.cs at v11.0.0](https://github.com/dotnet/runtime/blob/v11.0.0/src/libraries/System.Private.Xml/src/System/Xml/Serialization/Models.cs)):

```csharp
// dotnet/runtime v11.0.0, System.Private.Xml, Models.cs (excerpt)
if (!propertyInfo.CanWrite && typeDesc.Kind != TypeKind.Collection && typeDesc.Kind != TypeKind.Enumerable)
    return null;
```

Returning `null` means "this member does not exist as far as XML is concerned". It happens before attributes are applied, which is why `[XmlElement]` on a get-only property is silently ignored rather than reported. The [documentation](https://learn.microsoft.com/en-us/dotnet/standard/serialization/introducing-xml-serialization) says the same thing in one line: XML serialization does not convert methods, indexers, private fields, or read-only properties, except read-only collections.

That exception is real and easy to confirm. A get-only `List<string>` property *is* serialized, because the deserializer can call `Add` on the existing instance instead of assigning a new one:

```csharp
// .NET 11, C# 14
public class WithCollection
{
    public decimal Value { get; set; }

    [XmlElement("Formatted")]
    public List<string> Formatted { get; } = ["a", "b"];
}
// <WithCollection><Value>123.1234</Value><Formatted>a</Formatted><Formatted>b</Formatted></WithCollection>
```

A get-only auto-property with an initializer (`public string Fixed { get; } = "constant";`) is still a non-collection without a setter, so the probe wrote an empty root element for that type and nothing else.

## Fix 1: round the decimal instead of adding a string

Before choosing a serializer trick, look at what the formatted string was for. In the original question the type carries an ISO 20022 namespace, where amounts are `xs:decimal`-based types. A string produced by `"c2"` is wrong there anyway: the currency format is culture-dependent. The probe printed this for `123.1234m.ToString("c2")`:

| Culture | `"c2"` | `"F2"` | `"F2"` with `InvariantCulture` |
|---|---|---|---|
| en-US | `$123.12` | `123.12` | `123.12` |
| de-DE | `123,12 €` | `123,12` | `123.12` |
| fr-FR | `123,12 €` | `123,12` | `123.12` |
| ja-JP | `¥123.12` | `123.12` | `123.12` |

None of the `"c2"` outputs is a valid `xs:decimal`, and on a German server even `"F2"` is not. (See [CurrentCulture vs CurrentUICulture in .NET](/2026/12/currentculture-vs-currentuiculture-in-dotnet/) for which culture those format calls pick up.)

`XmlSerializer` already writes `decimal` values with `XmlConvert.ToString`, which is culture-invariant, and a .NET `decimal` remembers its scale. So the cleanest fix is to make the decimal itself carry two decimal places:

```csharp
// .NET 11, C# 14
public class Payment
{
    private decimal _amount;

    [XmlElement("InstdAmt")]
    public decimal Amount
    {
        get => _amount;
        set => _amount = decimal.Round(value, 2, MidpointRounding.AwayFromZero) + 0.00m;
    }
}
// new Payment { Amount = 1m }        -> <InstdAmt>1.00</InstdAmt>
// new Payment { Amount = 123.1234m } -> <InstdAmt>123.12</InstdAmt>
```

The `+ 0.00m` matters. `decimal.Round` never *adds* scale: `decimal.Round(1m, 2)` is still `1`, and `decimal.Round(123.1m, 2)` is `123.1`. Adding `0.00m` lifts the scale to at least two, so `1` becomes `1.00` and `123.1` becomes `123.10`. The probe's scale table:

| Input | `decimal.Round(x, 2)` | `AwayFromZero` | `Round(x, 2) + 0.00m` |
|---|---|---|---|
| `1` | `1` | `1` | `1.00` |
| `123.1` | `123.1` | `123.1` | `123.10` |
| `123.1234` | `123.12` | `123.12` | `123.12` |
| `0.005` | `0.00` | `0.01` | `0.00` |

The last row is the other trap. The default `MidpointRounding` is `ToEven` (banker's rounding), so `0.005` rounds down to `0.00`. If your business rule is "half up", pass `MidpointRounding.AwayFromZero` explicitly. Rounding in the setter also means deserialized values are normalized the same way, which a formatted string property never gives you.

## Fix 2: give the string property a public setter

If you really do need a second, derived element, the serializer needs a public setter it can call. There are three ways to write one, and they behave very differently on the way back in.

```csharp
// .NET 11, C# 14
using System.Globalization;
using System.Xml.Serialization;

public class NoOpSetter
{
    [XmlElement("IAmDecimal")]
    public decimal Value { get; set; }

    [XmlElement("IAmString")]
    public string AmountAsString
    {
        get => Value.ToString("F2", CultureInfo.InvariantCulture);
        set { } // required by XmlSerializer, ignored on purpose
    }
}

public class InitSetter
{
    [XmlElement("IAmDecimal")]
    public decimal Value { get; set; }

    [XmlElement("IAmString")]
    public string AmountAsString
    {
        get => Value.ToString("F2", CultureInfo.InvariantCulture);
        init { }
    }
}

public class ThrowingSetter
{
    [XmlElement("IAmDecimal")]
    public decimal Value { get; set; }

    [XmlElement("IAmString")]
    public string AmountAsString
    {
        get => Value.ToString("F2", CultureInfo.InvariantCulture);
        set => throw new NotSupportedException();
    }
}
```

All three serialize the same:

```xml
<NoOpSetter><IAmDecimal>123.1234</IAmDecimal><IAmString>123.12</IAmString></NoOpSetter>
```

Deserializing `<IAmDecimal>5</IAmDecimal><IAmString>9.99</IAmString>` is where they split:

- **No-op setter:** works, `Value` is `5`, the `IAmString` content is discarded.
- **`init` setter:** an `init` accessor is a public set method as far as reflection is concerned, so `XmlSerializer` accepts it and calls it, exactly like the no-op setter. It reads slightly better because nobody can assign it after construction from C#.
- **Throwing setter:** the top-voted answer on the question suggests this, and it does fix serialization. But any document that contains the element now fails to deserialize: `InvalidOperationException: There is an error in XML document (line, position).` with an inner `NotSupportedException` thrown by your setter. If the XML you write is ever read back by the same type, use a no-op or `init` setter instead.

If the element should only appear sometimes, `XmlSerializer` also honours a public `bool ShouldSerializeAmountAsString()` method on the same type; return `false` and the element is omitted (the probe checked this with `Value != 0`).

## Fix 3: make the string the real property and ignore the decimal

When the XML contract is the formatted string and the decimal is only your in-memory convenience, flip the roles: ignore the decimal and let the string property own the value in both directions.

```csharp
// .NET 11, C# 14
using System.Globalization;
using System.Xml.Serialization;

public class Surrogate
{
    [XmlIgnore]
    public decimal Value { get; set; }

    [XmlElement("IAmString")]
    public string AmountAsString
    {
        get => Value.ToString("F2", CultureInfo.InvariantCulture);
        set => Value = decimal.Parse(value, NumberStyles.Number, CultureInfo.InvariantCulture);
    }
}
// Serialize:   <Surrogate><IAmString>123.12</IAmString></Surrogate>
// Deserialize: <IAmString>9.99</IAmString> -> Value = 9.99
```

This is the only variant that round-trips: write `123.1234`, read back `123.12`. Bad input surfaces as `InvalidOperationException: There is an error in XML document (line, position).` with an inner `FormatException` naming the offending string, which is what you want from a parser. Pin the culture in both directions, or a server running under `de-DE` will write `123,12` and fail to read `123.12`.

## Fix 4: write the XML yourself with IXmlSerializable

For a type with several computed values, or where you need full control over element order, implement `IXmlSerializable`. Then the property can stay get-only, because the serializer no longer reflects over members at all.

```csharp
// .NET 11, C# 14
using System.Globalization;
using System.Xml;
using System.Xml.Schema;
using System.Xml.Serialization;

public class Manual : IXmlSerializable
{
    public decimal Value { get; set; }
    public string AmountAsString => Value.ToString("F2", CultureInfo.InvariantCulture);

    public XmlSchema? GetSchema() => null;

    public void WriteXml(XmlWriter writer)
    {
        writer.WriteElementString("IAmDecimal", XmlConvert.ToString(Value));
        writer.WriteElementString("IAmString", AmountAsString);
    }

    public void ReadXml(XmlReader reader)
    {
        reader.ReadStartElement();
        Value = reader.ReadElementContentAsDecimal("IAmDecimal", "");
        if (reader.IsStartElement("IAmString")) reader.Skip();
        reader.ReadEndElement();
    }
}
// <Manual><IAmDecimal>123.1234</IAmDecimal><IAmString>123.12</IAmString></Manual>
```

`WriteXml` writes the content inside the root element; `XmlSerializer` writes the root itself. `ReadXml` must consume the whole element, including the end tag, or the next sibling is read from the wrong position. That bookkeeping is the cost of this approach, so reserve it for types where the setter tricks become ugly. If you find yourself writing many of these, `XElement`-based `ToXElement()` / `FromXElement()` methods with LINQ to XML are often simpler than fighting `XmlSerializer` at all.

## Gotcha: a private or internal setter throws instead of skipping

You might expect `private set` to be the polite way to say "serializable but not publicly assignable". With `XmlSerializer` it is the opposite: it turns a silent skip into a hard failure at construction time.

```csharp
// .NET 11, C# 14
public class PrivateSetter
{
    public decimal Value { get; set; }
    public string AmountAsString
    {
        get => Value.ToString("F2", CultureInfo.InvariantCulture);
        private set { }
    }
}

new XmlSerializer(typeof(PrivateSetter)); // throws
```

```text
System.InvalidOperationException: Cannot deserialize type 'PrivateSetter' because it contains property 'AmountAsString' which has no public setter.
   at System.Xml.Serialization.TypeScope.GetSettableMembers(StructMapping mapping, List`1 list)
   ...
   at System.Xml.Serialization.XmlSerializer..ctor(Type type, String defaultNamespace)
```

`internal set` throws the same exception, with or without `[XmlElement]`. The property passes the `CanWrite` check in `GetPropertyModel` (a private setter still counts as a setter), so it gets mapped, and then `TypeScope.CanWriteProperty` ([Types.cs at v11.0.0](https://github.com/dotnet/runtime/blob/v11.0.0/src/libraries/System.Private.Xml/src/System/Xml/Serialization/Types.cs)) rejects it while the deserializer is generated:

```csharp
// dotnet/runtime v11.0.0, System.Private.Xml, Types.cs (excerpt)
// If the property is a collection, we don't need a setter.
if (typeDesc.Kind == TypeKind.Collection || typeDesc.Kind == TypeKind.Enumerable)
    return true;
// Else the property needs a public setter.
return propertyInfo.SetMethod != null && propertyInfo.SetMethod.IsPublic;
```

The error says "deserialize" even if you only ever call `Serialize`, because the constructor builds both halves. So the full rule is: no setter means silently skipped, non-public setter means exception, public setter (including `init`) means serialized.

## Variants that look similar but are different problems

**Positional records.** `public record Amount(decimal Value)` fails earlier, with `InvalidOperationException: Amount cannot be serialized because it does not have a parameterless constructor.` That is a constructor problem, not a property problem; add a parameterless constructor or use a nominal record with `{ get; set; }` properties. The tradeoffs between those shapes are in [record vs class vs struct in C#](/2026/05/record-vs-class-vs-struct-in-csharp-a-decision-matrix/).

**DataContractSerializer.** Switching serializers does not make a pure get-only property work. `[DataMember]` on a property without a setter throws `InvalidDataContractException: No set method for property 'AmountAsString' in type '<YourType>'.` Unlike `XmlSerializer`, though, `DataContractSerializer` accepts a **private** setter, so `[DataMember] public string AmountAsString { get => ...; private set { } }` serializes fine and reads back without error.

**System.Text.Json.** JSON behaves the other way round: `System.Text.Json` writes public get-only properties by default and simply ignores them when reading (opt out with `JsonSerializerOptions.IgnoreReadOnlyProperties`). That difference is why code that "worked in JSON" loses fields when the same DTO is reused for XML. If you are converting a formatted value for JSON instead, a [custom JsonConverter](/2026/04/how-to-write-a-custom-jsonconverter-in-system-text-json/) is the equivalent of Fix 4, and [System.Text.Json vs Newtonsoft.Json in 2026](/2026/05/system-text-json-vs-newtonsoft-json-in-2026/) covers the other read-only-member differences between the two JSON stacks.

## How this was tested

One file-based app (`dotnet run probe.cs`) contained every type in this post plus `DataContractSerializer` and culture cases. It serialized each type with `XmlSerializer` through an `XmlWriter` with an empty namespace map, deserialized the hand-written documents shown above, and caught and printed every exception. It ran on .NET 11.0.0 (SDK 11.0.100, `#:property TargetFramework=net11.0`) and on .NET 10.0.10 (SDK 10.0.302, `net10.0`), with `#:property PublishAot=false` so the reflection-based serializer is available, on macOS arm64 under the invariant culture except where the culture table says otherwise. The two output files differed only in the runtime version line. No .NET Framework run was done; the documented rule is the same there, but the private-setter exception text above is from .NET 10 and 11 only.

## Related

- [CurrentCulture vs CurrentUICulture in .NET](/2026/12/currentculture-vs-currentuiculture-in-dotnet/)
- [How to write a custom JsonConverter in System.Text.Json](/2026/04/how-to-write-a-custom-jsonconverter-in-system-text-json/)
- [Record vs class vs struct in C#: a decision matrix](/2026/05/record-vs-class-vs-struct-in-csharp-a-decision-matrix/)
- [System.Text.Json vs Newtonsoft.Json in 2026](/2026/05/system-text-json-vs-newtonsoft-json-in-2026/)
- [How to make System.Text.Json ignore a property with the required modifier](/2026/08/how-to-make-system-text-json-ignore-a-property-with-the-required-modifier/)

## Sources

- [Introducing XML serialization (Microsoft Learn)](https://learn.microsoft.com/en-us/dotnet/standard/serialization/introducing-xml-serialization)
- [XmlSerializer class (Microsoft Learn)](https://learn.microsoft.com/en-us/dotnet/api/system.xml.serialization.xmlserializer)
- [IXmlSerializable interface (Microsoft Learn)](https://learn.microsoft.com/en-us/dotnet/api/system.xml.serialization.ixmlserializable)
- [Models.cs at dotnet/runtime v11.0.0](https://github.com/dotnet/runtime/blob/v11.0.0/src/libraries/System.Private.Xml/src/System/Xml/Serialization/Models.cs)
- [Types.cs at dotnet/runtime v11.0.0](https://github.com/dotnet/runtime/blob/v11.0.0/src/libraries/System.Private.Xml/src/System/Xml/Serialization/Types.cs)
- [Stack Overflow: XmlSerializer does not serialize a derived value](https://stackoverflow.com/questions/79950869)
