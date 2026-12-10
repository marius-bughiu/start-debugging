---
title: "Fix: RZ10012 \"Found markup element with unexpected name\" for a derived Blazor component after upgrading to the .NET 11 SDK"
description: "SDK 11.0.100 misses Blazor components that @inherits a base component with Razor markup inside an @code member. Add a partial class naming the base type, or build that markup with RenderTreeBuilder, until the 11.0.2xx fix."
pubDate: 2026-12-10
template: error-page
tags:
  - "errors"
  - "blazor"
  - "aspnetcore"
  - "dotnet-11"
  - "razor"
---

If a Blazor project that built cleanly on the .NET 10 SDK starts reporting `RZ10012: Found markup element with unexpected name` for components that obviously exist, and adding `@using` changes nothing, look at the base class of each missing component. On SDK 11.0.100, a component that `@inherits` a base `.razor` component is invisible to the Razor compiler when the base has Razor markup inside a C# member of its `@code` block (for example `RenderFragment X => @<span>...</span>;`). The quickest fix is a one-line partial class next to the base component that restates its base type: `public partial class TemplateBase : ComponentBase { }`. If the base is generic and declares `[Parameter]` properties, move those properties into that partial class too, or replace the `@<...>` markup with `RenderTreeBuilder` calls. The compiler fix ([dotnet/roslyn#86451](https://github.com/dotnet/roslyn/pull/86451)) is merged and targeted at the 11.0.2xx SDK band.

Everything below was reproduced on SDK 11.0.100 (ASP.NET Core 11.0.0, macOS 27.0.1 on an Apple M4) and compared with SDK 10.0.302 on the same machine. The bug is in the Razor source generator, not in a platform-specific component, and the original reports come from Windows with Visual Studio.

## The error in context

The build output only shows the consuming file. Nothing points at the base component, which is why this one wastes time:

```text
Components/Home.razor(3,1): warning RZ10012: Found markup element with unexpected name 'DerivedCard'. If this is intended to be a component, add a @using directive for its namespace.
    1 Warning(s)
Build succeeded.
```

It is a warning, so a plain project still builds. The generated code for `Home` calls `__builder.OpenElement(0, "DerivedCard")` rather than `__builder.OpenComponent<DerivedCard>(0)`, so instead of the component, the page gets an unknown `<DerivedCard>` HTML element with no content. When the derived component takes a lambda or bound parameter, the warning turns into a hard error, because the compiler now treats the attribute value as an HTML attribute:

```text
Components/DerivedCard.razor(1,1): warning RZ10012: Found markup element with unexpected name 'GenDerived'. If this is intended to be a component, add a @using directive for its namespace.
Components/DerivedCard.razor(1,34): error CS1660: Cannot convert lambda expression to type 'bool' because it is not a delegate type
Build FAILED.
```

The [Stack Overflow report](https://stackoverflow.com/questions/80020814) shows the `@bind` flavour of the same thing: `RZ10012` followed by `RZ9991` ("attribute names could not be inferred from bind attribute"). All three are downstream of the component not being discovered.

## Why the .NET 11 Razor generator loses the base class

The .NET 11 Razor source generator splits every component into two generated files: a markup-free declaration (`Foo_razor.decl.g.cs`) that tag helper discovery reads early, and the implementation (`Foo_razor.g.cs`) that holds `BuildRenderTree`. This keeps discovery incremental, because it no longer depends on rendering code.

Not every `@code` block can be split. The source of `DefaultRazorMarkupSplitPhase` in the 11.0.100 tag lists the cases that fall back to a single document: "a markup property, an unsupported member, a preprocessor directive, or unrecoverable syntax". For those, the generator emits a bodiless "type shell" as the declaration, and the comment on that method says what the shell contains: the class name, modifiers and type parameter names, with "no base type, interfaces, members, or type-parameter constraints".

That shell is the bug. Discovery decides that a class is a component by walking its base types to `IComponent`. The shell for the fallback component says `public partial class TemplateBase` with nothing after it, so anything that inherits from `TemplateBase` also looks like a plain class. The fallback component itself is still discovered through a separate path, which is why `<TemplateBase />` keeps working while `<DerivedCard />` does not. The [Roslyn issue](https://github.com/dotnet/roslyn/issues/86444) has the same diagnosis, and the fix in [#86451](https://github.com/dotnet/roslyn/pull/86451) changes discovery to run against the full compilation whenever any component falls back.

You can see the shell yourself with `-p:EmitCompilerGeneratedFiles=true`. This is the declaration the generator produced for the base component in the repro below:

```csharp
// SDK 11.0.100: generated TemplateBase_razor.decl.g.cs (#line and #nullable pragmas trimmed)
namespace RazorRepro.Components
{
    public partial class TemplateBase
    {
    }
}
```

Remove the markup from `TemplateBase` and the same file reads `public partial class TemplateBase : global::Microsoft.AspNetCore.Components.ComponentBase`.

## Minimal repro on SDK 11.0.100

Four files in a Razor SDK project. `global.json` pins the SDK so you can flip between 11.0.100 and 10.0.x without changing anything else:

```json
// global.json, SDK 11.0.100
{ "sdk": { "version": "11.0.100", "rollForward": "disable" } }
```

```xml
<!-- RazorRepro.csproj, .NET 11 -->
<Project Sdk="Microsoft.NET.Sdk.Razor">
  <PropertyGroup>
    <TargetFramework>net11.0</TargetFramework>
    <Nullable>enable</Nullable>
    <ImplicitUsings>enable</ImplicitUsings>
  </PropertyGroup>
  <ItemGroup>
    <FrameworkReference Include="Microsoft.AspNetCore.App" />
  </ItemGroup>
</Project>
```

```razor
@* Components/TemplateBase.razor, .NET 11, SDK 11.0.100 *@
<p>@Text</p>

@code {
    [Parameter] public string Text { get; set; } = "";

    // Razor markup inside a C# member: this forces the split fallback
    protected RenderFragment Badge => @<span class="badge">@Text</span>;
}
```

```razor
@* Components/DerivedCard.razor, .NET 11, SDK 11.0.100 *@
@inherits TemplateBase

<div class="card">@Badge</div>
```

```razor
@* Components/Home.razor, .NET 11, SDK 11.0.100 *@
@page "/"

<DerivedCard Text="hello" />
```

`_Imports.razor` in the same folder has `@using Microsoft.AspNetCore.Components` and `@using Microsoft.AspNetCore.Components.Web`. All components share one namespace, so there is no missing `@using` to blame.

Here is what each combination produced, read from the build output and from the generated `Home_razor.g.cs`:

| SDK | Target | `TemplateBase` contents | Result for `<DerivedCard>` |
| --- | --- | --- | --- |
| 11.0.100 | net11.0 | markup in expression-bodied property | RZ10012, `OpenElement` |
| 11.0.100 | net11.0 | markup in field initializer | RZ10012, `OpenElement` |
| 11.0.100 | net11.0 | `#region` plus markup in a method | RZ10012, `OpenElement` |
| 11.0.100 | net11.0 | `#region`, no markup in `@code` | discovered, `OpenComponent` |
| 11.0.100 | net11.0 | markup only in a method body | discovered, `OpenComponent` |
| 11.0.100 | net10.0 | markup in expression-bodied property | RZ10012, `OpenElement` |
| 10.0.302 | net10.0 | markup in expression-bodied property | discovered, `OpenComponent` |

Two things to take from that table. Retargeting to `net10.0` does not help, because the generator ships with the SDK, not with the target framework; only the SDK version matters. And `#region` is not a trigger by itself. It only forces the fallback when the `@code` block also contains markup the splitter has to route, which explains why removing `#region` fixed it for some people and did nothing for others.

## Fixes, in order of preference

### 1. Add a partial class that restates the base type

Create a `.cs` file next to the base component, in the same namespace, and repeat the inheritance:

```csharp
// Components/TemplateBase.razor.cs, .NET 11, SDK 11.0.100
// Workaround for dotnet/roslyn#86444, remove once on SDK 11.0.2xx
using Microsoft.AspNetCore.Components;

namespace RazorRepro.Components;

public partial class TemplateBase : ComponentBase
{
}
```

If the base component itself uses `@inherits SomethingElse`, restate that type instead of `ComponentBase`. If it has `@implements`, those interfaces are lost from the shell too, so list them as well. With this file in place, the repro builds without RZ10012 and `Home` emits `OpenComponent<global::RazorRepro.Components.DerivedCard>(0)`. Discovery reads every partial declaration of the type, so the base type you write here is enough to reconnect the hierarchy.

This is the workaround the Roslyn team recommends in the issue thread. It touches one file per affected base, keeps your markup as it is, and is trivial to delete after the SDK fix.

### 2. Generic bases with parameters: move the parameters into the partial class too

Fix 1 is not enough when the base is generic and declares `[Parameter]` properties that derived components receive. The derived component is discovered again, but its inherited parameters are not, so the call site still fails, now with a different error:

```razor
@* Components/GenBase.razor, .NET 11, SDK 11.0.100 *@
@typeparam TItem

@code {
    [Parameter] public Func<TItem, string> For { get; set; } = default!;

    protected RenderFragment Cell => @<span>cell</span>;
}
```

```razor
@* Components/GenDerived.razor, .NET 11, SDK 11.0.100 *@
@typeparam TItem
@inherits GenBase<TItem>

<td>@Cell</td>
```

```razor
@* Usage, .NET 11, SDK 11.0.100 *@
<GenDerived TItem="int" For="@(x => x.ToString())" />
```

With only `public partial class GenBase<TItem> : ComponentBase { }` added, the build fails with:

```text
Components/DerivedCard.razor(1,34): error CS8917: The delegate type could not be inferred.
```

The parameters live in the fallback component's `@code` block, which discovery never sees for the derived type. Move them into the partial class and leave the markup where it is:

```csharp
// Components/GenBase.razor.cs, .NET 11, SDK 11.0.100
// Workaround for dotnet/roslyn#86444, remove once on SDK 11.0.2xx
using Microsoft.AspNetCore.Components;

namespace RazorRepro.Components;

public partial class GenBase<TItem> : ComponentBase
{
    [Parameter] public Func<TItem, string> For { get; set; } = default!;
}
```

```razor
@* Components/GenBase.razor, .NET 11, SDK 11.0.100 *@
@typeparam TItem

@code {
    protected RenderFragment Cell => @<span>cell</span>;
}
```

That builds, and the usage site compiles to `OpenComponent<GenDerived<int>>`. The same applies to `[CascadingTypeParameter]` setups, where the reported symptom is `RZ10001` instead of `CS8917`: anything a derived component needs to know about the base belongs in the `.cs` partial until the fix ships.

### 3. Build the fragment with RenderTreeBuilder instead of `@<...>` markup

If you would rather not split the component across files, take the markup out of the C# member. A `RenderFragment` is just a delegate over `RenderTreeBuilder`, so the property can build the same output by hand:

```razor
@* Components/TemplateBase.razor, .NET 11, SDK 11.0.100 *@
<p>@Text</p>

@code {
    [Parameter] public string Text { get; set; } = "";

    protected RenderFragment Badge => builder =>
    {
        builder.OpenElement(0, "span");
        builder.AddAttribute(1, "class", "badge");
        builder.AddContent(2, Text);
        builder.CloseElement();
    };
}
```

With no markup left in the `@code` members, the component splits normally, its declaration keeps the base type, and both the plain and the generic repros build. This is fine for a span or two. For a real template it is a lot of sequence numbers to maintain, so prefer fix 1 or 2 for anything bigger.

A middle ground also worked in the repro: keep the markup but put it in an ordinary method that takes `RenderTreeBuilder __builder`, and point the property at it (`protected RenderFragment Badge => RenderBadge;`). The splitter routes markup inside a method body without falling back. That stops being true if the same `@code` block also contains a `#region`, so check before relying on it.

### 4. Pin SDK 10 with global.json until the fix ships

If the project still targets `net10.0` or older, a `global.json` that selects a 10.0.x SDK removes the problem completely, because the .NET 10 generator does not do the split:

```json
// global.json, pins the .NET 10 SDK band
{ "sdk": { "version": "10.0.100", "rollForward": "latestFeature" } }
```

This is not an option for `net11.0` projects, which need the 11 SDK. One commenter on the issue also reports that Visual Studio keeps underlining the component with SDK 10 pinned, because the editor uses its own copy of the Razor compiler. The command-line build is correct; the squiggle is cosmetic.

## Make the build fail instead of shipping a dead tag

Because RZ10012 is a warning, the plain repro builds and publishes with the component compiled as a dead HTML tag. Promote it to an error so this class of problem is caught at compile time:

```xml
<!-- RazorRepro.csproj, .NET 11 -->
<PropertyGroup>
  <WarningsAsErrors>$(WarningsAsErrors);RZ10012</WarningsAsErrors>
</PropertyGroup>
```

With that line, the same repro fails with `error RZ10012: Found markup element with unexpected name 'DerivedCard'`. It is worth keeping after the fix too, since RZ10012 is never something you want to ship.

## Which SDK has the fix

The fix was merged into `dotnet/roslyn` `main` on 2026-11-16, and the Razor team said in the issue that it will ship in the 11.0.2xx SDK. SDK 11.0.101, released on 2026-12-08 with the 11.0.1 runtime, is a servicing build of the 11.0.1xx band. Its source in the `v11.0.101` tag of [dotnet/dotnet](https://github.com/dotnet/dotnet) still has the pre-fix code in `RazorSourceGenerator.cs`, so expect 11.0.101 to behave like 11.0.100. That is a source comparison, not a test: SDK 11.0.101 was not installed for this post. Run `dotnet --version` in the project folder (so `global.json` is honoured) and keep the workaround file until it reports 11.0.2xx or later.

There is no MSBuild switch to turn the split off. In the 11.0.100 source, the generator sets `EnableMarkupSplit = true` unconditionally when it configures the project engine. The workarounds above are the only levers until the SDK update.

## Lookalikes that land here

- **A genuinely missing `@using` or `@namespace`.** If the component does not inherit from another `.razor` component, or if it also fails on SDK 10, this post does not apply. The general [RZ10012 causes and fixes](/2026/05/fix-rz10012-found-markup-element-with-unexpected-name-blazor/) cover `_Imports.razor`, `@namespace` in Razor class libraries, and stale IDE caches.
- **A Razor class library that suddenly fails to build after a Visual Studio update.** The same regression, reported on [Developer Community](https://developercommunity.visualstudio.com/t/Razor-class-library-fails-to-build-after/11180609), and the PR author confirms #86451 fixes it.
- **`CS1660` "Cannot convert lambda expression to type 'bool'".** On a Blazor component tag this means the tag was compiled as HTML, so the lambda went to an HTML attribute. Look for an RZ10012 warning above it. It has nothing to do with the C# 15 [union type conversion error](/2026/11/fix-cs1660-cannot-convert-lambda-to-csharp-15-union-type/) of the same number.
- **Only the IDE shows the squiggle.** If `dotnet build` is clean, it is the editor's Razor compiler lagging behind the SDK, not your code.

## Related

- [.NET 11 is generally available: what to change in your project](/2026/11/dotnet-11-is-generally-available-what-to-change-in-your-project/) for the rest of the SDK 11 upgrade checklist.
- [TreatWarningsAsErrors without sabotaging dev builds](/2026/01/treatwarningsaserrors-without-sabotaging-dev-builds-net-10/) if you want RZ10012 to fail CI but not local inner-loop builds.
- [dotnetup installs the SDK your global.json pins](/2026/10/dotnetup-public-preview-installs-the-sdk-your-global-json-pins/) for keeping the team on the same SDK band while you wait for 11.0.2xx.
- [What is a source generator and when do I need one](/2026/06/what-is-a-source-generator-and-when-do-i-need-one/) for background on how the Razor compiler now runs inside Roslyn.

## Sources

- [dotnet/roslyn#86444: Razor component inheritance discovery breaks in .NET 11](https://github.com/dotnet/roslyn/issues/86444), including the generic-base `CS8917` variant and the partial-class workaround from the Razor team.
- [dotnet/roslyn#86451: Fix Razor component discovery when a base component falls back](https://github.com/dotnet/roslyn/pull/86451).
- [`DefaultRazorMarkupSplitPhase.cs` at the v11.0.100 tag](https://github.com/dotnet/dotnet/blob/v11.0.100/src/roslyn/src/Razor/src/Compiler/Microsoft.CodeAnalysis.Razor.Compiler/src/Language/DefaultRazorMarkupSplitPhase.cs), for the fallback rules and the type shell.
- [Stack Overflow: Blazor Server project fails to build after updating to SDK 11, RZ10012](https://stackoverflow.com/questions/80020814).
- [Razor syntax reference for ASP.NET Core: `@inherits`](https://learn.microsoft.com/aspnet/core/mvc/views/razor#inherits).
- [.NET 11 release metadata](https://builds.dotnet.microsoft.com/dotnet/release-metadata/11.0/releases.json) for the 11.0.100 and 11.0.101 SDK dates.
