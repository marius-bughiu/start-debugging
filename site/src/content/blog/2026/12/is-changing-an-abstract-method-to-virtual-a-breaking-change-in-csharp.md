---
title: "Is Changing an Abstract Method to Virtual a Breaking Change in C#?"
description: "Turning an abstract member into a virtual one with a default body is safe for existing consumers: old binaries run unchanged and old source still compiles. It breaks only the downgrade direction, where code built against the new version runs on the old one. Measured on .NET 11 with a DLL swap, plus what package validation reports in default and strict mode."
pubDate: 2026-12-15
tags:
  - "dotnet"
  - "dotnet-11"
  - "csharp"
  - "nuget"
  - "library-design"
---

**Short answer:** no, not for anyone already using your library. Changing `public abstract double Area();` to `public virtual double Area() => 0;` keeps every existing derived class and caller working: binaries compiled against the old version run against the new DLL without a rebuild, and their source compiles unchanged. The .NET runtime's own compatibility rules list "Changing a member from `abstract` to `virtual`" as allowed, and package validation in its default mode reports nothing. What it does break is the **reverse** direction: a type compiled against the new version that relies on the default body throws `TypeLoadException` if the old DLL is loaded instead, and a `base.Area()` call throws `BadImageFormatException`. That only matters if your consumers can end up with an older copy of your assembly at run time.

Everything below was run on .NET SDK 11.0.100 with the 11.0.0 runtime and C# 14 on macOS 27 (arm64). Only .NET 11 was tested. The metadata and type-loader behavior involved is long-standing, so the same results are expected on .NET 8 to 10, but those versions were not run for this post.

## Why the change is safe for existing consumers

In IL, an `abstract` method is a `virtual` method that has the `abstract` flag and no body. Reflection shows this directly: `MethodInfo.IsVirtual` is `true` for an abstract method. Changing it to `virtual` with a body removes one flag and adds an implementation, and nothing else about the member changes. The name, signature, `newslot` vtable slot, and visibility are all identical.

Now think about what compiled consumer code can contain:

- **Callers** emit `callvirt Shape::Area()`. That call dispatches through the vtable, finds the same slot, and lands on whatever override the object has. Nothing changes.
- **Derived classes** emit an `override` that fills the slot. Overriding a virtual method looks exactly like overriding an abstract one in metadata, so the runtime accepts it.
- **Abstract intermediate classes** that never implemented `Area()` just inherit the slot. With v2 they inherit a body instead of a hole, which is strictly more permissive.

The things that could break, a non-virtual `base.Area()` call or a concrete class that does not override `Area()`, cannot exist in code compiled against the abstract version, because the compiler refuses to produce them. That asymmetry is the whole story, and it is also why the downgrade direction fails.

## The repro: two versions of one class

Version 1 of the library declares the member as abstract:

```csharp
// Shapes 1.0.0, .NET 11, C# 14
namespace Shapes;

public abstract class Shape
{
    public abstract double Area();
    public string Describe() => $"{GetType().Name}: area {Area():0.00}";
}
```

Version 2 gives it a default body:

```csharp
// Shapes 2.0.0, .NET 11, C# 14: Area() is now virtual with a default body
namespace Shapes;

public abstract class Shape
{
    public virtual double Area() => 0;
    public string Describe() => $"{GetType().Name}: area {Area():0.00}";
}
```

Both projects set `<AssemblyVersion>1.0.0.0</AssemblyVersion>` and differ only in the package `<Version>`. Keeping the assembly version constant isolates the member change from assembly binding, which is a separate topic covered in the [could not load file or assembly guide](/2026/05/fix-could-not-load-file-or-assembly-in-published-app/).

A plugin assembly compiled against v1 covers the three shapes a real consumer is likely to have: a direct override, an abstract intermediate class that skips the member, and an intermediate that re-abstracts it with `abstract override`:

```csharp
// Plugin, compiled against Shapes 1.0.0 (.NET 11, C# 14)
using Shapes;
namespace Plugin;

public sealed class Circle(double r) : Shape
{
    public override double Area() => Math.PI * r * r;
}

// Abstract intermediate that never implemented Area()
public abstract class Polygon : Shape { }
public sealed class Square(double s) : Polygon
{
    public override double Area() => s * s;
}

// Re-abstracts the member so its own subclasses must implement it
public abstract class StrictShape : Shape
{
    public abstract override double Area();
}
public sealed class Tri(double b, double h) : StrictShape
{
    public override double Area() => b * h / 2;
}
```

The console app calls each shape through the base class and prints what reflection sees:

```csharp
// App, .NET 11, C# 14. Compiled against Shapes 1.0.0.
using System.Globalization;
using System.Reflection;
using Plugin;
using Shapes;

CultureInfo.CurrentCulture = CultureInfo.InvariantCulture;

Shape[] shapes = [new Circle(1), new Square(2), new Tri(3, 4)];
foreach (var s in shapes) Console.WriteLine(s.Describe());

var area = typeof(Shape).GetMethod(nameof(Shape.Area))!;
var asm = typeof(Shape).Assembly;
var pkg = asm.GetCustomAttribute<AssemblyInformationalVersionAttribute>()!
    .InformationalVersion.Split('+')[0];
Console.WriteLine($"Shapes assembly {asm.GetName().Version}, package {pkg}");
Console.WriteLine($"Shape.Area IsAbstract={area.IsAbstract} IsVirtual={area.IsVirtual}");
```

## Old binaries against the new DLL

First the baseline: App and Plugin compiled against v1, running with v1.

```text
Circle: area 3.14
Square: area 4.00
Tri: area 6.00
Shapes assembly 1.0.0.0, package 1.0.0
Shape.Area IsAbstract=True IsVirtual=True
```

Then `Shapes.dll` from v2 is copied over the v1 file in `App/bin/Release/net11.0/` and the same `App.dll` runs again, with no rebuild of App or Plugin:

```text
Circle: area 3.14
Square: area 4.00
Tri: area 6.00
Shapes assembly 1.0.0.0, package 2.0.0
Shape.Area IsAbstract=False IsVirtual=True
```

Every override still wins, including `Tri`, whose parent re-abstracts the member that is now concrete in the grandparent. The only observable difference is reflection: `IsAbstract` flipped from `True` to `False`.

## Old source against the new version

Rebuilding App and Plugin against v2 (`dotnet build App -c Release -p:ShapesDir=ShapesV2`) produced 0 warnings and 0 errors, and the output was identical to the run above. `override` on a virtual member is legal in exactly the places `override` on an abstract member was, and `abstract override` on a virtual member is legal too. Source compatibility holds.

## The direction that does break: new code on the old DLL

Now write code that only v2 allows: a class that does not override `Area()` at all, and one that calls the new base body.

```csharp
// NewPlugin, compiled against Shapes 2.0.0 (.NET 11, C# 14)
using Shapes;
namespace NewPlugin;

// Relies on the v2 default: no override at all
public sealed class Dot : Shape { }

// Calls the v2 base implementation
public sealed class Padded(double a) : Shape
{
    public override double Area() => base.Area() + a;
}
```

Against v2 this prints `Dot: 0` and `Padded: 1.5`. Copy the **v1** `Shapes.dll` next to the compiled app and run it again:

```text
Dot: TypeLoadException: Method 'Area' in type 'NewPlugin.Dot' from assembly 'NewPlugin, Version=1.0.0.0, Culture=neutral, PublicKeyToken=null' does not have an implementation.
Padded: BadImageFormatException: Bad IL format.
```

The two failures have different causes. `Dot` is a concrete type with an abstract slot that nobody filled, so the type loader rejects it the first time it is used. `Padded` compiles `base.Area()` to a non-virtual `call` instruction, because `base.` calls must not dispatch back to the override. A non-virtual call to a method with no body is invalid IL, so the JIT refuses to compile `Padded.Area()`. Note that both exceptions are thrown lazily, when the type or method is first touched, not at startup.

Rebuilding `NewPlugin` against v1 gives the compile-time versions of the same two problems, one at a time:

```text
error CS0534: 'Dot' does not implement inherited abstract member 'Shape.Area()'
error CS0205: Cannot call an abstract base member: 'Shape.Area()'
```

When can the downgrade actually happen? Mostly in plugin hosts, where the host ships its own copy of the shared contract assembly and loads plugins that were compiled against a newer one, and in apps that pin an older version of a package that a dependency was built against. In a normal NuGet graph, restore picks a version at least as high as every dependency asked for, and pinning a lower direct reference raises the NU1605 downgrade warning, so a consumer compiled against v2 rarely ends up running on v1. A comparable real-world case is the [OpenAI 2.14 `TypeLoadException`](/2026/09/microsoft-extensions-ai-10-10-1-fixes-openai-2-14-typeloadexception/), where a library compiled against one version of a dependency loaded a different one.

## What package validation reports

The SDK has [package validation](https://learn.microsoft.com/en-us/dotnet/fundamentals/apicompat/package-validation/overview) built in, so this can be checked without extra packages. v1 is packed to a `.nupkg`, then v2 is packed with v1 as the baseline:

```bash
# .NET SDK 11.0.100
dotnet pack ShapesV1/Shapes.csproj -c Release -o feed

dotnet pack ShapesV2/Shapes.csproj -c Release -o feed \
  -p:EnablePackageValidation=true \
  -p:PackageValidationBaselinePath=$PWD/feed/Demo.Shapes.1.0.0.nupkg
```

In default mode, the pack succeeds with no diagnostics and exit code 0. Default baseline validation asks one question: will code compiled against the baseline keep working with the new package? As shown above, it will.

Strict mode also compares in the other direction:

```bash
dotnet pack ShapesV2/Shapes.csproj -c Release -o feed \
  -p:EnablePackageValidation=true \
  -p:PackageValidationBaselinePath=$PWD/feed/Demo.Shapes.1.0.0.nupkg \
  -p:EnableStrictModeForBaselineValidation=true
```

```text
error CP0013: Cannot add virtual keyword to member 'Shapes.Shape.Area()'.
```

The pack exits with code 1. [CP0013](https://learn.microsoft.com/en-us/dotnet/fundamentals/apicompat/diagnostic-ids) normally means "virtual was added to a non-virtual member". Here it is the strict check flagging that the member went from abstract to non-abstract, which is exactly the downgrade hazard from the previous section. Strict mode also enforces an identical assembly version (CP0003), which is why both versions here keep `AssemblyVersion` at `1.0.0.0`.

For comparison, the reverse edit (virtual back to abstract) fails even in default mode:

```text
error CP0012: Cannot remove 'virtual' keyword from member 'Shapes.Shape.Area()'.
```

That is the genuinely breaking direction: every existing concrete subclass that did not override the member would fail with `TypeLoadException`.

One trap when you rerun these checks: validation is incremental. During testing, a second strict-mode `dotnet pack` with unchanged inputs skipped the comparison and printed nothing, which looked like a pass. Delete `obj/` and `bin/`, or change an input, before trusting a clean result.

If you have strict mode on and the change is intentional, accept it with a suppression file (`dotnet pack -p:ApiCompatGenerateSuppressionFile=true`) and commit `CompatibilitySuppressions.xml`. The [source vs binary breaking change guide](/2026/10/what-is-the-difference-between-a-source-breaking-and-a-binary-breaking-change-in-a-dotnet-library/) walks through that workflow.

## The two rules that seem to contradict each other

The dotnet/runtime [breaking change rules](https://github.com/dotnet/runtime/blob/main/docs/coding-guidelines/breaking-change-rules.md) list "Changing a member from `abstract` to `virtual`" under allowed changes. The same Members section also lists "Adding or removing `abstract` from a member" under disallowed changes. Taken literally they conflict, since going from abstract to virtual removes `abstract`.

The experiments above suggest the intended reading. Removing `abstract` **and keeping the member virtual** (giving it a body) is the allowed case, which old binaries tolerate. Adding `abstract`, or removing `abstract` in a way that leaves the member non-virtual, breaks existing overrides, and ApiCompat reports it as CP0012. Under that reading, the allowed bullet is the specific exception to the general disallowed one.

## Gotchas that are not about compatibility

Compatibility is not the same as safety. A few things change for real even though nothing fails to load:

- **New subclasses lose the compiler's reminder.** With `abstract`, forgetting to implement `Area()` is error CS0534. With `virtual`, a new subclass silently inherits `return 0`. Choose a default that is correct, or throw `NotSupportedException` if no sensible default exists. If one branch of your hierarchy still needs to force implementations, re-abstract it there with `public abstract override double Area();`, as `StrictShape` does above. That works in both versions.
- **Reflection-based code sees a different member.** Anything that checks `MethodInfo.IsAbstract` (convention scanners, code generators, test helpers that list members a type must implement) changes behavior, as the `IsAbstract=False` line shows. Proxy and mocking libraries also make their own choices about whether to call a base body. Check them if your tests mock this type.
- **Template methods can change meaning.** If other members of the base class call `Area()`, they now run the default body for subclasses that do not override it. The runtime rules separately list "Removing a call to a `virtual`/`abstract` member" as disallowed, so don't rework `Describe()` in the same release.
- **Interfaces follow the same pattern with a runtime floor.** Giving an existing interface member a body (`double Area() => 0;`) passed package validation in both default and strict mode on `net11.0`. Targeting `netstandard2.0`, the same code fails with `CS8701: Target runtime doesn't support default interface implementation`, so the interface version of this change is only available on runtimes that support default interface methods. If implementers need to call that default body, see [how to call a default interface member from the implementing class](/2026/11/how-to-call-a-default-interface-property-from-the-implementing-class-in-csharp/).
- **Events are a special case of virtual.** If the member is an event rather than a method, the analysis changes entirely. See [why CA1070 warns against virtual event fields](/2026/08/fix-ca1070-do-not-declare-event-fields-as-virtual/).

## How to ship it

Treat abstract-to-virtual as a minor-version change in SemVer terms: it adds capability and breaks no existing consumer. Turn on `EnablePackageValidation` with a baseline so the reverse edit (virtual back to abstract) is caught as CP0012. If you publish contract assemblies that a plugin host provides at run time, enable strict mode too, document that plugins built against the new version need a host that ships it, and review the CP0013 suppression rather than generating it blindly.

### Read next

- [Source-breaking vs binary-breaking changes in a .NET library](/2026/10/what-is-the-difference-between-a-source-breaking-and-a-binary-breaking-change-in-a-dotnet-library/)
- [Fix "Could not load file or assembly" in a published app](/2026/05/fix-could-not-load-file-or-assembly-in-published-app/)
- [Calling a default interface member from the implementing class](/2026/11/how-to-call-a-default-interface-property-from-the-implementing-class-in-csharp/)
- [Fix CA1070: do not declare event fields as virtual](/2026/08/fix-ca1070-do-not-declare-event-fields-as-virtual/)

## Sources

- [dotnet/runtime breaking change rules](https://github.com/dotnet/runtime/blob/main/docs/coding-guidelines/breaking-change-rules.md)
- [Package validation overview](https://learn.microsoft.com/en-us/dotnet/fundamentals/apicompat/package-validation/overview)
- [API compatibility diagnostic IDs (CP0003, CP0012, CP0013)](https://learn.microsoft.com/en-us/dotnet/fundamentals/apicompat/diagnostic-ids)
- [abstract (C# reference)](https://learn.microsoft.com/en-us/dotnet/csharp/language-reference/keywords/abstract)
- [virtual (C# reference)](https://learn.microsoft.com/en-us/dotnet/csharp/language-reference/keywords/virtual)
- Demand: [Is changing an abstract method to virtual a breaking change?](https://stackoverflow.com/questions/79843801) on Stack Overflow
