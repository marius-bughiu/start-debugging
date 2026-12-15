---
title: ".NET MAUI 11.0.20 Fixes Invisible Borders From AppThemeBinding in XAML Source Gen"
description: ".NET MAUI 11.0.20 (SR2) fixes a .NET 11 regression where a Style setter using AppThemeBinding for Border.Background rendered nothing, because the default SourceGen XAML inflator never converted the theme colors to brushes. Also: Grid Auto/star measuring and Material 3 Shell colors."
pubDate: 2026-12-15
tags:
  - "maui"
  - "dotnet-11"
  - "xaml"
  - "release-notes"
---

[.NET MAUI 11.0.20](https://github.com/dotnet/maui/releases/tag/11.0.20), the second service release for .NET 11, shipped on December 7, 2026 with 250 commits. Most of them are platform polish, but one fix matters to anyone who upgraded a .NET 10 app and watched cards and panels disappear: a `Style` that set `Border.Background` through `AppThemeBinding` produced no background at all on .NET 11.

## Why the Border went blank

The report, [dotnet/maui#40201](https://github.com/dotnet/maui/issues/40201), came in on November 12 with a style that had worked unchanged on .NET 10:

```xml
<Style TargetType="Border">
    <Setter Property="Background"
            Value="{AppThemeBinding Light='#e9f9ff', Dark='#616161'}" />
    <Setter Property="StrokeThickness" Value="0" />
    <Setter Property="StrokeShape" Value="{RoundRectangle CornerRadius=20}" />
</Style>
```

On .NET 11 the `Border` rendered with no fill. With `StrokeThickness="0"` there was nothing left to see, so the whole element looked invisible.

The cause is the XAML inflator default. In .NET 11 the `Microsoft.Maui.Controls.targets` file sets `_MauiXamlInflator` to `SourceGen` when `MauiXamlInflator` is empty, so every `.xaml` file is compiled by the source generator unless you opt out. The fix, [dotnet/maui#40215](https://github.com/dotnet/maui/pull/40215), explains what the generator got wrong: when it converted the `Light`, `Dark`, and `Default` values of an `AppThemeBinding` inside a `Setter`, it inferred the target type from `Setter.Value`, which is `object`. The strings `'#e9f9ff'` and `'#616161'` were never run through the `Brush` type converter, so `Background` received a string it could not use.

The patch resolves the bindable property named by `Setter.Property` (here `Border.Background`, typed `Brush`) before converting the values. Regression tests now cover the runtime inflator, XamlC, and SourceGen paths for light/dark switching, zero and nonzero stroke thickness, and a `Default` value written in property-element syntax.

## Getting the fix, or working around it on 11.0.10

The PR merged on November 13, two days after 11.0.10, so 11.0.20 is the first release that carries it. Update the workload or bump the package:

```xml
<PackageReference Include="Microsoft.Maui.Controls" Version="11.0.20" />
```

If you cannot move yet, the targets file still honors an explicit inflator, either for the whole project or per file:

```xml
<!-- whole project: builds, but raises warning MAUI1001 (XamlC is deprecated) -->
<PropertyGroup>
  <MauiXamlInflator>XamlC</MauiXamlInflator>
</PropertyGroup>

<!-- or only the file that holds the theme styles -->
<ItemGroup>
  <MauiXaml Update="Resources\Styles\Styles.xaml" Inflator="XamlC" />
</ItemGroup>
```

Treat either one as temporary. Remove it after upgrading so the project goes back to the default SourceGen inflator.

## Two layout fixes worth knowing about

- **Grid Auto rows next to star rows** ([#39240](https://github.com/dotnet/maui/pull/39240)). A `Grid` with `RowDefinitions="*,Auto"` measured the `*` row before a deferred Auto cell that spanned a `*` column had been measured. The result was a `ListView` sized to the full height plus a button added on top, so the Grid measured 850 against an 800 constraint and the last items were cut off. Cells waiting in one direction are now measured before the remaining star sizes are resolved.
- **Material 3 Shell colors on Android** ([#38611](https://github.com/dotnet/maui/pull/38611)). Shell and `TabbedPage` appearance updates no longer overwrite the native theme colors Android picks under Material 3.

The rest of the list is a long run of Shell navigation, `CollectionView` sizing, and Android memory leak fixes in MAUI Graphics drawing. For the previous servicing cycle on .NET 10, see [MAUI 10.0.120 and BlazorWebView file drops](/2026/10/maui-10-0-120-blazorwebview-accepts-file-drops-on-windows-and-image-drags-on-android/). If your app shipped a theme-aware style on .NET 11 and something "just disappeared", 11.0.20 is the first place to look.
