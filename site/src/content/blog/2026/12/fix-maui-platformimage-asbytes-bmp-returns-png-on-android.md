---
title: "Fix: PlatformImage.AsBytes(ImageFormat.Bmp) returns PNG bytes in .NET MAUI on Android"
description: "Microsoft.Maui.Graphics has no BMP encoder: on Android, iOS and Windows, Save falls back to PNG for Bmp. Read the pixels with Bitmap.GetPixels and write the BMP header yourself."
pubDate: 2026-12-07
tags:
  - "maui"
  - "dotnet-maui"
  - "dotnet-10"
  - "dotnet-11"
  - "android"
  - "csharp"
---

If you call `image.AsBytes(ImageFormat.Bmp)` on a `Microsoft.Maui.Graphics` image in a .NET MAUI Android app (.NET 10 or .NET 11, MAUI 10.x and 11.0.20 alike), the bytes start with `89 50 4E 47`, the PNG signature, not `42 4D` ("BM"). That is not a bug in your code: the Android `PlatformImage.Save` only knows JPEG, and every other `ImageFormat` value, `Bmp` included, silently falls into a `default:` branch that writes PNG. The fix is to stop asking MAUI to encode BMP: grab the underlying `Android.Graphics.Bitmap`, read its pixels with `GetPixels`, and write the 54-byte BMP header plus padded, bottom-up BGR rows yourself. The complete encoder is below, about 50 lines, and the output was checked against two independent decoders.

## What the bytes look like

This is the code from the [Stack Overflow question](https://stackoverflow.com/questions/79995593) that prompted this post, trimmed to the relevant lines:

```csharp
// .NET 10, MAUI 10, Android head
IImage image = PlatformImage.FromStream(await file.OpenReadAsync(), ImageFormat.Bmp);
image = image.Resize(320, 480, ResizeMode.Bleed, disposeOriginal: true);
byte[] imageData = image.AsBytes(ImageFormat.Bmp, 1);
// imageData[0..8] = 89 50 4E 47 0D 0A 1A 0A  ->  "\x89PNG\r\n\x1a\n"
```

The first eight bytes are the PNG file signature. A real BMP starts with `42 4D` followed by the total file size as a little-endian `int32`. If you hand these bytes to a thermal printer, an embedded display, or any other consumer that only speaks BMP, it rejects them or prints noise.

## Why MAUI hands you a PNG

`ImageFormat` in `Microsoft.Maui.Graphics` has five members: `Png`, `Jpeg`, `Gif`, `Tiff` and `Bmp`. The enum suggests all five are encodable. They are not. `AsBytes` is a thin extension that creates a `MemoryStream` and calls `IImage.Save(stream, format, quality)`, so the behavior is whatever the platform `PlatformImage.Save` does. On Android, in the [current `main` branch of dotnet/maui](https://github.com/dotnet/maui/blob/1e667c68454cebaf6e230d6bc0d619f013b06cee/src/Graphics/src/Graphics/Platforms/Android/PlatformImage.cs), it looks like this:

```csharp
// dotnet/maui, src/Graphics/src/Graphics/Platforms/Android/PlatformImage.cs (same in the net10.0 branch)
public void Save(Stream stream, ImageFormat format = ImageFormat.Png, float quality = 1)
{
    switch (format)
    {
        case ImageFormat.Jpeg:
            _bitmap.Compress(Bitmap.CompressFormat.Jpeg, (int)(quality * 100), stream);
            break;
        default:
            _bitmap.Compress(Bitmap.CompressFormat.Png, 100, stream);
            break;
    }
}
```

The XML doc comment above that method says it plainly: "Only `ImageFormat.Png` and `ImageFormat.Jpeg` are supported on this platform." MAUI could not easily do better here, because Android itself has no BMP encoder. [`Bitmap.CompressFormat`](https://developer.android.com/reference/android/graphics/Bitmap.CompressFormat) offers `JPEG`, `PNG`, `WEBP`, `WEBP_LOSSY` and `WEBP_LOSSLESS`, and that is the whole list. `BitmapFactory` can *decode* BMP, which is why loading a `.bmp` works fine, but nothing in the Android framework writes one.

The other platform backends behave the same way or louder:

| Backend | `Save(..., ImageFormat.Bmp)` result |
| --- | --- |
| Android `PlatformImage` | PNG bytes, silently |
| iOS / Mac Catalyst `PlatformImage` | PNG bytes, silently (`UIImage.AsPNG()` in the `default:` branch) |
| Windows `PlatformImage` (Win2D) | PNG bytes, silently (`CanvasBitmapFileFormat.Png` in the `default:` branch) |
| `Microsoft.Maui.Graphics.Skia` `SkiaImage` | throws `PlatformNotSupportedException("Skia does not support Bmp format.")` |

The same applies to `Gif` and `Tiff`. If you need any of those three, you are writing the encoder.

One more thing the question's code hints at: the `ImageFormat` argument of `PlatformImage.FromStream` is named `formatHint` and the Android implementation never reads it. `BitmapFactory` sniffs the format from the bytes. Passing `ImageFormat.Bmp` there neither helps nor hurts.

## Why stripping the PNG chunks does not work

The answer currently on that question walks the PNG chunk list, concatenates the `IDAT` payloads and tries to use them as pixel data. That cannot produce a correct bitmap. Per the [PNG specification](https://www.w3.org/TR/png-3/), the concatenated `IDAT` data is a zlib stream, and after inflating it each scanline still starts with a filter-type byte and is stored as a delta (Sub, Up, Average, Paeth) against neighboring bytes. You would need to inflate, reverse five filter types, handle the color type and bit depth declared in `IHDR`, and only then reorder to BMP's layout. Android already gave you decoded pixels before it encoded the PNG. Read them directly.

## The fix: read the pixels and write the BMP yourself

The BMP format that every reader on earth accepts is the 24-bit, uncompressed `BI_RGB` variant with a 40-byte `BITMAPINFOHEADER`. Its rules, from the [Win32 bitmap storage docs](https://learn.microsoft.com/en-us/windows/win32/gdi/bitmap-storage), are short:

1. A 14-byte `BITMAPFILEHEADER`: the two bytes `BM`, the file size, two reserved zeros, and the offset to the pixel data (54 for this variant).
2. A 40-byte [`BITMAPINFOHEADER`](https://learn.microsoft.com/en-us/windows/win32/api/wingdi/ns-wingdi-bitmapinfoheader): width, height, 1 plane, 24 bits per pixel, compression 0.
3. Pixel rows stored **bottom-up** when the height is positive, so the last image row comes first.
4. Each pixel is three bytes in **B, G, R** order.
5. Each row is padded with zero bytes to a multiple of **4 bytes**. A 3-pixel-wide row is 9 bytes of color plus 3 bytes of padding.

Every field is little-endian. Here is a platform-neutral encoder that takes the same `0xAARRGGBB` int layout Android returns:

```csharp
// .NET 10 / .NET 11, C# 14. No platform dependencies.
using System.Buffers.Binary;

public static class BmpEncoder
{
    // pixels: one int per pixel, 0xAARRGGBB, top-down rows, NOT premultiplied
    // (this is exactly what Android's Bitmap.GetPixels returns).
    public static byte[] Encode24(ReadOnlySpan<int> pixels, int width, int height)
    {
        ArgumentOutOfRangeException.ThrowIfNegativeOrZero(width);
        ArgumentOutOfRangeException.ThrowIfNegativeOrZero(height);
        if (pixels.Length < width * height)
            throw new ArgumentException("pixel buffer is smaller than width * height", nameof(pixels));

        int stride = (width * 3 + 3) & ~3;          // each row padded to a 4-byte boundary
        int imageSize = stride * height;
        const int headerSize = 14 + 40;             // BITMAPFILEHEADER + BITMAPINFOHEADER
        var bmp = new byte[headerSize + imageSize];
        var span = bmp.AsSpan();

        // BITMAPFILEHEADER (14 bytes)
        span[0] = (byte)'B'; span[1] = (byte)'M';
        BinaryPrimitives.WriteInt32LittleEndian(span[2..], bmp.Length);   // bfSize
        BinaryPrimitives.WriteInt32LittleEndian(span[10..], headerSize);  // bfOffBits

        // BITMAPINFOHEADER (40 bytes)
        var info = span[14..];
        BinaryPrimitives.WriteInt32LittleEndian(info, 40);                // biSize
        BinaryPrimitives.WriteInt32LittleEndian(info[4..], width);
        BinaryPrimitives.WriteInt32LittleEndian(info[8..], height);       // positive = bottom-up
        BinaryPrimitives.WriteInt16LittleEndian(info[12..], 1);           // biPlanes
        BinaryPrimitives.WriteInt16LittleEndian(info[14..], 24);          // biBitCount
        BinaryPrimitives.WriteInt32LittleEndian(info[16..], 0);           // BI_RGB
        BinaryPrimitives.WriteInt32LittleEndian(info[20..], imageSize);
        BinaryPrimitives.WriteInt32LittleEndian(info[24..], 2835);        // 72 DPI in pixels/metre
        BinaryPrimitives.WriteInt32LittleEndian(info[28..], 2835);

        var data = span[headerSize..];
        for (int y = 0; y < height; y++)
        {
            var src = pixels.Slice(y * width, width);
            var dst = data.Slice((height - 1 - y) * stride, stride);      // flip: last row first
            for (int x = 0; x < width; x++)
            {
                int argb = src[x];
                dst[x * 3]     = (byte)argb;          // B
                dst[x * 3 + 1] = (byte)(argb >> 8);   // G
                dst[x * 3 + 2] = (byte)(argb >> 16);  // R
            }
            // padding bytes are already zero
        }
        return bmp;
    }
}
```

The writes go straight into one preallocated array through [`BinaryPrimitives`](https://learn.microsoft.com/en-us/dotnet/api/system.buffers.binary.binaryprimitives), so there is no `BinaryWriter`, no `MemoryStream` growth and no endianness surprise on a big-endian host. If spans are new to you, [what `Span<T>` is and when it makes code faster](/2026/06/what-is-span-and-when-does-it-make-my-code-faster/) covers the slicing pattern used here.

### Getting the pixels out of the MAUI image on Android

On Android, `Microsoft.Maui.Graphics.Platform.PlatformImage` exposes its `Android.Graphics.Bitmap` through `PlatformRepresentation`. [`Bitmap.GetPixels`](https://developer.android.com/reference/android/graphics/Bitmap#getPixels(int[],%20int,%20int,%20int,%20int,%20int,%20int)) copies it into an `int[]` of non-premultiplied ARGB colors in sRGB, which is exactly the input `Encode24` expects:

```csharp
// .NET 10 / .NET 11 MAUI, Android head only (Platforms/Android or #if ANDROID)
using Android.Graphics;
using Microsoft.Maui.Graphics.Platform;
using IImage = Microsoft.Maui.Graphics.IImage;

public static class MauiBmpExtensions
{
    public static byte[] AsBmpBytes(this IImage image)
    {
        if (image is not PlatformImage platformImage)
            throw new NotSupportedException($"Expected an Android PlatformImage, got {image.GetType()}.");

        Bitmap bitmap = platformImage.PlatformRepresentation;

        // Hardware bitmaps live in GPU memory and throw on GetPixels; copy to a CPU bitmap first.
        if (OperatingSystem.IsAndroidVersionAtLeast(26) && bitmap.GetConfig() == Bitmap.Config.Hardware)
            bitmap = bitmap.Copy(Bitmap.Config.Argb8888!, isMutable: false)!;

        int w = bitmap.Width, h = bitmap.Height;
        var pixels = new int[w * h];
        bitmap.GetPixels(pixels, 0, w, 0, 0, w, h);
        return BmpEncoder.Encode24(pixels, w, h);
    }
}
```

The question's code then becomes:

```csharp
// .NET 10 / .NET 11 MAUI, Android head
IImage image = PlatformImage.FromStream(await file.OpenReadAsync());
image = image.Resize(320, 480, ResizeMode.Bleed, disposeOriginal: true);
byte[] bmp = image.AsBmpBytes();   // 42 4D ..., 460,854 bytes for 320x480
```

A 320x480 24-bit BMP is always 54 + 960 x 480 = 460,854 bytes, because a 960-byte row is already a multiple of four and needs no padding. That size is a useful sanity check on the device: if you get anything else, the image was not actually 320x480 after the resize.

An honest note on scope: the encoder was compiled and run for this post (details below), but the Android glue above was not run on a device or emulator for this post, because this environment has no MAUI Android workload installed. It uses only documented `Android.Graphics.Bitmap` APIs and the public `PlatformRepresentation` property, both of which are linked in the sources.

## How the encoder was verified

The test program ran on .NET SDK 11.0.100 on macOS 27.0.1 (arm64). It encodes a 3x2 image with red, green, blue on the top row and white, `0x80102030` and black on the bottom row. The odd width forces 3 bytes of padding per row. The program asserts the header fields and the raw row bytes, then writes the files to disk for outside decoders:

```csharp
// .NET 11, C# 14
int w = 3, h = 2;
int[] px =
[
    unchecked((int)0xFFFF0000), unchecked((int)0xFF00FF00), unchecked((int)0xFF0000FF),
    unchecked((int)0xFFFFFFFF), unchecked((int)0x80102030), unchecked((int)0xFF000000),
];
var b24 = BmpEncoder.Encode24(px, w, h);
// first stored row is the BOTTOM row: white, (0x10,0x20,0x30), black, then 3 zero pad bytes
bool bottomFirst = b24.AsSpan(54, 12).SequenceEqual(
    new byte[] { 0xFF,0xFF,0xFF, 0x30,0x20,0x10, 0,0,0, 0,0,0 });
File.WriteAllBytes("out24.bmp", b24);
```

All header and layout checks passed, and the first 16 bytes came out as `424D4E00000000000000360000002800`: `BM`, a file size of `0x4E` (78 bytes = 54 + 2 rows x 12), the pixel offset `0x36` (54), and the info header size `0x28` (40). The `file` utility reported `PC bitmap, Windows 3.x format, 3 x 2 x 24, image size 24`.

Two independent decoders then read the files back:

- **Pillow 11.3.0** decoded `out24.bmp` as mode `RGB`, size `(3, 2)`, pixels `(255,0,0) (0,255,0) (0,0,255) (255,255,255) (16,32,48) (0,0,0)`, top row first, exactly the input.
- **macOS ImageIO**, through `sips -s format png`, converted it to PNG, and the PNG's pixels matched the same six values.

A second run used a 321x97 image filled with `new Random(42)` values (odd width, padding on every row). Pillow's decoded pixels matched the expected RGB of all 31,137 inputs.

## Keeping alpha: the 32-bit variant and a V4 header trap

24-bit BMP has no alpha channel, so `Encode24` simply drops the `AA` byte. Because `GetPixels` returns non-premultiplied colors, a fully transparent pixel keeps whatever RGB value it had, which is often black. If your image has transparency and the consumer expects a white background, flatten each channel before encoding: `c' = (c * a + 255 * (255 - a)) / 255`.

If the consumer understands alpha, write a 32-bit BMP instead. Rows of 4-byte pixels never need padding, and a little-endian `0xAARRGGBB` int is already the byte sequence B, G, R, A. The catch is in the header. A 32-bit `BI_RGB` bitmap with a 40-byte header officially has an unused fourth byte, so many readers ignore the alpha. You need `BI_BITFIELDS` with explicit masks, and that means a V4 or V5 header.

The first version written for this post used a 108-byte [`BITMAPV4HEADER`](https://learn.microsoft.com/en-us/windows/win32/api/wingdi/ns-wingdi-bitmapv4header) with the color space set to `LCS_sRGB`. Pillow read it correctly as RGBA. macOS ImageIO refused it with `Error: Cannot extract image from file.` Testing header variants one by one showed exactly which combination fails:

| Header | Compression | Color space | Pillow 11.3.0 | macOS ImageIO (`sips`) |
| --- | --- | --- | --- | --- |
| V4 (108 bytes) | `BI_BITFIELDS` | `LCS_sRGB` | RGBA, correct | fails |
| V4 (108 bytes) | `BI_RGB` | `LCS_sRGB` | not tested | fails |
| V4 (108 bytes) | `BI_BITFIELDS` | `LCS_CALIBRATED_RGB` (0) | not tested | OK |
| V5 (124 bytes) | `BI_BITFIELDS` | `LCS_sRGB` | RGBA, correct | OK |
| `BITMAPINFOHEADER` (40) | `BI_RGB` | n/a | not tested | OK |

The docs explain it. `BITMAPV4HEADER.bV4CSType` lists only `LCS_CALIBRATED_RGB`. `LCS_sRGB` arrived with [`BITMAPV5HEADER`](https://learn.microsoft.com/en-us/windows/win32/api/wingdi/ns-wingdi-bitmapv5header), so a V4 header carrying `LCS_sRGB` is out of spec, and a strict reader is entitled to reject it. Use V5:

```csharp
// .NET 10 / .NET 11, C# 14. Add to BmpEncoder.
// 32-bit with alpha: BITMAPV5HEADER + BI_BITFIELDS so readers know where alpha lives.
public static byte[] Encode32(ReadOnlySpan<int> pixels, int width, int height)
{
    ArgumentOutOfRangeException.ThrowIfNegativeOrZero(width);
    ArgumentOutOfRangeException.ThrowIfNegativeOrZero(height);
    if (pixels.Length < width * height)
        throw new ArgumentException("pixel buffer is smaller than width * height", nameof(pixels));

    int imageSize = width * 4 * height;          // 32-bit rows never need padding
    const int headerSize = 14 + 124;
    var bmp = new byte[headerSize + imageSize];
    var span = bmp.AsSpan();

    span[0] = (byte)'B'; span[1] = (byte)'M';
    BinaryPrimitives.WriteInt32LittleEndian(span[2..], bmp.Length);
    BinaryPrimitives.WriteInt32LittleEndian(span[10..], headerSize);

    var info = span[14..];
    BinaryPrimitives.WriteInt32LittleEndian(info, 124);               // BITMAPV5HEADER
    BinaryPrimitives.WriteInt32LittleEndian(info[4..], width);
    BinaryPrimitives.WriteInt32LittleEndian(info[8..], height);
    BinaryPrimitives.WriteInt16LittleEndian(info[12..], 1);
    BinaryPrimitives.WriteInt16LittleEndian(info[14..], 32);
    BinaryPrimitives.WriteInt32LittleEndian(info[16..], 3);           // BI_BITFIELDS
    BinaryPrimitives.WriteInt32LittleEndian(info[20..], imageSize);
    BinaryPrimitives.WriteInt32LittleEndian(info[24..], 2835);
    BinaryPrimitives.WriteInt32LittleEndian(info[28..], 2835);
    BinaryPrimitives.WriteUInt32LittleEndian(info[40..], 0x00FF0000); // red mask
    BinaryPrimitives.WriteUInt32LittleEndian(info[44..], 0x0000FF00); // green mask
    BinaryPrimitives.WriteUInt32LittleEndian(info[48..], 0x000000FF); // blue mask
    BinaryPrimitives.WriteUInt32LittleEndian(info[52..], 0xFF000000); // alpha mask
    BinaryPrimitives.WriteUInt32LittleEndian(info[56..], 0x73524742); // LCS_sRGB ('sRGB')
    BinaryPrimitives.WriteInt32LittleEndian(info[108..], 4);          // LCS_GM_IMAGES

    var data = span[headerSize..];
    for (int y = 0; y < height; y++)
    {
        var src = pixels.Slice(y * width, width);
        var dst = data.Slice((height - 1 - y) * width * 4, width * 4);
        for (int x = 0; x < width; x++)
            BinaryPrimitives.WriteInt32LittleEndian(dst[(x * 4)..], src[x]); // bytes B,G,R,A
    }
    return bmp;
}
```

With this header, `file` reports `Windows 98/2000 and newer format, 3 x 2 x 32`, Pillow decodes the 3x2 test image as RGBA with the `(16, 32, 48, 128)` pixel intact, `sips` converts it to an RGBA PNG with the same six values, and the 321x97 random image matched all its RGBA values in Pillow.

## Other things that trip this up

- **Do not trust the extension or the enum.** The same silent fallback happens with `ImageFormat.Gif` and `ImageFormat.Tiff`. A quick guard in debug builds, `Debug.Assert(bytes[0] == 'B' && bytes[1] == 'M')`, catches a wrong format before it reaches hardware.
- **`AsBase64(ImageFormat.Bmp)` has the same problem**, because it calls `AsBytes` internally. Use `Convert.ToBase64String(image.AsBmpBytes())`.
- **Top-down BMPs exist.** A negative height in the info header means rows are stored top-down, and you could skip the flip. Some printer firmware and older readers do not accept negative heights, so bottom-up is the safer default.
- **Monochrome or 8-bit targets.** Thermal printers often want a 1-bit BMP with a two-entry color table. That is a different encoder (palette after the header, 1 bit per pixel, still padded to 4-byte rows), and it also needs a thresholding or dithering step. The header code above is the starting point, not the answer, for that case.
- **On iOS and Windows** the pixels come from somewhere else: a `CGBitmapContext` over `UIImage.CGImage` on iOS, `CanvasBitmap.GetPixelBytes()` on Windows. Watch for premultiplied alpha and BGRA vs RGBA byte order on each, and convert to the `0xAARRGGBB` layout before calling `BmpEncoder`.
- **Performance.** For a 320x480 image the loop touches 153,600 pixels and allocates one 460 KB array plus the 614 KB `int[]` from `GetPixels`. That is fine for a one-off conversion. If you do this per frame, rent the `int[]` from `ArrayPool<int>.Shared` and write into a pooled buffer instead of a new `byte[]`. This post did not benchmark it on a device.

## Related reading

- [MAUI switching to CoreCLR by default on Android and iOS in .NET 11](/2026/05/maui-coreclr-default-android-ios-dotnet-11-preview-4/) explains which runtime executes this managed code on the device.
- [Fix: Gradle build failed to produce an .apk file in MAUI Android](/2026/05/fix-gradle-build-failed-to-produce-an-apk-file-in-maui-android/) for the build-side errors you are likely to hit while testing on a device.
- [List vs Span vs ReadOnlySpan in C#](/2026/05/list-vs-span-vs-readonlyspan-in-csharp/) covers why the encoder takes `ReadOnlySpan<int>` instead of `int[]`.
- [Writing a MAUI app that targets only Windows and macOS](/2026/05/how-to-write-a-maui-app-that-runs-on-windows-and-macos-only/) shows how to organise per-platform code like the Android-only extension above.

## Sources

- [dotnet/maui: Android `PlatformImage.Save`](https://github.com/dotnet/maui/blob/1e667c68454cebaf6e230d6bc0d619f013b06cee/src/Graphics/src/Graphics/Platforms/Android/PlatformImage.cs), [iOS `PlatformImage`](https://github.com/dotnet/maui/blob/1e667c68454cebaf6e230d6bc0d619f013b06cee/src/Graphics/src/Graphics/Platforms/iOS/PlatformImage.cs), [Windows `PlatformImage`](https://github.com/dotnet/maui/blob/1e667c68454cebaf6e230d6bc0d619f013b06cee/src/Graphics/src/Graphics/Platforms/Windows/PlatformImage.cs), [`SkiaImage`](https://github.com/dotnet/maui/blob/1e667c68454cebaf6e230d6bc0d619f013b06cee/src/Graphics/src/Graphics.Skia/SkiaImage.cs), [`ImageExtensions.AsBytes`](https://github.com/dotnet/maui/blob/1e667c68454cebaf6e230d6bc0d619f013b06cee/src/Graphics/src/Graphics/ImageExtensions.cs)
- [Android `Bitmap.CompressFormat`](https://developer.android.com/reference/android/graphics/Bitmap.CompressFormat) and [`Bitmap.getPixels`](https://developer.android.com/reference/android/graphics/Bitmap#getPixels(int[],%20int,%20int,%20int,%20int,%20int,%20int))
- [Win32: Bitmap storage](https://learn.microsoft.com/en-us/windows/win32/gdi/bitmap-storage), [`BITMAPINFOHEADER`](https://learn.microsoft.com/en-us/windows/win32/api/wingdi/ns-wingdi-bitmapinfoheader), [`BITMAPV4HEADER`](https://learn.microsoft.com/en-us/windows/win32/api/wingdi/ns-wingdi-bitmapv4header), [`BITMAPV5HEADER`](https://learn.microsoft.com/en-us/windows/win32/api/wingdi/ns-wingdi-bitmapv5header)
- [PNG specification, third edition (W3C)](https://www.w3.org/TR/png-3/)
- [Stack Overflow: .NET Maui returns png header when expecting BMP](https://stackoverflow.com/questions/79995593)
