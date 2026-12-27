---
title: "Building a UiPath Activity Package for Modern Studio with ViewModels"
description: "A modern UiPath custom activity needs more than a CodeActivity: a DesignPropertiesViewModel, an embedded metadata file for the toolbox, private host-supplied references, and the right System.Activities assembly version. Here's the whole recipe."
pubDate: 2026-05-24
tags:
  - "uipath"
  - "rpa"
  - "dotnet"
  - "csharp"
  - "nuget"
---
If you last wrote a UiPath custom activity a few years ago, the muscle memory is now wrong. The classic WPF `ActivityDesigner` with its property grid is **no longer rendered** by modern Studio. You can ship an activity whose code is perfect and watch it show up in the toolbox with an empty card — no properties, nothing to bind. The fix isn't in your activity at all; it's in a separate **ViewModel** class plus an embedded **metadata file**, and a couple of `.csproj` decisions that aren't obvious until you've lost an afternoon to them.

The worked example is `WriteMessage` from [M.Super.Activities 1.0.1](https://www.nuget.org/packages/M.Super.Activities/1.0.1). The project later [moved this activity into its test fixtures](https://github.com/marius-bughiu/super-activities/commit/721df95968e05fbe3a726c54f71812de342d1f54). Use the matching release tag to follow the code, ViewModel and toolbox metadata together.

## Build the example

With Git and the .NET SDK installed, start in a directory that doesn't already contain a `super-activities` checkout.

```bash
git clone --branch M.Super.Activities-v1.0.1 --depth 1 --single-branch https://github.com/marius-bughiu/super-activities.git
cd super-activities
dotnet build src/Super.Activities/Super.Activities.csproj
```

Git checks out the tag in detached HEAD mode. The expected output is `src/Super.Activities/bin/Debug/net6.0/Super.Activities.dll`. The build was checked on macOS arm64 with SDK 11.0.100 and cached packages. The assembly contains both types and the embedded toolbox metadata. Rendering the card still needs a separate check in Studio.

## The activity is the easy part

The activity itself is ordinary CoreWF. A `CodeActivity` with an `InArgument<string>`:

```cs
using System;
using System.Activities;

namespace Super.Activities;

public sealed class WriteMessage : CodeActivity
{
    public InArgument<string> Message { get; set; } = new();

    protected override void Execute(CodeActivityContext context)
    {
        Console.WriteLine(context.GetValue(Message));
    }
}
```

*Source: [`src/Super.Activities/WriteMessage.cs`](https://github.com/marius-bughiu/super-activities/blob/9346d2f33270eb8c6e1572be9fe3a09b7ad7bdd4/src/Super.Activities/WriteMessage.cs)*

Drop this into a package as-is and Studio will load it — but the design-time card is blank, because nothing tells Studio *how* to render `Message`.

## The property card comes from a ViewModel

Modern Studio renders an activity's properties from a `DesignPropertiesViewModel` (in `System.Activities.ViewModels`), not from reflection over your activity and not from a WPF designer. You write a parallel class whose properties **mirror** the activity's, wrapped in `DesignInArgument<T>` / `DesignProperty<T>`, and configure them in `InitializeModel`:

```cs
using System.Activities.DesignViewModels;

namespace Super.Activities.ViewModels;

public class WriteMessageViewModel : DesignPropertiesViewModel
{
    public WriteMessageViewModel(IDesignServices services) : base(services) { }

    // Matches WriteMessage.Message (an InArgument, so DesignInArgument).
    public DesignInArgument<string> Message { get; set; } = new DesignInArgument<string>();

    protected override void InitializeModel()
    {
        base.InitializeModel();

        Message.DisplayName = "Message";
        Message.Tooltip = "The text to write.";
        Message.IsRequired = true;
        Message.IsPrincipal = true;   // shown in the compact card, not just the panel
        Message.OrderIndex = 0;
    }
}
```

*Source: [`src/Super.Activities/ViewModels/WriteMessageViewModel.cs`](https://github.com/marius-bughiu/super-activities/blob/9346d2f33270eb8c6e1572be9fe3a09b7ad7bdd4/src/Super.Activities/ViewModels/WriteMessageViewModel.cs)*

Two things matter here. The property **name and type must match** the activity (`Message` ↔ `InArgument<string>` ↔ `DesignInArgument<string>`), and `IsPrincipal = true` is what promotes a field to the always-visible part of the activity card. For a display-only banner (a note, a warning) there's `DesignProperty<string>` with a `TextBlockWidget` instead of an argument — useful for activities that have no inputs but want to say something.

## The toolbox needs a metadata file

A ViewModel still won't make the activity *appear*. Modern Studio discovers a package's activities from an embedded JSON resource named `ActivitiesMetadata.json`. This is the bit no compiler error will ever remind you about:

```json
{
  "AssemblyRelativePath": "Super.Activities.dll",
  "Activities": [
    {
      "FullName": "Super.Activities.WriteMessage",
      "ShortName": "WriteMessage",
      "DisplayNameKey": "Write Message",
      "DescriptionKey": "Writes a message to the console.",
      "CategoryKey": "Super",
      "IconKey": "super-activities.png",
      "ViewModelType": "Super.Activities.ViewModels.WriteMessageViewModel"
    }
  ]
}
```

*Source: [`src/Super.Activities/Resources/ActivitiesMetadata.json`](https://github.com/marius-bughiu/super-activities/blob/9346d2f33270eb8c6e1572be9fe3a09b7ad7bdd4/src/Super.Activities/Resources/ActivitiesMetadata.json)*

`ViewModelType` is the link between the activity and the ViewModel above — get that string wrong and the activity loads with a blank card again. `CategoryKey` is the toolbox group, and `IconKey` names an embedded image. You wire both the metadata and the icon as embedded resources in the `.csproj`:

```xml
<ItemGroup>
  <!-- Tells the modern UiPath Studio Activities panel which activities this package contributes. -->
  <None Remove="Resources\ActivitiesMetadata.json" />
  <EmbeddedResource Include="Resources\ActivitiesMetadata.json" />
  <!-- Shared brand icon used as the toolbox activity icon (referenced by IconKey). -->
  <EmbeddedResource Include="$(RepoAssetsDir)super-activities.png" Link="Resources\Icons\super-activities.png" />
</ItemGroup>
```

*Source: [`src/Super.Activities/Super.Activities.csproj`](https://github.com/marius-bughiu/super-activities/blob/9346d2f33270eb8c6e1572be9fe3a09b7ad7bdd4/src/Super.Activities/Super.Activities.csproj)*

## References the host supplies — keep them private

The sample uses `UiPath.Workflow.Runtime` when building the activity. Studio and the Robot supply the runtime when they host it. Setting `PrivateAssets="All"` on that reference keeps the package out of the generated NuGet dependency list. Check the dependencies supplied by your target host before applying this to other references.

```xml
<ItemGroup>
  <!-- Private: the host (Studio/Robot) supplies the workflow runtime, so it is not a package dependency. -->
  <PackageReference Include="UiPath.Workflow.Runtime" Version="$(UiPathWorkflowVersion)" PrivateAssets="All" />
  <!-- Modern Studio renders activity properties from a DesignPropertiesViewModel. -->
  <PackageReference Include="System.Activities.ViewModels" Version="$(SystemActivitiesViewModelsVersion)" />
</ItemGroup>
```

`System.Activities.ViewModels` appears in the published 1.0.1 package's dependencies. Its types are used by the ViewModel above.

## The pitfall that eats an afternoon: the assembly version

Check the assembly version the host can supply before replacing a UiPath dependency. For example, an activity requesting `System.Activities` 6.0.3.0 cannot use version 6.0.0.0 already loaded in the [same load context](https://learn.microsoft.com/en-us/dotnet/core/dependency-loading/understanding-assemblyloadcontext).

The published 1.0.1 activity references `System.Activities` 6.0.0.0. The sample gets that assembly from the following `UiPath.Workflow.Runtime` package version.

```xml
<PropertyGroup>
  <UiPathWorkflowVersion>6.0.0-20240401-07</UiPathWorkflowVersion>
  <UiPathActivitiesApiVersion>24.10.1</UiPathActivitiesApiVersion>
  <SystemActivitiesViewModelsVersion>1.0.0-20250625.2</SystemActivitiesViewModelsVersion>
</PropertyGroup>
```

*Source: [`Directory.Build.props`](https://github.com/marius-bughiu/super-activities/blob/9346d2f33270eb8c6e1572be9fe3a09b7ad7bdd4/Directory.Build.props)*

The tagged project targets `net6.0` and uses the `System.Xaml` assembly supplied by the workflow package. The repository's [nuget.config](https://github.com/marius-bughiu/super-activities/blob/9346d2f33270eb8c6e1572be9fe3a09b7ad7bdd4/nuget.config) includes the UiPath-Official feed. If you move the sample into a different repository, check that its NuGet sources include that feed and that its target framework matches your Studio and Robot versions.

## Package it like an activity package

Finally, the NuGet metadata. Two things make Studio (and the Marketplace) recognize the package as an activity pack: the `UiPathActivities` tag, and a raster icon (PNG — SVG icons aren't supported as `PackageIcon`). A README rounds out the listing:

```xml
<PropertyGroup>
  <PackageId>M.Super.Activities</PackageId>
  <Description>Essential building-block activities for UiPath...</Description>
  <PackageTags>UiPathActivities UiPath RPA automation workflow activities</PackageTags>
</PropertyGroup>
```

That's the whole recipe: a `CodeActivity`, a `DesignPropertiesViewModel`, an embedded `ActivitiesMetadata.json` + icon, host-supplied references kept private, and the *right* `System.Activities` version. Miss any one and the symptom is the same maddening blank card — so when that happens, walk this list top to bottom.

---

*Part of a series on building UiPath activity packages, drawn from [super-activities](https://github.com/marius-bughiu/super-activities) ([M.Super.Activities](https://www.nuget.org/packages/M.Super.Activities) on NuGet):*

- *[Add Project Settings to a UiPath Package: Design-Time and Runtime](/2026/05/add-project-settings-to-a-uipath-package-design-time-and-runtime/)*
- *[Writing a UiPath Workflow Analyzer Rule with Entry-Point Detection](/2026/05/write-a-uipath-workflow-analyzer-rule-with-entry-point-detection/)*
- *[Run Code Before & After Every UiPath Activity](/2026/05/run-code-before-and-after-every-uipath-activity-with-a-tracking-participant/)*
- *[Independently Releasing Multiple NuGet Packages with MinVer + Trusted Publishing](/2026/05/independently-release-multiple-nuget-packages-with-minver-and-trusted-publishing/)*
