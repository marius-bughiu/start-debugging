---
title: "How to make Json.NET PopulateObject fill an existing custom collection instead of replacing it"
description: "JsonConvert.PopulateObject swaps out a custom collection such as ObservableHashSet<T> because Json.NET only reuses existing instances that implement ICollection<T> (or IList). Tested on .NET 11 with Newtonsoft.Json 13.0.4: why the instance gets replaced, the one-interface fix, why it appends instead of replacing items, and a converter that refills the set in place."
pubDate: 2026-12-15
template: how-to
tags:
  - "csharp"
  - "dotnet"
  - "dotnet-11"
  - "json"
  - "newtonsoft-json"
---

**Short answer:** Json.NET (Newtonsoft.Json 13.0.4) reuses an existing collection during `JsonConvert.PopulateObject` only when the collection's runtime type implements `ICollection<T>` or the non-generic `IList`. A type that only implements `IReadOnlyCollection<T>`, `IReadOnlySet<T>` or `IEnumerable<T>` is treated as read-only, so Json.NET builds a brand-new instance through its `IEnumerable<T>` constructor and assigns it to your field, which silently drops every event handler you attached. Implement `ICollection<T>` on the type (a five-line subclass is enough), and remember that reuse means *append*: Json.NET never calls `Clear()`, so clear the set yourself in an `[OnDeserializing]` callback or use a small `JsonConverter` that refills `existingValue`.

Everything below was run on .NET 11 (SDK 11.0.100, runtime 11.0.0) on macOS arm64 with Newtonsoft.Json 13.0.4 and Cysharp's [ObservableCollections](https://github.com/Cysharp/ObservableCollections) 3.3.4, which is where the `ObservableHashSet<T>` in the original [Stack Overflow question](https://stackoverflow.com/questions/79897176) comes from. The accepted answer there names the right interface; this post shows exactly where Json.NET makes the decision, what happens to the items, and the two variants that behave differently (get-only properties and calling `PopulateObject` on the collection itself).

## The repro: the set gets swapped and the events go quiet

The scenario is a snapshot-and-restore: serialize an object, keep mutating it, then call `PopulateObject` with the old JSON to roll it back. The collection has a `CollectionChanged` subscriber that must keep working afterwards.

```csharp
// .NET 11 (SDK 11.0.100), C# 15, Newtonsoft.Json 13.0.4, ObservableCollections 3.3.4
using Newtonsoft.Json;
using ObservableCollections;

var lib = new Library();
var original = lib.People;
int events = 0;
lib.People.CollectionChanged += (in NotifyCollectionChangedEventArgs<Person> e) => events++;

lib.People.Add(new Person("Charlie"));
string json = JsonConvert.SerializeObject(lib);   // {"People":[{"Name":"Charlie"}]}
lib.People.Add(new Person("Emma"));

events = 0;
JsonConvert.PopulateObject(json, lib);            // "undo" Emma
Console.WriteLine($"same instance: {ReferenceEquals(original, lib.People)}, events during populate: {events}");
Console.WriteLine($"items: {string.Join(", ", lib.People.Select(p => p.Name))}");

lib.People.Add(new Person("Emily"));
Console.WriteLine($"events after adding Emily: {events}");

public class Person(string name)
{
    public string Name { get; } = name;
}

public class Library
{
    [JsonProperty] public ObservableHashSet<Person> People = new();
}
```

Output:

```text
same instance: False, events during populate: 0
items: Charlie
events after adding Emily: 0
```

The content looks right (only Charlie), which is why this bug survives code review. But `lib.People` is now a different object. Nothing fired while populating, and adding Emily afterwards raises nothing either, because the handler is still attached to the old set that nobody references any more. In a UI, the view bound to the old instance stops updating.

## Where Json.NET decides to replace the collection

Two pieces of Json.NET source make the call.

First, when `PopulateObject` reaches a property whose JSON value is an array or object, `JsonSerializerInternalReader.CalculatePropertyDetails` reads the current value and asks for the contract of its *runtime* type:

```csharp
// Newtonsoft.Json 13.0.4, JsonSerializerInternalReader.CalculatePropertyDetails (abridged)
if (objectCreationHandling != ObjectCreationHandling.Replace
    && (tokenType == JsonToken.StartArray || tokenType == JsonToken.StartObject || propertyConverter != null)
    && property.Readable)
{
    currentValue = property.ValueProvider.GetValue(target);
    if (currentValue != null)
    {
        propertyContract = GetContract(currentValue.GetType());
        useExistingValue = !propertyContract.IsReadOnlyOrFixedSize
                           && !propertyContract.UnderlyingType.IsValueType();
    }
}
```

So the existing instance is reused only if the contract says it is not read-only or fixed-size. That flag is set in the `JsonArrayContract` constructor, which walks the type's interfaces in a fixed order:

1. Arrays: read-only/fixed-size.
2. Anything assignable to non-generic `IList`: reusable (unless it derives from `ReadOnlyCollection<T>`).
3. Anything implementing `ICollection<T>`: reusable, wrapped in an internal `CollectionWrapper<T>` that calls `ICollection<T>.Add`.
4. Anything implementing `IReadOnlyCollection<T>`: read-only/fixed-size; deserializable only if a constructor takes `IEnumerable<T>`.
5. Anything implementing `IEnumerable<T>`: same as 4.
6. Bare `IEnumerable`: cannot be deserialized at all.

Cysharp's `ObservableHashSet<T>` is declared as `IReadOnlySet<T>, IReadOnlyCollection<T>, IObservableCollection<T>`. It has a public `Add`, `Remove` and `Clear`, but no `ICollection<T>`, so it lands in branch 4. Json.NET then reads the JSON array into a temporary `List<T>` and calls `new ObservableHashSet<Person>(IEnumerable<Person>)` with it, and because the field is writable, it assigns the new set over the old one.

You can see the flags directly. `IsReadOnlyOrFixedSize` and `ShouldCreateWrapper` are internal, so this snippet reads them by reflection, for diagnosis only:

```csharp
// .NET 11, Newtonsoft.Json 13.0.4 -- diagnostic only, reads internal members
using System.Reflection;
using Newtonsoft.Json.Serialization;

var resolver = new DefaultContractResolver();
var flags = BindingFlags.Instance | BindingFlags.NonPublic;
foreach (var t in new[] { typeof(ObservableHashSet<Person>), typeof(PopulatableHashSet<Person>),
                          typeof(HashSet<Person>), typeof(ObservableList<Person>) })
{
    var c = (JsonArrayContract)resolver.ResolveContract(t);
    var ro = typeof(JsonContract).GetField("IsReadOnlyOrFixedSize", flags)!.GetValue(c);
    var wrap = typeof(JsonArrayContract).GetProperty("ShouldCreateWrapper", flags)!.GetValue(c);
    Console.WriteLine($"{t.Name,-24} IsReadOnlyOrFixedSize={ro} ShouldCreateWrapper={wrap}");
}
```

```text
ObservableHashSet`1      IsReadOnlyOrFixedSize=True ShouldCreateWrapper=False
PopulatableHashSet`1     IsReadOnlyOrFixedSize=False ShouldCreateWrapper=True
HashSet`1                IsReadOnlyOrFixedSize=False ShouldCreateWrapper=True
ObservableList`1         IsReadOnlyOrFixedSize=False ShouldCreateWrapper=True
```

`ObservableList<T>` from the same library already implements `IList<T>`, which is why lists from that package populate in place and only the hash set surprises people.

## Fix 1: add `ICollection<T>` with a thin subclass

If you can change the type you store (you usually can, even when you cannot change the library), derive from it and add the missing interface. Most `ICollection<T>` members already exist as public members on the base class (`Count`, `IsReadOnly`, `Clear`, `Contains`, `Remove`), so C# maps them implicitly. Only two need writing: `Add` returns `bool` on the base and must return `void` for the interface, and `CopyTo` does not exist.

```csharp
// .NET 11, C# 15, ObservableCollections 3.3.4
public class PopulatableHashSet<T> : ObservableHashSet<T>, ICollection<T>
    where T : notnull
{
    public PopulatableHashSet() { }
    public PopulatableHashSet(IEnumerable<T> collection) : base(collection) { }

    void ICollection<T>.Add(T item) => Add(item);

    public void CopyTo(T[] array, int arrayIndex)
    {
        foreach (var item in this) array[arrayIndex++] = item;
    }
}

public class Library2
{
    [JsonProperty] public PopulatableHashSet<Person> People = new();
}
```

Running the same snapshot-and-restore against `Library2`, with the handler logging each `Action`:

```text
same instance: True, events during populate: [Add]
items: Charlie, Emma, Charlie
```

The instance survives and the handler fires. But the set now holds three people, which is the other half of this problem.

## Reuse means append: Json.NET never clears the collection

When Json.NET populates an existing collection it only calls `Add` for each element of the JSON array. It does not call `Clear()` first. That is deliberate (it lets a constructor seed default items), and it is the same append-not-replace behaviour that trips people up in [`IConfiguration.Bind` with list properties](/2026/09/fix-iconfiguration-bind-does-not-populate-an-array-or-list-property/).

For a "restore from snapshot" this is wrong in two ways. Emma, who should have been rolled back, is still there. And Charlie appears twice, because `Person` has reference equality, so the deserialized Charlie is a different object from the one already in the set and `HashSet<T>` happily keeps both. A `record Person` would deduplicate Charlie, but it still would not remove Emma.

The cleanest place to clear is a serialization callback on the *owner*. Json.NET invokes `[OnDeserializing]` on the target object at the start of `PopulateObject`, before any property is read:

```csharp
// .NET 11, Newtonsoft.Json 13.0.4
using System.Runtime.Serialization;

public class Library3
{
    [JsonProperty] public PopulatableHashSet<Person> People = new();

    [OnDeserializing]
    internal void OnDeserializing(StreamingContext _) => People.Clear();
}
```

```text
same instance: True, events during populate: [Reset, Add]
items: Charlie
```

Now the set is the same instance, it contains exactly the snapshot, and subscribers see a `Reset` followed by one `Add` per restored item, which is what an observable collection consumer expects after a bulk reload.

One subtlety: the callback clears unconditionally. If the JSON omits `People` entirely, the set ends up empty rather than untouched. For a full-state snapshot that is correct; for a partial patch document it is not, and Fix 2 is the better fit.

## Fix 2: a converter that refills `existingValue`, no subclass

If you cannot change the declared type (say the property type is fixed by a public API), give the property a `JsonConverter`. Json.NET passes the current value as `existingValue` when `ObjectCreationHandling` is not `Replace`. Because `ObservableHashSet<T>` still looks read-only to Json.NET, the property setter is called with whatever the converter returns, so return that same reference and the assignment changes nothing.

```csharp
// .NET 11, Newtonsoft.Json 13.0.4, ObservableCollections 3.3.4
public class RefillObservableHashSetConverter<T> : JsonConverter<ObservableHashSet<T>>
    where T : notnull
{
    public override ObservableHashSet<T>? ReadJson(JsonReader reader, Type objectType,
        ObservableHashSet<T>? existingValue, bool hasExistingValue, JsonSerializer serializer)
    {
        if (reader.TokenType == JsonToken.Null) return null;
        var items = serializer.Deserialize<List<T>>(reader) ?? [];
        var target = existingValue ?? new ObservableHashSet<T>();
        target.Clear();
        target.AddRange(items);
        return target;
    }

    public override void WriteJson(JsonWriter writer, ObservableHashSet<T>? value, JsonSerializer serializer)
        => serializer.Serialize(writer, value?.ToArray());
}

public class Library5
{
    [JsonConverter(typeof(RefillObservableHashSetConverter<Person>))]
    public ObservableHashSet<Person> People { get; set; } = new();
}
```

```text
same instance: True, events during populate: [Reset, Add]
items: Charlie
DeserializeObject items: Charlie
```

Same result as Fix 1 plus the callback, and the clearing is scoped: it only happens when `People` is actually present in the JSON. `AddRange` on `ObservableHashSet<T>` raises a single `Add` event carrying all items rather than one per item, which is gentler on UI bindings: populating two people logs `[Reset(single), Add(2)]`. The last line shows the converter also works for a plain `JsonConvert.DeserializeObject<Library5>`, where `existingValue` is the freshly constructed default set.

If you choose this route, keep the `JsonSerializer` you were given and do not create a new one inside `ReadJson`, otherwise settings such as contract resolvers and reference handling are lost for the element type.

## Two variants that fail in different ways

**Get-only property with the original type: data silently dropped.** Change the field to `public ObservableHashSet<Person> People { get; } = new();` and run the same `PopulateObject`. Json.NET cannot reuse the read-only-looking set and cannot assign a new one, so it skips the property:

```text
json: {"People":[{"Name":"Charlie"}]}
items after populate: []
```

No exception. The only trace is an `Info`-level message ("Unable to deserialize value to non-writable property") that you see only with a `TraceWriter` configured. If a restored collection comes back empty, this is the first thing to check. Fix 1 makes the get-only property work, because reusing an `ICollection<T>` needs no setter: a get-only `PopulatableHashSet<Person>` restores Charlie as expected. Fix 2 does not: Json.NET checks writability before it ever calls the converter, so a get-only property with `RefillObservableHashSetConverter` is skipped the same way and keeps its old contents.

**`PopulateObject` on the collection itself: exception.** Calling `JsonConvert.PopulateObject("[...]", set)` with the set as the root target takes a different path, which casts the target to `IList` unless the contract wants a wrapper:

```text
InvalidCastException: Unable to cast object of type 'ObservableCollections.ObservableHashSet`1[Person]' to type 'System.Collections.IList'.
```

With `PopulatableHashSet<T>` as the root, the same call succeeds and adds the item. Again, no `Clear()`: call it yourself before populating if the JSON is the whole new state.

**`ObjectCreationHandling.Replace` undoes the fix.** If your serializer settings (or a `[JsonProperty(ObjectCreationHandling = ...)]`) use `Replace`, Json.NET skips the reuse check entirely. With `PopulatableHashSet<T>` and `Replace`, the repro prints `same instance: False` again. Only `Replace` bypasses the check; the default, `Auto`, and `Reuse` both reuse.

## System.Text.Json does not help here, yet

If you are considering a [move from Newtonsoft.Json to System.Text.Json](/2026/05/migrate-from-newtonsoft-json-to-system-text-json-in-a-large-codebase/) to get `JsonObjectCreationHandling.Populate`, know that it hits a wall with this exact type. System.Text.Json picks its collection converter in `IEnumerableConverterFactory` by checking interfaces in order (`IList<T>`, then `ISet<T>`, then `IReadOnlySet<T>`, then `ICollection<T>`), and on .NET 11 both `ObservableHashSet<T>` and the `PopulatableHashSet<T>` subclass resolve to the internal `IReadOnlySetOfTConverter`:

```text
ObservableHashSet`1      IReadOnlySetOfTConverter`2
PopulatableHashSet`1     IReadOnlySetOfTConverter`2
HashSet`1                ISetOfTConverter`2
ObservableList`1         IListOfTConverter`2
```

That converter can only build a `HashSet<T>`, so it cannot populate an existing instance, and marking either property with `[JsonObjectCreationHandling(JsonObjectCreationHandling.Populate)]` fails when the type metadata is built:

```text
InvalidOperationException: Property 'People' on type 'StjLibrary2' is marked with JsonObjectCreationHandling.Populate but it doesn't support populating. This can be either because the property type is immutable or it could use a custom converter.
```

In other words, the `ICollection<T>` subclass that fixes Json.NET is not enough for System.Text.Json, because `IReadOnlySet<T>` wins the lookup first. Custom converters cannot populate either, so the practical System.Text.Json route is to deserialize into a DTO with a `List<T>` and refill the live set yourself (`Clear()` plus `AddRange`). The [System.Text.Json vs Newtonsoft.Json comparison](/2026/05/system-text-json-vs-newtonsoft-json-in-2026/) covers the wider set of populate and converter differences, and [writing a custom JsonConverter in System.Text.Json](/2026/04/how-to-write-a-custom-jsonconverter-in-system-text-json/) shows the converter shape if you only need a fresh set on deserialize.

## Which fix to pick

- You own the field type or can change it to a subclass: use **Fix 1** (`ICollection<T>`), plus `[OnDeserializing]` `Clear()` if the JSON always holds the full state.
- The declared type is fixed, or the JSON may omit the collection: use **Fix 2**, the converter that refills `existingValue`.
- The property is get-only: only Fix 1 works; the converter and doing nothing both skip the property silently.
- You are on System.Text.Json: neither Json.NET fix transfers; refill from a DTO.

The rule underneath all of it is short: Json.NET reuses only what it can `Add` to through `ICollection<T>` or `IList`, and reusing never means clearing.

## Sources

- [JSON Deserialization of Custom HashSet](https://stackoverflow.com/questions/79897176) (Stack Overflow)
- [`JsonArrayContract.cs`](https://github.com/JamesNK/Newtonsoft.Json/blob/master/Src/Newtonsoft.Json/Serialization/JsonArrayContract.cs) and [`JsonSerializerInternalReader.cs`](https://github.com/JamesNK/Newtonsoft.Json/blob/master/Src/Newtonsoft.Json/Serialization/JsonSerializerInternalReader.cs) in JamesNK/Newtonsoft.Json
- [`JsonConvert.PopulateObject`](https://www.newtonsoft.com/json/help/html/M_Newtonsoft_Json_JsonConvert_PopulateObject.htm) and [`ObjectCreationHandling`](https://www.newtonsoft.com/json/help/html/T_Newtonsoft_Json_ObjectCreationHandling.htm) (Json.NET documentation)
- [Serialization callbacks](https://www.newtonsoft.com/json/help/html/SerializationCallbacks.htm) (Json.NET documentation)
- [`ObservableHashSet.cs`](https://github.com/Cysharp/ObservableCollections/blob/master/src/ObservableCollections/ObservableHashSet.cs) in Cysharp/ObservableCollections
- [`IEnumerableConverterFactory.cs`](https://github.com/dotnet/runtime/blob/main/src/libraries/System.Text.Json/src/System/Text/Json/Serialization/Converters/Collection/IEnumerableConverterFactory.cs) in dotnet/runtime
- [Populate initialized properties](https://learn.microsoft.com/en-us/dotnet/standard/serialization/system-text-json/populate-properties) (Microsoft Learn)
