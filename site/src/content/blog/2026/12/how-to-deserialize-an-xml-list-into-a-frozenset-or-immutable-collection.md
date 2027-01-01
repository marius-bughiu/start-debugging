---
title: "How to deserialize an XML list into a FrozenSet or immutable collection with XmlSerializer"
description: "XmlSerializer cannot fill a FrozenSet, and ImmutableList is worse: it comes back empty with no exception. The array surrogate that works, a 20-type matrix on .NET 10 and 11, and what missing and empty elements do."
pubDate: 2026-12-28
tags:
  - "xml"
  - "serialization"
  - "collections"
  - "csharp"
  - "dotnet"
  - "dotnet-11"
---

**Short answer:** `XmlSerializer` cannot populate a `FrozenSet<T>` directly. Put `[XmlIgnore]` on the set and expose a public **array** property whose setter calls `ToFrozenSet()`. Use `[XmlArray("Foo")]` for a wrapper and `[XmlElement("Foo")]` for repeated elements. For a space-separated attribute that can be empty, use `[XmlAttribute("Foo")]` on a `string?` property.

With a `List<T>` or `HashSet<T>` surrogate the setter never sees the items. Also watch out for `ImmutableList<T>` used directly. It serializes correctly and then deserializes to an **empty list, silently**.

## The array surrogate, ready to copy

```csharp
// .NET 11, C# 14 (also runs on .NET 10)
using System.Collections.Frozen;
using System.ComponentModel;
using System.Xml.Serialization;

var serializer = new XmlSerializer(typeof(A));

foreach (var xml in new[]
{
    "<A><Foo><int>1</int><int>2</int><int>3</int></Foo></A>",
    "<A><Foo /></A>",
    "<A />",
})
{
    var a = (A)serializer.Deserialize(new StringReader(xml))!;
    Console.WriteLine($"{xml} -> Count = {a.Foo.Count}, Contains(2) = {a.Foo.Contains(2)}");
}

public class A
{
    [XmlIgnore]
    public FrozenSet<int> Foo { get; set; } = FrozenSet<int>.Empty;

    [XmlArray("Foo")]
    [EditorBrowsable(EditorBrowsableState.Never)]
    public int[] FooXml
    {
        get => [.. Foo];
        set => Foo = (value ?? []).ToFrozenSet();
    }
}
```

```text
<A><Foo><int>1</int><int>2</int><int>3</int></Foo></A> -> Count = 3, Contains(2) = True
<A><Foo /></A> -> Count = 0, Contains(2) = False
<A /> -> Count = 0, Contains(2) = False
```

Four details in that class matter:

- **`[XmlIgnore]` on `Foo` is mandatory.** Without it, the serializer still tries to map the `FrozenSet<int>` and the constructor throws, surrogate or not.
- **`[XmlArray("Foo")]`, not `[XmlElement("Foo")]`.** `XmlArray` describes a wrapper element with items inside it, which is what this XML has. `XmlElement` describes repeated `<Foo>` elements with no wrapper.
- **`FooXml` must be public with a public setter.** An `internal` surrogate is ignored and `Foo` stays at its default. A `private set` makes the constructor throw. Those rules are covered in [why XmlSerializer skips a get-only property](/2026/12/fix-xmlserializer-skips-a-get-only-property-in-dotnet/).
- **`[EditorBrowsable(Never)]` is cosmetic.** It asks IntelliSense to hide the surrogate from consumers of your compiled library. It has no effect on serialization.

An `init` accessor on `FooXml` works too, and so does a private setter on `Foo` itself, since the serializer never touches `Foo`. That lets you expose `public FrozenSet<int> Foo { get; private set; }` on a settings object that nobody should reassign.

## Which collection types XmlSerializer accepts

The [original question](https://stackoverflow.com/questions/79848772) is about `FrozenSet<int>`, but the interesting part is that other read-only types fail in different ways, and at different times. I gave each type below the same single-property class and the same three-item XML.

| Property type | `new XmlSerializer(...)` | Serialize | Deserialize |
|---|---|---|---|
| `FrozenSet<int>` | throws, "default accessor" | - | - |
| `ImmutableHashSet<int>` | throws, "default accessor" | - | - |
| `ReadOnlySet<int>` | throws, "default accessor" | - | - |
| `ReadOnlyCollection<int>` | throws, no `Add(System.Int32)` | - | - |
| `ImmutableQueue<int>`, `ImmutableStack<int>` | throws, no `Add(System.Object)` | - | - |
| `IReadOnlyList<int>`, `IReadOnlyCollection<int>`, `IReadOnlySet<int>`, `IEnumerable<int>`, `IImmutableList<int>` | throws, "because it is an interface" | - | - |
| `IList<int>`, `ISet<int>` | throws, "because it is an interface" | - | - |
| `FrozenDictionary<string, int>` | throws, "because it implements IDictionary" | - | - |
| `ImmutableSortedSet<int>` | ok | ok | throws, parameterless constructor required |
| `ImmutableArray<int>` | ok | ok | throws `NullReferenceException` |
| **`ImmutableList<int>`** | **ok** | **ok** | **empty list, no exception** |
| `HashSet<int>`, `List<int>`, `int[]` | ok | ok | ok |

The exceptions are always an `InvalidOperationException` such as `There was an error reflecting type 'A'.`, with the useful text in `InnerException`. For the frozen set, that text is:

```text
System.InvalidOperationException: You must implement a default accessor on System.Collections.Frozen.FrozenSet`1[[System.Int32, ...]] because it inherits from ICollection.
```

## Why the message talks about a "default accessor"

`XmlSerializer` predates generics, so its idea of a collection is a shape rather than an interface. For any type that implements the non-generic `ICollection`, [`TypeScope.GetDefaultIndexer`](https://github.com/dotnet/runtime/blob/v11.0.0/src/libraries/System.Private.Xml/src/System/Xml/Serialization/Types.cs) looks for two public members:

1. A readable indexer that takes one `int`. If there is none, you get the "default accessor" message.
2. An `Add` method whose parameter type matches the indexer's return type. If there is none, you get the "must have an implementation of Add" message.

A set has no positional indexer, so `FrozenSet<T>` fails at step 1. That is also why adding a constructor or an `Add` extension method cannot help. `HashSet<T>` escapes because it does not implement the non-generic `ICollection` at all. It goes down the `IEnumerable` path, which only asks for a public `Add`.

This check also explains the worst row in the table.

### ImmutableList passes the check and loses your data

`ImmutableList<T>` has an `int` indexer and a public `Add(T)`, so it looks like a perfectly good collection. But its `Add` returns a *new* list. The serializer was written for collections that mutate in place, so the returned list goes nowhere:

```csharp
// .NET 11, C# 14: do not do this
public class B
{
    public ImmutableList<int> Foo { get; set; } = [];
}

var s = new XmlSerializer(typeof(B));
var sw = new StringWriter();
s.Serialize(sw, new B { Foo = [1, 2, 3] });          // XML contains 1, 2, 3
var back = (B)s.Deserialize(new StringReader(sw.ToString()))!;
Console.WriteLine(back.Foo.Count);                   // 0
```

Nothing throws, the file on disk is correct, and only the loaded object is wrong. If you have an `ImmutableList<T>` on any XML-serialized type today, check it with a round-trip test.

`ImmutableArray<T>` has the same defect with two different symptoms. When the property is left at `default`, the first `Add` runs on an uninitialized struct and throws a `NullReferenceException`, wrapped in `There is an error in XML document (1, 22)`. Initialize the property with `= []` and the exception goes away, but so does your data: you get an empty array, exactly like `ImmutableList<T>`. If you "fixed" that exception with an initializer, you converted a crash into silent data loss.

## Why a List or HashSet surrogate comes back empty

The natural first attempt is a mutable collection as the proxy:

```csharp
// .NET 11, C# 14: compiles, runs, returns the wrong data
[XmlIgnore]
public FrozenSet<int>? Foo { get; set; }

[XmlArray("Foo")]
public List<int>? FooXml
{
    get => Foo?.ToList();
    set => Foo = value?.ToFrozenSet();
}
```

I added logging to both accessors and deserialized the three-item document:

```text
get
set count=0
get
get
get
```

The setter ran once, with an empty list, before any item had been read. For collections, the serializer assigns an instance if the property is null, then reads the property back and calls `Add` on whatever the getter returns. Here the getter returns a fresh copy each time, so the items are added to throwaway lists. `Foo` ends up as an empty frozen set.

With an array the serializer has no choice: arrays cannot grow, so it buffers the items and calls the setter once with the finished array. The same logging on an `int[]` property printed a single line, `set [1,2,3]`.

The `HashSet<int>` proxy from the question, with a getter of `Foo?.ToHashSet() ?? []`, is slightly worse. Its getter never returns null, so the setter is never called, and `Foo` stays `null`. In the question this was hidden behind another problem: the proxy was tagged `[XmlElement]`, so the reader tried to parse the whole `<Foo>` wrapper as one `int` and failed with `ReadElementContentAs() methods cannot be called on an element that has child elements`. Changing only the attribute to `[XmlArray]` removes the exception and leaves you with a null set.

## Missing, empty, and nil elements

With `[XmlArray("Foo")]`, a missing wrapper skips the setter and keeps the default. An empty wrapper calls the setter with an empty array. Here is what happens when `Foo` starts at `[99]`.

| XML | Setter called with | `Foo` afterwards |
|---|---|---|
| `<Foo><int>1</int>...</Foo>` | the items | the items |
| no `<Foo>` element | not called | `[99]`, the default |
| `<Foo />` or `<Foo></Foo>` | empty array | empty |
| `<Foo xsi:nil="true" />` | not called | `[99]`, the default |
| two `<Foo>` elements | once for each | last one wins |
| `<Foo><int>1</int><int>1</int></Foo>` | `[1, 1]` | `[1]`, deduplicated |

Do initialize `Foo`. A nullable property with no initializer stays `null` when the element is missing, and C#'s `required` keyword does not protect you: the serializer creates the object without enforcing it, so a `required FrozenSet<int> Foo` was still `null` after reading `<A />`.

Bad input is only partly reported. `<int>x</int>` and `<int />` both throw an `InvalidOperationException` with an inner `FormatException`. A misnamed item such as `<long>5</long>` is skipped without a word. To hear about those, subscribe to the event:

```csharp
// .NET 11, C# 14
serializer.UnknownElement += (_, e) =>
    Console.WriteLine($"Unexpected <{e.Element.Name}>, expected {e.ExpectedElements}");
// Unexpected <long>, expected :int
```

### Flat lists and attributes do not keep the default

On .NET 10.0.10, when `Foo` is missing, `XmlSerializer` calls the `int[]` setter with `null` for both `[XmlElement("Foo")]` and `[XmlAttribute("Foo")]`. Reusing the first example's `value ?? []` fallback here turns that `null` into an empty array, so even a default of `[99]` becomes an empty set.

**Repeated elements.** In `<A><Foo>1</Foo><Foo>2</Foo></A>`, each `<Foo>` holds one integer. An empty set writes no elements, so it looks the same as an omitted list. A single `<Foo />` is an invalid integer. To keep the default when there are no items, ignore `null` in the setter.

```csharp
[XmlElement("Foo")]
public int[]? FooXml
{
    get => [.. Foo];
    set { if (value is not null) Foo = value.ToFrozenSet(); }
}
```

**Attributes.** `[XmlAttribute("Foo")]` on an `int[]` reads `Foo="1 2 3"`, but an empty set writes `Foo=""`. Deserializing that empty attribute or a whitespace-only value such as `Foo="   "` throws `InvalidOperationException` with an inner `FormatException`.

Use a scalar `string?` surrogate to round-trip an empty set. A missing attribute skips the setter, so the default survives and writes back as `Foo="99"`. In this example, empty and whitespace-only values clear the set and write back as `Foo=""`.

```csharp
using System;
using System.Collections.Frozen;
using System.IO;
using System.Linq;
using System.Xml;
using System.Xml.Serialization;

var serializer = new XmlSerializer(typeof(A));
A Read(string xml) => (A)serializer.Deserialize(new StringReader(xml))!;

foreach (var xml in new[]
{
    """<A Foo="3 1 3" />""", // [1, 3]
    "<A />",                 // [99]
    """<A Foo="" />""",      // []
    """<A Foo="   " />""",   // []
})
{
    using var writer = new StringWriter();
    serializer.Serialize(writer, Read(xml));
    var copy = Read(writer.ToString());
    Console.WriteLine($"[{string.Join(", ", copy.Foo.Order())}]");
}

public class A
{
    [XmlIgnore]
    public FrozenSet<int> Foo { get; set; } = [99];

    [XmlAttribute("Foo")]
    public string? FooXml
    {
        get => string.Join(" ", Foo.Order().Select(XmlConvert.ToString));
        set
        {
            if (value is null) return;
            var tokens = value.Split(
                [' ', '\t', '\r', '\n'], StringSplitOptions.RemoveEmptyEntries);
            Foo = tokens.Select(XmlConvert.ToInt32).ToFrozenSet();
        }
    }
}
```

`Order()` makes the output predictable. `Split` skips runs of XML whitespace, and `XmlConvert.ToInt32` parses every token using XML integer syntax. `Foo="1 bad 3"` still fails with an inner `FormatException`, and an out-of-range integer gives an inner `OverflowException`.

## The same pattern for other immutable types

Only the conversion in the setter changes. `ImmutableArray<T>` needs extra care on the way out, because a getter that calls `Foo.ToArray()` on a `default` array makes `Serialize` throw, with an inner `NullReferenceException`:

```csharp
// .NET 11, C# 14
[XmlIgnore]
public ImmutableArray<int> Foo { get; set; } = [];

[XmlArray("Foo")]
public int[]? FooXml
{
    get => Foo.IsDefault ? null : [.. Foo];
    set => Foo = [.. value ?? []];
}
```

For strings, the setter is the right place to choose a comparer. XML has no way to carry one, so a set that was case-insensitive before saving is only case-insensitive afterwards if you say so:

```csharp
// .NET 11, C# 14
[XmlIgnore]
public FrozenSet<string> Allowed { get; set; } = [];

[XmlArray("Hosts"), XmlArrayItem("Host")]
public string[] AllowedXml
{
    get => [.. Allowed];
    set => Allowed = (value ?? []).ToFrozenSet(StringComparer.OrdinalIgnoreCase);
}
```

Reading `API.local` and `api.LOCAL` into that property gave one entry, and `Contains("api.local")` returned true.

A `FrozenDictionary<TKey, TValue>` needs an array of a small key/value class, because `XmlSerializer` refuses everything that implements `IDictionary`:

```csharp
// .NET 11, C# 14
public class Limit
{
    [XmlAttribute("key")] public string Key { get; set; } = "";
    [XmlAttribute("value")] public int Value { get; set; }
}

public class Settings
{
    [XmlIgnore]
    public FrozenDictionary<string, int> Limits { get; set; } = FrozenDictionary<string, int>.Empty;

    [XmlArray("Limits"), XmlArrayItem("Limit")]
    public Limit[] LimitsXml
    {
        get => [.. Limits.Select(p => new Limit { Key = p.Key, Value = p.Value })];
        set => Limits = (value ?? []).ToFrozenDictionary(l => l.Key, l => l.Value);
    }
}
```

A repeated key surfaced as `ArgumentException: An item with the same key has already been added. Key: a` inside the usual `There is an error in XML document` wrapper. Whether the frozen type is worth it at all is a separate decision: it costs more to build and pays back on reads, as the numbers in [Dictionary vs FrozenDictionary](/2024/04/net-8-performance-dictionary-vs-frozendictionary/) show. A settings object that is loaded once and read constantly is the case it was designed for.

## Keeping an empty element out of the file

The `[XmlArray("Foo")]` surrogate writes `<Foo />` for an empty set. If you would rather omit it, add a `ShouldSerialize` method. Note that it takes the *surrogate's* name, not the real property's:

```csharp
// .NET 11, C# 14
public bool ShouldSerializeFooXml() => Foo.Count > 0;
```

Combine this carefully with a non-empty default. An omitted element is read back as "keep the default", so a user who deliberately cleared the set gets the default entries back on the next load.

Also, do not depend on item order. A `FrozenSet<T>` makes no ordering promise, so if the file goes into source control or gets diffed, write `[.. Foo.Order()]` in the getter.

## Alternatives that did not remove the surrogate

**A proxy type with implicit conversions.** `[XmlElement(Type = typeof(Proxy))]` plus implicit operators is a known trick for types like `Color`. It does not help here: with conversions defined in both directions between my proxy and `FrozenSet<int>`, the constructor still threw the same "default accessor" error.

**A wrapper that implements `IXmlSerializable`.** This works, and the XML stays exactly as it was. The cost is a hand-written `ReadXml` that must handle empty elements and consume its own end tag, and your property type becomes the wrapper instead of `FrozenSet<int>`. It only makes sense if dozens of properties would share it.

**Backing the frozen set with a real `HashSet<T>`.** A get-only `HashSet<int>` surrogate that returns one stable instance deserializes correctly, with the frozen set built lazily from it. But you keep both collections in memory, and the first read of the frozen set must not happen before loading finishes. The array version has neither problem.

## How this was tested

The collection matrix was run as `net10.0` on runtime 10.0.10 and as `net11.0` on runtime 11.0.0 (SDK 11.0.100), on macOS arm64, using the default reflection-emit serializer with no pre-generated assembly. After removing assembly version numbers from the exception text, the two outputs differed only in the runtime version line. The flat list and attribute examples were checked on .NET 10.0.10 (SDK 10.0.302). Native AOT and .NET Framework were not tested.

## Related

- [Fix: XmlSerializer silently skips a get-only property](/2026/12/fix-xmlserializer-skips-a-get-only-property-in-dotnet/)
- [Why XmlWriter changes \n to \r\n in C#](/2026/12/why-xmlwriter-changes-n-to-r-n-in-csharp/)
- [Dictionary vs FrozenDictionary performance](/2024/04/net-8-performance-dictionary-vs-frozendictionary/)
- [Fix: IConfiguration.Bind does not populate an array or list property](/2026/09/fix-iconfiguration-bind-does-not-populate-an-array-or-list-property/)
- [Fix: CS9035 required member must be set in the object initializer](/2026/07/fix-cs9035-required-member-must-be-set-in-the-object-initializer/)

## Sources

- [XmlSerializer class (Microsoft Learn)](https://learn.microsoft.com/en-us/dotnet/api/system.xml.serialization.xmlserializer)
- [XmlArrayAttribute class (Microsoft Learn)](https://learn.microsoft.com/en-us/dotnet/api/system.xml.serialization.xmlarrayattribute)
- [FrozenSet&lt;T&gt; class (Microsoft Learn)](https://learn.microsoft.com/en-us/dotnet/api/system.collections.frozen.frozenset-1)
- [Types.cs at dotnet/runtime v11.0.0](https://github.com/dotnet/runtime/blob/v11.0.0/src/libraries/System.Private.Xml/src/System/Xml/Serialization/Types.cs)
- [Stack Overflow: Deserialize XML List into FrozenSet](https://stackoverflow.com/questions/79848772), whose accepted answer also recommends the array surrogate
