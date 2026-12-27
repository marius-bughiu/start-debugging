---
title: "How to: Add AdMob to your MAUI app"
description: "How the 2023 .NET 8 MAUI example uses custom AdMob handlers for a fixed Android banner and an adaptive iOS banner, with Google’s public test IDs."
pubDate: 2023-11-17
updatedDate: 2026-12-27
tags:
  - "maui"
  - "dotnet"
  - "dotnet-8"
---

**This November 2023 tutorial shows how to write your own AdMob banner handler in .NET 8 MAUI.** For .NET 10 or 11, see the [current guide to monetizing a MAUI app with Plugin.AdMob](/2026/07/monetize-a-net-maui-app-with-admob-banner-interstitial-rewarded/).

If you plan to distribute the banner control in a separate project, the [MAUI library handler registration pattern](/2023/11/maui-library-register-handlers/) shows how to expose its setup through a MauiAppBuilder extension.

The original project used `Xamarin.GooglePlayServices.Ads.Lite` on Android and `Xamarin.Google.iOS.MobileAds` on iOS. Conflicting Android bindings could produce this error.

```plaintext
Type androidx.collection.LongSparseArrayKt$keyIterator$1 is defined multiple times.
```

In 2023, the suggested workaround on Android was to pin `Xamarin.AndroidX.Collection.Ktx` to `1.3.0.1`. The separate iOS workaround used version `0.11.4` of `Xamarin.Build.Download`. Check your binding dependencies before reusing either version.

### Before creating the banner

AdMob requires an **app ID** (`~`) for each platform. The **ad unit ID** (`/`) selects the banner placement in XAML. All four IDs below are Google’s public examples.

Put this element inside the existing `<application>` in `Platforms/Android/AndroidManifest.xml` ([Android setup](https://developers.google.com/admob/android/quick-start)).

```xml
<meta-data xmlns:android="http://schemas.android.com/apk/res/android"
    android:name="com.google.android.gms.ads.APPLICATION_ID"
    android:value="ca-app-pub-3940256099942544~3347511713" />
```

Merge the key and string into the existing top-level dictionary in `Platforms/iOS/Info.plist`. See [iOS setup](https://developers.google.com/admob/ios/quick-start) for `SKAdNetworkItems` too.

```xml
<dict>
    <key>GADApplicationIdentifier</key>
    <string>ca-app-pub-3940256099942544~1458002511</string>
</dict>
```

The SDK may preload ads during initialization. First handle applicable privacy requirements, obtain any required consent and set any necessary request flags. If you use Google’s User Messaging Platform (UMP), update consent information at each launch, show any required form and check `canRequestAds` before requesting ads. See the privacy guides for [Android](https://developers.google.com/admob/android/privacy) and [iOS](https://developers.google.com/admob/ios/privacy).

Initialize Google Mobile Ads once at startup. On Android, call `MobileAds.Initialize(context, listener)` with an Android context. On iOS, call `MobileAds.SharedInstance.Start(OnReady)`. Supply your own completion callbacks. Create the page containing `BannerAd` on the UI thread only after initialization completes and ad requests are allowed. The handlers request ads immediately when MAUI creates the native views.

### The shared MAUI view

Use the same namespace for `BannerAd` and all parts of `BannerAdHandler`. The XAML below assumes `AdDemo`. Start with the bindable ad unit ID.

```cs
public class BannerAd : ContentView
{
    public static readonly BindableProperty AdUnitIdProperty =
        BindableProperty.Create("AdUnitId", typeof(string), typeof(BannerAd), null);

    public string AdUnitId
    {
        get { return (string)GetValue(AdUnitIdProperty); }
        set { SetValue(AdUnitIdProperty, value); }
    }
}
```

Next, you want to create an empty handler for your view (we’re going to provide platform-specific implementations for this a bit later):

```cs
internal partial class BannerAdHandler { }
```

And register the handler in your `MauiProgram.cs`, right after `.UseMauiApp()`:

```cs
builder
    .UseMauiApp<App>()
    .ConfigureMauiHandlers(handlers =>
        {
            handlers.AddHandler(typeof(BannerAd), typeof(BannerAdHandler));
        });
```

With everything set up, it’s time to work on the platform-specific handlers. These go into the `Platforms/Android` and `Platforms/iOS` folders respectively.

On Android, use `Microsoft.Maui.Handlers` and `Android.Gms.Ads`. The [fixed banner](https://developers.google.com/admob/android/banner/fixed-size) needs 320 × 50 dp. Leave at least 320 dp of usable width and reserve 50 dp in height.

```cs
internal partial class BannerAdHandler : ViewHandler<BannerAd, AdView>
{
    public static IPropertyMapper<BannerAd, BannerAdHandler> PropertyMapper = 
      new PropertyMapper<BannerAd, BannerAdHandler>(ViewMapper);


    public BannerAdHandler() : base(PropertyMapper) { }

    protected override void DisconnectHandler(AdView platformView)
    {
        platformView.Dispose();
        base.DisconnectHandler(platformView);
    }

    protected override AdView CreatePlatformView()
    {
        var adView = new AdView(Context)
        {
            AdSize = Android.Gms.Ads.AdSize.Banner,
            AdUnitId = VirtualView.AdUnitId
        };

        VirtualView.HeightRequest = 50;

        var request = new AdRequest.Builder().Build();
        adView.LoadAd(request);

        return adView;
    }
}
```

On iOS, use `Microsoft.Maui.Handlers`, `Google.MobileAds` and `UIKit`. The [anchored adaptive banner](https://developers.google.com/admob/ios/banner) gets its height in points from the SDK. This single-window example assumes the full screen width is available. For a narrower layout or after rotation, recalculate the size using the available width.

```cs
internal partial class BannerAdHandler : ViewHandler<BannerAd, BannerView>
{
    public static IPropertyMapper<BannerAd, BannerAdHandler> PropertyMapper = 
      new PropertyMapper<BannerAd, BannerAdHandler>(ViewMapper);

    public BannerAdHandler() : base(PropertyMapper) { }

    protected override void DisconnectHandler(BannerView platformView)
    {
        platformView.Dispose();
        base.DisconnectHandler(platformView);
    }

    protected override BannerView CreatePlatformView()
    {
        var width = (float)UIScreen.MainScreen.Bounds.Width;
        var adSize = AdSizeCons.GetCurrentOrientationAnchoredAdaptiveBannerAdSize(width);
        var adView = new BannerView(adSize)
        {
            AdUnitId = VirtualView.AdUnitId,
            RootViewController = GetRootViewController()
        };
        
        VirtualView.HeightRequest = (double)adSize.Size.Height;

        var request = Request.GetDefaultRequest();
        adView.LoadRequest(request);

        return adView;
    }

    private UIViewController GetRootViewController()
    {
        foreach (UIWindow window in UIApplication.SharedApplication.Windows)
        {
            if (window.RootViewController != null)
            {
                return window.RootViewController;
            }
        }

        return null;
    }
}
```

In `MainPage.xaml`, replace `AdDemo` with the namespace of `BannerAd`. `OnPlatform` selects Google’s [fixed Android test unit](https://developers.google.com/admob/android/test-ads) or [adaptive iOS test unit](https://developers.google.com/admob/ios/test-ads).

```xml
<admob:BannerAd xmlns="http://schemas.microsoft.com/dotnet/2021/maui"
                xmlns:x="http://schemas.microsoft.com/winfx/2009/xaml"
                xmlns:admob="clr-namespace:AdDemo">
    <admob:BannerAd.AdUnitId>
        <OnPlatform x:TypeArguments="x:String">
            <On Platform="Android" Value="ca-app-pub-3940256099942544/6300978111" />
            <On Platform="iOS" Value="ca-app-pub-3940256099942544/2435281174" />
        </OnPlatform>
    </admob:BannerAd.AdUnitId>
</admob:BannerAd>
```

These demo units request test ads. If the banner stays blank, check the SDK’s load error and the available space.

### Read next

The [Plugin.AdMob Android handler at `79b6a7f`](https://github.com/marius-bughiu/Plugin.AdMob/blob/79b6a7f7bdea25a8202422fdb7aee6b93921c19d/src/Plugin.AdMob/Platforms/Android/BannerAdHandler.cs) defines its own `GetAdSize()` helper. Its `AdSize.Banner` case returns the same fixed size used here.
