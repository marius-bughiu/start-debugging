---
title: "CommunityToolkit.Maui.Camera 9: CameraView Scans Barcodes With Scenarios, Plus Photo and Preview Effects"
description: "CommunityToolkit.Maui.Camera 9.0.0 shipped on December 12, 2026. CameraView gains Scenario for live frame analysis, PhotoEffect for changing each captured photo, and PreviewEffect for filtering the viewfinder. It needs .NET MAUI 11.0.10 and CameraX 1.5.3.1, and capture error handling changed."
pubDate: 2026-12-17
tags:
  - "maui"
  - "dotnet"
  - "dotnet-11"
---

[CommunityToolkit.Maui.Camera 9.0.0](https://github.com/CommunityToolkit/Maui/releases/tag/9.0.0-camera) shipped on December 12, 2026, next to [CommunityToolkit.Maui 18.0.0](/2026/12/communitytoolkit-maui-18-trypopup-returns-a-csharp-15-union-segmentedcontrol-colorpicker/). Until now `CameraView` could show a preview, take photos and record video, but anything that needed the live frames, such as a barcode scanner, meant dropping to platform code or pulling in a second camera library. Version 9.0 adds three extension points to `CameraView`: `Scenario`, `PhotoEffect` and `PreviewEffect`.

## Scenario: analyze the live preview in shared code

`CameraView.Scenario` takes a `CameraScenario`. The one most apps want is `FrameAnalysisCameraScenario`: override `AnalyzeFrame(CameraFrame)` and you get preview frames in shared .NET code, either `Gray8` (the default, with 0 as black and 255 as white on every platform) or `Bgra8888`.

The threading model is the important part. `AnalyzeFrame` runs on a background thread, one frame at a time, and frames that arrive while a call is still running are dropped. A slow decoder lowers the analysis rate, not the preview frame rate. That also means UI updates have to be dispatched:

```csharp
using CommunityToolkit.Maui.Core;
using ZXing;
using ZXing.Common;

public sealed class QrScenario(Action<string> onCode) : FrameAnalysisCameraScenario
{
    readonly BarcodeReaderGeneric reader = new()
    {
        Options = new DecodingOptions { PossibleFormats = [BarcodeFormat.QR_CODE] }
    };

    byte[] buffer = [];

    public override void AnalyzeFrame(CameraFrame frame)
    {
        var size = frame.Width * frame.Height;
        if (buffer.Length != size)
            buffer = new byte[size];

        frame.CopyPixelsTo(buffer, CameraFrameFormat.Gray8);
        var source = new PlanarYUVLuminanceSource(
            buffer, frame.Width, frame.Height, 0, 0, frame.Width, frame.Height, false);

        if (reader.Decode(source)?.Text is string code)
            MainThread.BeginInvokeOnMainThread(() => onCode(code));
    }
}
```

```csharp
Camera.Scenario = new QrScenario(code => ResultLabel.Text = code);
await Camera.StartCameraPreview(cancellationToken);
```

This is adapted from the release notes' ZXing.Net sample and was not run on a device for this post. Three rules from the [scenarios docs](https://learn.microsoft.com/dotnet/communitytoolkit/maui/scenarios/) are worth keeping in mind: set the scenario before starting the preview (a change mid-preview applies only at the next preview session), use one scenario instance per running `CameraView`, and expect frame analysis to pause while a video records on Android and on iOS 15. If a scenario fails, the preview keeps running and `ErrorOccurred` reports a `CameraScenarioException`.

If you would rather use ML Kit on Android or `AVCaptureMetadataOutput` on iOS, `PlatformCameraScenario` lets you plug in a native pipeline through `CreateUseCase`, `CreateCaptureOutput` or `AttachToMediaCapture` on Windows.

## PhotoEffect and PreviewEffect

`CameraPhotoEffect.ApplyPhotoEffect(CameraPhoto, CancellationToken)` runs once per photo on a background thread, and `CaptureImage`, `CaptureImageCommand` and `MediaCaptured` all receive the changed stream. Resizing to 1024 pixels before upload or stamping a watermark now lives in one class. If the effect throws, the capture fails with a `CameraException` that wraps your exception.

`CameraPreviewEffect` changes only the viewfinder: a `RenderEffect` on Android 12 (API 31) and later, a Core Image transform on iOS and Mac Catalyst, nothing on Windows. Photos and analyzed frames stay untouched, so a grayscale preview does not affect barcode decoding.

## What breaks when you upgrade

- It requires .NET MAUI 11.0.10. Projects created from the template use `$(MauiVersion)`, which resolves to 11.0.0 with the .NET 11 SDK workload, and fail restore with NU1605 until you reference `Microsoft.Maui.Controls` 11.0.10 explicitly.
- Android moves to CameraX 1.5.3.1. A direct reference to CameraX 1.4.x also fails with NU1605.
- An exception thrown from a `MediaCaptured` or `MediaCaptureFailed` handler no longer surfaces as a `TargetInvocationException` from `CaptureImage` (or crashes the app on Android). Handle `MediaCaptureFailed` or `ErrorOccurred` instead.
- `MediaCaptured` handlers must not dispose `e.Media`; `CaptureImage` now throws a `CameraException` if they do.
- `CaptureImage` throws `OperationCanceledException` when the page closes mid-capture. Catch it and do not treat it as a failure.

The full list, including an iOS fix for `CaptureImage` hanging forever when a garbage collection ran during capture, is in the [release notes](https://github.com/CommunityToolkit/Maui/releases/tag/9.0.0-camera).
