---
title: "What are the BuildHost-net472 and BuildHost-netcore folders in my .NET build output, and can I delete them?"
description: "They are Roslyn's out-of-process MSBuild host, copied in by EF Core Design 10.0.0 and 10.0.1. Upgrade to 10.0.2 or later and they leave your project and publish output. Your app never needs them at runtime unless it uses MSBuildWorkspace itself."
pubDate: 2026-12-21
tags:
  - "dotnet"
  - "dotnet-10"
  - "ef-core"
  - "nuget"
  - "msbuild"
  - "roslyn"
---

`BuildHost-net472` and `BuildHost-netcore` hold a small helper process that Roslyn's `MSBuildWorkspace` starts to load `.csproj` files. If they appeared in Solution Explorer and in your publish folder after moving to .NET 10, they almost certainly came from **`Microsoft.EntityFrameworkCore.Design` 10.0.0 or 10.0.1**. Upgrade that package to **10.0.2 or later** and they are no longer part of your project or your publish output. Your application does not use them at runtime, so deleting them from a deployed app is safe. The one exception is an app or tool that calls `MSBuildWorkspace` itself: that needs `BuildHost-netcore`.

If you upgraded and the folders are still in `bin`, that is either a leftover or `dotnet ef` copying them there on purpose. Both cases are covered below.

Everything here was run on macOS 27 arm64 with .NET SDK 10.0.302 and, for the EF Core 11 row, SDK 11.0.100. The `dotnet ef` tool was 10.0.11.

## Which package brings the folders in

The question comes from [a Stack Overflow post](https://stackoverflow.com/questions/79843062) by someone who upgraded from .NET 8 to .NET 10. Neither the SDK nor the target framework is the cause. Ask NuGet who pulls in the package that owns the folders:

```bash
dotnet nuget why app.csproj Microsoft.CodeAnalysis.Workspaces.MSBuild
```

```text
Project 'app' has the following dependency graph(s) for
'Microsoft.CodeAnalysis.Workspaces.MSBuild':

  [net10.0]
  └── Microsoft.EntityFrameworkCore.Design (v10.0.1)
      └── Microsoft.CodeAnalysis.Workspaces.MSBuild (v4.14.0)
```

To see whether a package is adding the files to your project as items, ask MSBuild directly:

```bash
dotnet build -getItem:Content | grep BuildHost
```

Each hit is a `Content` item whose path points into `~/.nuget/packages/microsoft.codeanalysis.workspaces.msbuild/`. That is why Solution Explorer draws the folders with shortcut arrows: they are links to files in the NuGet cache, not files in your repository.

## EF Core Design versions compared

I built and published the same minimal web app with only the Design package version changing. The package reference used the default metadata that `dotnet add package` writes (`PrivateAssets` set to `all`, `IncludeAssets` including `contentfiles`):

| EF Core Design | Workspaces.MSBuild | Folders in publish | Published files | Publish size |
| --- | --- | --- | --- | --- |
| 9.0.11 | 4.8.0 | no | 7 | 172 KB |
| 10.0.0 | 4.14.0 | **yes** | 53 | 4,384 KB |
| 10.0.1 | 4.14.0 | **yes** | 53 | 4,384 KB |
| 10.0.2 | 5.0.0 | no | 7 | 172 KB |
| 10.0.16 | 5.0.0 | no | 7 | 172 KB |
| 11.0.1 (`net11.0`) | 5.9.0 | no | 7 | 120 KB |

So the affected versions add 46 files and about 4.2 MB. Building the 10.0.1 project with SDK 11.0.100 gave the same 53 files, which confirms that the package version matters and the SDK version does not.

## Why 10.0.0 and 10.0.1 leaked them

`Microsoft.CodeAnalysis.Workspaces.MSBuild` ships the build host as NuGet `contentFiles`, marked to be copied to the output:

```xml
<!-- microsoft.codeanalysis.workspaces.msbuild.nuspec, 4.14.0 -->
<files include="any/any/BuildHost-netcore/Microsoft.CodeAnalysis.Workspaces.MSBuild.BuildHost.dll"
       buildAction="Content" copyToOutput="true" />
```

Whether those files reach you depends on how the package in the middle declares its dependency. The two EF Core nuspecs differ in exactly that spot:

```xml
<!-- Microsoft.EntityFrameworkCore.Design 10.0.1 -->
<dependency id="Microsoft.CodeAnalysis.Workspaces.MSBuild" version="4.14.0"
            include="Runtime,Compile,Native,ContentFiles,BuildTransitive" />

<!-- Microsoft.EntityFrameworkCore.Design 10.0.2 -->
<dependency id="Microsoft.CodeAnalysis.Workspaces.MSBuild" version="5.0.0"
            exclude="Build,Analyzers" />
```

The first line explicitly lets `ContentFiles` through. The second does not, and content files do not flow through a transitive dependency by default. The Roslyn package still ships the folders in 5.0.0 and in 5.13.0; it is EF Core that stopped forwarding them.

It was deliberate at first. EF Core uses `MSBuildWorkspace` to precompile queries, and [Roslyn could not find its build host](https://github.com/dotnet/roslyn/issues/80127) when the package was consumed transitively. Forwarding the content files solved that, with the side effect reported in [dotnet/efcore#36970](https://github.com/dotnet/efcore/issues/36970). [Pull request #37114](https://github.com/dotnet/efcore/pull/37114) replaced it: from 10.0.2 the EF tooling copies the build host itself.

## The fix: upgrade, then clear the leftovers

1. Move the Design package, and the rest of your EF Core packages with it, to 10.0.2 or later. Use the newest 10.0.x patch rather than stopping at 10.0.2.

   ```xml
   <!-- .NET 10, EF Core 10.0.16 -->
   <PackageReference Include="Microsoft.EntityFrameworkCore.Design" Version="10.0.16">
     <PrivateAssets>all</PrivateAssets>
     <IncludeAssets>runtime; build; native; contentfiles; analyzers; buildtransitive</IncludeAssets>
   </PackageReference>
   ```

2. Delete the old copies from `bin` and from any publish folder you reuse. When I changed a project from 10.0.1 to 10.0.2 and published again into the same directory, all 46 old files were still in both places. Neither build nor publish removes them for you.

3. Publish to an empty directory and check that the folders are gone.

The second step explains reports that the fix or the workaround "did not work" for publish. Check a clean folder before you conclude that.

## If you are pinned to 10.0.0 or 10.0.1

Drop `contentfiles` from the reference:

```xml
<!-- .NET 10, EF Core 10.0.1 workaround -->
<PackageReference Include="Microsoft.EntityFrameworkCore.Design" Version="10.0.1">
  <PrivateAssets>all</PrivateAssets>
  <IncludeAssets>runtime; build; native; analyzers; buildtransitive</IncludeAssets>
</PackageReference>
```

`PrivateAssets="all" ExcludeAssets="contentFiles"` does the same job in one line. Both variants gave me the clean 7-file publish.

Two popular alternatives do less than they appear to:

- **Setting `<Visible>false</Visible>` on the `Content` items** only hides the folders in the IDE. My publish output still had both folders and all 53 files.
- **Relying on `PrivateAssets="all"`** does not contain them. With the 10.0.1 reference in a class library and a web project referencing that library, the web project's publish output got both folders too. `PrivateAssets` stops the package reference from flowing, but content marked for copying still follows the project reference. That is why the folders can show up in more than one project's output. Fix the reference in the library that declares it.

## Why the folders come back after dotnet ef

With Design 10.0.16, a fresh `dotnet build` produced no build host folders. Running `dotnet ef migrations add Init` then created both under `bin/Debug/net10.0/`. That is the replacement mechanism from #37114: before running a command, `dotnet ef` copies the build host from the NuGet cache into the target directory. It did so even for a plain migration, which does not precompile anything.

These copies are harmless:

- They are not project items, so they do not appear as linked content.
- They are not published. `dotnet publish` right after the migration gave a folder without them.
- `dotnet clean` leaves them behind, because the build did not create them. Delete them by hand if they bother you; the next `dotnet ef` run puts them back.

The copy also happened with Design 10.0.1 and `contentfiles` removed, because the tool does the copying. If you use that workaround together with `dotnet ef dbcontext optimize --precompile-queries`, keep the tool at a current version. In my run with tool 10.0.11 that combination generated its interceptors normally.

### A folder literally named bin\Debug on macOS or Linux

If you see a directory whose name contains a backslash, such as `bin\Debug`, with `BuildHost-net472` inside it, you have an older `dotnet ef`. The copy step in 10.0.2 and 10.0.3 used the Windows-style output path without normalizing it. EF Core's maintainers [said the fix would ship in 10.0.4](https://github.com/dotnet/efcore/issues/37680), and the 10.0.4 source does normalize the separators. With 10.0.11 on macOS I did not get the stray directory. Update the tool and delete the folder:

```bash
dotnet tool update --global dotnet-ef
```

A `bin/` rule in `.gitignore` does not match that name, so check that nobody committed it.

## When you do need them: MSBuildWorkspace

If your own project references `Microsoft.CodeAnalysis.Workspaces.MSBuild` directly, for a code generator, an analyzer runner, or a documentation tool, the folders are expected in every version, including 5.13.0. Since Roslyn moved project loading [out of process](https://github.com/dotnet/roslyn/pull/70469), `MSBuildWorkspace` starts one of these hosts and talks to it. `BuildHost-netcore` runs on modern .NET, and `BuildHost-net472` runs on .NET Framework for projects that need Visual Studio's MSBuild.

I tested what each folder is worth with a console app that opens an SDK-style `net10.0` project:

```csharp
// .NET 10, Microsoft.CodeAnalysis.Workspaces.MSBuild 5.13.0
using Microsoft.CodeAnalysis.MSBuild;

using var workspace = MSBuildWorkspace.Create();
var project = await workspace.OpenProjectAsync(args[0]);
Console.WriteLine($"{project.Name}: {project.Documents.Count()} documents, " +
                  $"{project.MetadataReferences.Count} references");
```

| State of the output folder | Result (same for 4.14.0, 5.0.0, 5.13.0) |
| --- | --- |
| Both folders present | `target: 3 documents, 167 references` |
| `BuildHost-net472` removed | `target: 3 documents, 167 references` |
| Both removed | `System.Exception: The build host could not be found at '.../BuildHost-netcore/Microsoft.CodeAnalysis.Workspaces.MSBuild.BuildHost.dll'` |

So a tool that only runs on Linux or macOS and only opens SDK-style projects can leave `BuildHost-net472` out of its publish output. I have not tested this on Windows, where legacy .NET Framework projects can need the net472 host, so keep both folders there.

```xml
<!-- Publish BuildHost-netcore only -->
<ItemGroup>
  <Content Update="@(Content)">
    <CopyToPublishDirectory Condition="$([System.String]::new('%(Link)').StartsWith('BuildHost-net472'))">Never</CopyToPublishDirectory>
  </Content>
</ItemGroup>
```

With 5.13.0 this removed about 1.6 MB, kept the 256 KB `BuildHost-netcore` folder, and the published tool still opened the project. Put the item group in the project file itself; the `Content` items come from a generated NuGet props file that is imported before it.

## Is your Design reference set up properly?

While checking this I published 10.0.1 with a bare `<PackageReference>` that had no `PrivateAssets` or `IncludeAssets`. That output had 151 files and 38 MB, because Roslyn and the rest of the design-time stack were published as well. Upgrading does not cure that: the same bare reference on 10.0.2 still published 94 files and 30 MB, only without the build host folders. If your publish folder contains `Microsoft.CodeAnalysis.dll`, look at that metadata first. It saves far more than removing the `BuildHost` folders.

## Related

- [What `dotnet build` and `dotnet publish` each produce](/2026/07/what-is-the-difference-between-dotnet-build-and-dotnet-publish/)
- [Fixing NU1903 on Microsoft.Build.Tasks.Core with EF Core migrations](/2026/11/fix-nu1903-microsoft-build-tasks-core-17-14-8-breaks-dotnet-ef-migrations/)
- [When PublishAot and EFOptimizeContext exhaust memory during a build](/2026/09/fix-publishaot-and-efoptimizecontext-exhaust-memory-during-an-ef-core-build/)
- [Publishing a .NET app as a container image with PublishContainer](/2026/07/how-to-publish-a-dotnet-11-app-as-a-container-image-with-publishcontainer/)

## Sources

- [Stack Overflow: .NET 10 update generates BuildHost-net472 and BuildHost-netcore](https://stackoverflow.com/questions/79843062)
- [dotnet/efcore#36970: Design 10 RC2 adds BuildHost publish output](https://github.com/dotnet/efcore/issues/36970)
- [dotnet/efcore#37114: Copy BuildHost instead of using contentFiles](https://github.com/dotnet/efcore/pull/37114)
- [dotnet/efcore#37680: bin\Debug directory with a literal backslash](https://github.com/dotnet/efcore/issues/37680)
- [dotnet/roslyn#80127: The build host could not be found](https://github.com/dotnet/roslyn/issues/80127)
- [dotnet/roslyn#70469: Switch MSBuildWorkspace to running builds out of proc](https://github.com/dotnet/roslyn/pull/70469)
- [NuGet: controlling dependency assets](https://learn.microsoft.com/nuget/consume-packages/package-references-in-project-files#controlling-dependency-assets)
