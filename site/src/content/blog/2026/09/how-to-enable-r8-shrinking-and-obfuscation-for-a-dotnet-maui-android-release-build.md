---
title: "How to enable R8 shrinking and obfuscation for a .NET MAUI Android release build"
description: "Enable R8 for Android Release builds in .NET MAUI. Compare AndroidR8ObfuscationMode on .NET 10 and 11 and verify the rules and metadata in your build."
pubDate: 2026-09-13
template: how-to
tags:
  - "dotnet-maui"
  - "android"
  - "r8"
  - "dotnet-11"
  - "dotnet-10"
  - "google-play"
---

**For Android Release builds**, set `AndroidLinkTool` to `r8` in your MAUI app’s `.csproj`. On .NET 10 with Android pack [36.1.118](https://github.com/dotnet/android/releases/tag/36.1.118), also set `AndroidR8ObfuscationMode` to `private-members` for optimization and selective obfuscation. On .NET 11 with [37.2.31](https://github.com/dotnet/android/releases/tag/37.2.31), that mode is already the default. Keep managed trimming enabled on both packs.

The mode alone doesn’t switch on R8. A project can report `private-members` and still use D8. Check both properties for the Android target, then check the output of the same build.

## What R8 touches in a MAUI app, and what it does not

A MAUI Android package carries two kinds of code, and they are shrunk by different tools:

- **Managed code** (your C#, MAUI, the BCL) is trimmed by ILLink when `PublishTrimmed` is `true`. R8 never sees it. Obfuscating C# is a separate problem that R8 cannot solve.
- **Java and Kotlin bytecode** from libraries and generated Java wrappers goes into `classes*.dex`. In a standard MAUI build D8 produces DEX without shrinking. R8 can remove unused code, optimize it and rename eligible members.

## The minimal project change

**.NET 10** with .NET for Android 36.1.118 defaults to `disabled`. Add this group inside the existing `Project` element. If you already set `AndroidLinkTool` to `r8` here, add just the mode.

```xml
<PropertyGroup Condition="'$(Configuration)' == 'Release' And
    $([MSBuild]::GetTargetPlatformIdentifier('$(TargetFramework)')) == 'android'">
  <AndroidLinkTool>r8</AndroidLinkTool>
  <AndroidR8ObfuscationMode>private-members</AndroidR8ObfuscationMode>
</PropertyGroup>
```

**.NET 11** with .NET for Android 37.2.31 needs only the following group. Remove any `disabled` override in the project or build pipeline if you want the default `private-members`.

```xml
<PropertyGroup Condition="'$(Configuration)' == 'Release' And
    $([MSBuild]::GetTargetPlatformIdentifier('$(TargetFramework)')) == 'android'">
  <AndroidLinkTool>r8</AndroidLinkTool>
</PropertyGroup>
```

## What the SDK does when you set AndroidLinkTool

In both packs, `Xamarin.Android.Common.targets` sets `AndroidEnableProguard` when you select R8. Leave `EnableProguard` unset. `Xamarin.Android.D8.targets` can also invoke R8 for multidex alone, so check the task’s `EnableShrinking` value. Even with R8 selected, `AndroidDexTool` can read `d8`.

With R8, `AndroidCreateProguardMappingFile` defaults to `True`. The build writes `mapping.txt` under `$(OutputPath)`. Keep the matching file to retrace Java crashes. The file alone doesn’t prove that R8 renamed anything.

## How managed trimming protects Java bindings

The usual Android Release defaults are `PublishTrimmed=true` and `TrimMode=partial`. In 36.1.118 an ILLink step generates `proguard_project_references.cfg`. In 37.2.31 the CoreCLR build derives these rules from linked assemblies. They protect Java code reached from managed bindings.

With `PublishTrimmed=false` on these packs, R8 can still run with missing rules. If XA4304 names the references file, restore trimming. Missing rules can lead to `ClassNotFoundException` at runtime. [Microsoft’s MAUI guidance](https://learn.microsoft.com/en-us/dotnet/maui/android/deployment/google-play-requirements?view=net-maui-10.0) recommends current servicing updates. [36.1.135](https://github.com/dotnet/android/releases/tag/36.1.135) fixes preservation of bound Java fields on .NET 10. On .NET 11, use [37.2.65](https://github.com/dotnet/android/releases/tag/37.2.65) or later if you need to generate these rules without trimming.

## Which configuration files R8 actually receives

Leave `$(ProguardConfigFiles)` empty. Setting it **replaces** the default list in `_CalculateProguardConfigurationFiles`. To add rules, use `@(ProguardConfiguration)`.

- The pack selects the baseline in the table below. `proguard_xamarin.cfg` adds runtime and naming rules, `proguard_project_references.cfg` covers bindings and `proguard_project_primary.cfg` protects Java wrappers.
- Check the actual `--pg-conf` inputs for app rules and consumer rules from libraries. In the merged configuration, `-dontobfuscate` disables renaming globally and `-dontoptimize` disables optimization.

## Why older packs kept Java names

On September 13, 2026, the packs covered here were 36.1.69 (.NET 10) and 37.0.0-rc.1.2257 (.NET 11 RC 1). Both injected `-dontobfuscate` into `proguard_xamarin.cfg` and lacked the mode switch. Use a supported pack. Editing the installed SDK or dropping generated keep rules risks breaking JNI lookups.

## How AndroidR8ObfuscationMode affects R8

Both modes still shrink unused Java code. `disabled` turns off obfuscation and uses a baseline with `-dontoptimize`. `private-members` enables optimization. With `AndroidLinkTool=r8`, an unsupported mode triggers XA1050.

| Mode | Obfuscation | Optimization baseline | Default |
|---|---|---|---|
| `disabled` | none, all Java names preserved | `proguard-android.txt` | .NET 10 (36.1.118) |
| `private-members` | private and package-private members can be renamed | `proguard-android-optimize.txt` | .NET 11 (37.2.31) |

In `private-members` mode, the R8 task writes these rules in place of `-dontobfuscate`:

```proguard
-keep,allowshrinking,allowoptimization class **
-keepclassmembers,allowshrinking,allowoptimization class ** {
   public protected *;
}
-keep,allowoptimization interface ** {
   public protected *;
}
-keep,allowshrinking class * implements **
```

The rules preserve class and interface names and the names of public and protected members for JNI. Other keep rules can further restrict renaming. Leave these generated rules in place.

## Writing keep rules that actually matter

With default Android items enabled, both packs already include `proguard.cfg`. For an [additional keep rule](https://developer.android.com/topic/performance/app-optimization/keep-rules-best-practices), check the library’s consumer rules first. To use a separate file only in Android Release builds, create `Platforms/Android/r8-custom.cfg` and add this item.

```xml
<ItemGroup Condition="'$(Configuration)' == 'Release' And
    $([MSBuild]::GetTargetPlatformIdentifier('$(TargetFramework)')) == 'android'">
  <ProguardConfiguration Include="Platforms/Android/r8-custom.cfg" />
</ItemGroup>
```

For example, if reflection loads `com.example.Probe` and calls its public no-argument constructor, keep that class and constructor instead of the entire package.

```proguard
-keep class com.example.Probe {
    public <init>();
}
```

Two diagnostic rules are worth adding temporarily while you tune this, because your own `ProguardConfiguration` file is treated as application config and may use global options:

```proguard
-printusage r8-usage.txt
-printconfiguration r8-merged.txt
```

Check `r8-merged.txt` for broad keep rules and global switches, and `r8-usage.txt` for removed code. Remove the diagnostic lines after troubleshooting.

## Gotchas that bite in practice

- `AndroidR8IgnoreWarnings` defaults to `True`. Check detailed output for missing classes and resolve missing dependencies before considering a narrowly scoped warning suppression.
- Neither `EnableR8` nor `AndroidLinkMode=r8` selects R8. `AndroidLinkMode` controls managed linking. For XA4304, also check the spelling and case of your `ProguardConfiguration` path.
- On .NET 11, [XA4322](https://learn.microsoft.com/en-us/dotnet/android/messages/xa4322) means a library’s `proguard.txt` was skipped because of a global option. Update the library or supply the required keep rules in your app without the global option.
- **R8 costs build time.** Expect Release builds to take noticeably longer, since R8 does whole-program analysis over all the AndroidX and Play services bytecode. Keep it in Release only.

## Checking that R8 really ran

Query the app project with its actual target framework (use `net10.0-android` for .NET 10). `NETCoreSdkVersion` identifies the .NET SDK, while `AndroidNETSdkVersion` identifies the Android pack.

```bash
dotnet msbuild MyApp.csproj -p:TargetFramework=net11.0-android -p:Configuration=Release \
  -getProperty:NETCoreSdkVersion,AndroidNETSdkVersion,PublishTrimmed,TrimMode \
  -getProperty:AndroidLinkTool,AndroidR8ObfuscationMode
```

1. Expect `true`, `partial`, `r8` and `private-members` for the last four properties with the examples above. If you see `disabled`, check project imports and command-line overrides.
2. In a fresh Release build’s binary log (`-bl`), find the `R8` task under `_CompileToDalvik`. Check `EnableShrinking=True`, `ObfuscationMode=private-members` and `proguard-android-optimize.txt`. If only `D8` ran, check the condition and target framework.
3. Under `obj/Release` for the same framework and runtime, compare `proguard/proguard_xamarin.cfg` with the block above and check for the generated references file. Also check the merged rules for global overrides. With `disabled`, look for `-dontobfuscate` instead.
4. Open the AAB as a ZIP. In `BUNDLE-METADATA/com.android.tools/r8.json`, look under `options` for `isShrinkingEnabled`, `isOptimizationsEnabled` and `isObfuscationEnabled`. All three should be `true` here. These flags cannot measure coverage. The default mapping is under `BUNDLE-METADATA/com.android.tools.build.obfuscation/proguard.map`.

[Google Play’s preview](https://support.google.com/googleplay/android-developer/answer/18852573) specifies February 15, 2027 and at least 25% for each available metric (optimization, shrinking and obfuscation) above 10 MB of DEX for apps or 50 MB for games. [Android vitals](https://developer.android.com/google/play/vitals/code-optimization) describes those uncompressed DEX floors as inclusive. At the boundary, check Play Console for the exact bundle.

Play can use valid `r8.json` statistics. Without them, it can estimate obfuscation from the mapping or DEX. Use `android analyze MyApp.aab` locally if available. A smaller AAB or a local score cannot guarantee acceptance. Test startup, bindings and reflection in Release and review the bundle’s scores and notices in App bundle explorer.

## Related reading

- If Play also rejected your bundle for native library alignment, the fix is covered in [Google Play rejecting a MAUI app for 16 KB page size](/2026/08/fix-google-play-rejects-flutter-or-maui-app-for-16-kb-page-size/).
- Switching the runtime changes the APK contents R8 works around, see [migrating a MAUI Android app from Mono to CoreCLR in .NET 11](/2026/09/migrate-a-dotnet-maui-android-app-from-mono-to-coreclr-in-dotnet-11/).
- The other Play requirement due this cycle is handled in [targeting Android API level 36 from .NET MAUI](/2026/09/migrate-a-dotnet-maui-android-app-to-target-android-api-level-36/).
- When a Release build fails inside the Java toolchain rather than silently, start with [Gradle build failed to produce an .apk file in MAUI Android](/2026/05/fix-gradle-build-failed-to-produce-an-apk-file-in-maui-android/).
- The `-printusage` technique above is the same one used to rule R8 out in [Firebase Auth sign-in not persisting in a Flutter Android release build](/2026/08/fix-firebase-auth-sign-in-does-not-persist-in-a-flutter-android-release-build/).

## Sources

- [.NET for Android build properties](https://learn.microsoft.com/en-us/dotnet/android/building-apps/build-properties) (`AndroidLinkTool`, `AndroidR8ObfuscationMode`, `AndroidCreateProguardMappingFile`, `AndroidProguardMappingFile`, `AndroidR8IgnoreWarnings`)
- [.NET for Android build items](https://learn.microsoft.com/en-us/dotnet/android/building-apps/build-items) (`ProguardConfiguration`, `AndroidAppBundleMetaDataFile`)
- [dotnet/android #6612: R8 without the .NET linker](https://github.com/dotnet/android/issues/6612) and [#12535: unconditional -dontobfuscate vs the Play requirement](https://github.com/dotnet/android/issues/12535)
- [dotnet/android #12668: configurable private-member obfuscation and optimization](https://github.com/dotnet/android/pull/12668) and the [.NET 10 backport #12752](https://github.com/dotnet/android/pull/12752)
