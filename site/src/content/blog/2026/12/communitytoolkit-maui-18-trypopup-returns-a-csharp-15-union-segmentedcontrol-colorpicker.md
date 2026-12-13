---
title: "CommunityToolkit.Maui 18: Popups Return a C# 15 Union, Plus SegmentedControl and ColorPicker"
description: "CommunityToolkit.Maui 18.0.0 shipped on December 12, 2026. TryShowPopupAsync returns a C# 15 union instead of throwing, SegmentedControl and ColorPicker wrap native controls, the BindableProperty source generators are stable, and every package is trim-safe and NativeAOT-safe. It requires .NET MAUI 11.0.10 or later."
pubDate: 2026-12-13
tags:
  - "maui"
  - "dotnet"
  - "dotnet-11"
  - "csharp-15"
---

[CommunityToolkit.Maui 18.0.0](https://github.com/CommunityToolkit/Maui/releases/tag/18.0.0) went out on December 12, 2026, alongside Camera 9.0.0 and MediaElement 13.0.0. Where [17.0 was mostly a .NET 11 retarget](/2026/11/communitytoolkit-maui-17-dotnet-11-converters-use-the-binding-culture/), 18.0 is a feature release: two new controls, eleven new animations, stable source generators, and one of the first mainstream library APIs built on C# 15 unions. It is a major version with breaking changes, and it requires .NET MAUI 11.0.10 or later.

## Popups that hand back their failures

Every `ShowPopupAsync` and `ClosePopupAsync` overload on `Page`, `INavigation`, `Shell` and `IPopupService` now has a `Try` counterpart. Instead of throwing, `TryShowPopupAsync` returns a `PopupResultOrException`: a C# 15 union holding either the popup's `IPopupResult` or the `Exception` the call failed with.

Because the compiler knows the union has exactly two cases, a `switch` over it is exhaustive without a discard arm:

```csharp
using CommunityToolkit.Maui.Core;
using CommunityToolkit.Maui.Extensions;

static async Task<string> Describe(Page page, View content) =>
    await page.TryShowPopupAsync<string>(content) switch
    {
        IPopupResult<string> { WasDismissedByTappingOutsideOfPopup: true } => "Dismissed",
        IPopupResult<string> r => $"Closed with {r.Result}",
        OperationCanceledException => "Canceled",
        Exception ex => $"Failed: {ex.Message}"
    };
```

Two caveats. Argument validation still throws: a `null` page or view gives you an `ArgumentNullException`, not a union case. And pattern matching directly on the union needs C# 15, which is the default for `net11.0`. If your project pins an older `LangVersion`, switch on `.Value` and add a `_` arm.

## SegmentedControl and ColorPicker wrap the platform controls

Both new controls are registered by `UseMauiCommunityToolkit()` and map to native widgets rather than drawing their own.

`SegmentedControl` becomes `UISegmentedControl` on iOS and Mac Catalyst, `MaterialButtonToggleGroup` on Android, and toggle-styled `RadioButton`s on Windows. `SelectedIndex` binds two-way by default, `-1` means no selection, and binding `Segments` to an `ObservableCollection<string>` keeps the selection on its segment as items move.

`ColorPicker` is a swatch that opens `UIColorWell` on Apple platforms, the WinUI `ColorPicker` in a flyout on Windows, and a toolkit dialog with RGBA sliders and a hex field on Android:

```xml
<toolkit:ColorPicker SelectedColor="{Binding AccentColor}"
                     SupportsAlpha="False"
                     Title="Accent color" />
```

On Windows, a file that also imports `Microsoft.UI.Xaml.Controls` sees two `ColorPicker` types and fails with CS0104, so qualify the name or add a `using` alias.

## Trim-safe, AOT-safe, and stable generators

All four packages (`CommunityToolkit.Maui`, `.Core`, `.Camera`, `.MediaElement`) now produce no trim or AOT warnings, and the toolkit's CI treats any such warning as a build error. NativeAOT is supported on iOS and Mac Catalyst, experimental on Android in .NET 11, and not supported on Windows because of [dotnet/maui#39053](https://github.com/dotnet/maui/issues/39053). Two features need changes for this: validation behaviors now throw `ArgumentException` when `ValuePropertyName` does not name a real `BindableProperty` (a typo used to bind nothing silently), and trimmed Windows apps using `OfflineSpeechToText` need `<BuiltInComInteropSupport>true</BuiltInComInteropSupport>`.

The `[BindableProperty]` and `[AttachedBindableProperty<T>]` generators also left experimental status, so the `MCTEXP001` suppression can go. They ship with 39 new diagnostics (`MCTSG005` to `MCTSG043`), 31 of them with code fixes.

## The smaller items worth knowing

- `AnimationBehavior` gains 11 animations (`ShakeAnimation`, `HeartbeatAnimation`, `TadaAnimation` and others). `FadeAnimation.Length` now covers the whole fade out and back, so the default 300 ms fade takes 300 ms instead of 600 ms. Double `Length` to keep the old speed.
- `ExpanderAnimationBehavior` animates an `Expander`'s height. In a `ListView` on iOS the row snaps at the end, so use `CollectionView`.
- `SpeechToText.RecognizeAsync` transcribes an audio file or `Stream`, needing Android 13+ (Android 14+ for the offline variant).

Before bumping, read the [breaking changes by feature](https://github.com/CommunityToolkit/Maui/releases/tag/18.0.0) section of the release notes; the `FadeAnimation` timing and the Android `MediaOpened` change (it now waits until media is ready to play) are behavioral, so they will not show up as compile errors.
