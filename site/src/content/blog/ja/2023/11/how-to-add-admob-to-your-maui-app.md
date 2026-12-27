---
title: "MAUI アプリに AdMob を追加する方法"
description: "2023 年の .NET 8 MAUI の例で、Android の固定サイズと iOS のアダプティブ バナーに対応する AdMob ハンドラーを、Google の公開テスト ID を使って解説します。"
pubDate: 2023-11-17
updatedDate: 2026-12-27
tags:
  - "maui"
  - "dotnet"
  - "dotnet-8"
lang: "ja"
translationOf: "2023/11/how-to-add-admob-to-your-maui-app"
translatedBy: "claude"
translationDate: 2026-05-01
---

**この 2023 年 11 月のチュートリアルでは、.NET 8 MAUI で AdMob バナー用のハンドラーを自作します。** .NET 10 または 11 を使う場合は、[Plugin.AdMob で MAUI アプリを収益化する最新ガイド（英語）](/2026/07/monetize-a-net-maui-app-with-admob-banner-interstitial-rewarded/)をご覧ください。

当時のプロジェクトでは Android に `Xamarin.GooglePlayServices.Ads.Lite`、iOS に `Xamarin.Google.iOS.MobileAds` を使っていました。Android のバインディングが競合すると、次のようなエラーが発生することがありました。

```plaintext
Type androidx.collection.LongSparseArrayKt$keyIterator$1 is defined multiple times.
```

2023 年当時、Android では `Xamarin.AndroidX.Collection.Ktx` を `1.3.0.1` に固定する方法を紹介しました。これとは別に、iOS では `Xamarin.Build.Download` の `0.11.4` を使っていました。これらのバージョンを採用する前に、プロジェクトのバインディングの依存関係を確認してください。

### バナーを作成する前の準備

AdMob にはプラットフォームごとに **アプリ ID**（`~`）が必要です。XAML でバナーの掲載枠を指定するのが **広告ユニット ID**（`/`）です。以下の 4 つはすべて Google が公開しているサンプル ID です。

`Platforms/Android/AndroidManifest.xml` の既存の `<application>` 内に次の要素を追加します（[Android の設定](https://developers.google.com/admob/android/quick-start)）。

```xml
<meta-data xmlns:android="http://schemas.android.com/apk/res/android"
    android:name="com.google.android.gms.ads.APPLICATION_ID"
    android:value="ca-app-pub-3940256099942544~3347511713" />
```

`Platforms/iOS/Info.plist` の既存の最上位の辞書に、次のキーと値を追加します。`SKAdNetworkItems` の設定についても [iOS の設定手順](https://developers.google.com/admob/ios/quick-start)を参照してください。

```xml
<dict>
    <key>GADApplicationIdentifier</key>
    <string>ca-app-pub-3940256099942544~1458002511</string>
</dict>
```

SDK は初期化時に広告を先読みすることがあります。その前に、適用されるプライバシー要件に従い、必要な同意を取得し、リクエストに必要なフラグを設定してください。Google の User Messaging Platform（UMP）を使う場合は、アプリの起動ごとに同意情報を更新し、必要に応じてフォームを表示し、広告をリクエストする前に `canRequestAds` を確認します。詳しくは [Android](https://developers.google.com/admob/android/privacy) と [iOS](https://developers.google.com/admob/ios/privacy) のプライバシー ガイドをご覧ください。

アプリの起動時に Google Mobile Ads を一度だけ初期化します。Android では Android のコンテキストを渡して `MobileAds.Initialize(context, listener)` を呼び出し、iOS では `MobileAds.SharedInstance.Start(OnReady)` を呼び出します。完了時のコールバックはそれぞれ実装してください。MAUI がネイティブ ビューを作成すると、ハンドラーはすぐに広告をリクエストします。初期化が完了し、広告をリクエストできる状態になってから、UI スレッドで `BannerAd` を含むページを作成してください。

### MAUI の共通ビュー

`BannerAd` と `BannerAdHandler` のすべての部分クラスに同じ名前空間を使います。以下の XAML では `AdDemo` としています。まず、広告ユニット ID を保持するバインド可能なプロパティを定義します。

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

次に、このビュー用に空のハンドラーを作成します（プラットフォーム固有の実装は後ほど用意します）。

```cs
internal partial class BannerAdHandler { }
```

そして `MauiProgram.cs` の `.UseMauiApp()` の直後にハンドラーを登録します。

```cs
builder
    .UseMauiApp<App>()
    .ConfigureMauiHandlers(handlers =>
        {
            handlers.AddHandler(typeof(BannerAd), typeof(BannerAdHandler));
        });
```

土台が整ったので、プラットフォーム固有のハンドラーに取りかかります。これらはそれぞれ `Platforms/Android` および `Platforms/iOS` フォルダーに配置します。

Android では `Microsoft.Maui.Handlers` と `Android.Gms.Ads` を使います。[固定サイズのバナー](https://developers.google.com/admob/android/banner/fixed-size)は 320 × 50 dp です。余白を除いた幅を 320 dp 以上、高さを 50 dp 確保します。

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

iOS では `Microsoft.Maui.Handlers`、`Google.MobileAds`、`UIKit` を使います。[アンカー アダプティブ バナー](https://developers.google.com/admob/ios/banner)の高さは SDK がポイント単位で返します。この例ではウィンドウが 1 つで、画面の幅全体を使えることを想定しています。表示領域が狭い場合や画面の回転後は、利用可能な幅に合わせてサイズを再計算してください。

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

`MainPage.xaml` で `AdDemo` を `BannerAd` の名前空間に置き換えます。`OnPlatform` で Google のテスト用広告ユニットを [Android の固定サイズ用](https://developers.google.com/admob/android/test-ads)と [iOS のアダプティブ バナー用](https://developers.google.com/admob/ios/test-ads)で切り替えます。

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

これらの広告ユニットはテスト広告をリクエストします。バナーが空白のままなら、SDK の読み込みエラーと表示領域の広さを確認してください。

### 次に読む

[Plugin.AdMob のコミット `79b6a7f` の Android ハンドラー](https://github.com/marius-bughiu/Plugin.AdMob/blob/79b6a7f7bdea25a8202422fdb7aee6b93921c19d/src/Plugin.AdMob/Platforms/Android/BannerAdHandler.cs)には、独自の `GetAdSize()` メソッドがあります。`AdSize.Banner` の場合、この例と同じ固定サイズを返します。
