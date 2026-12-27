---
title: "AdMob in Ihre MAUI-App einbinden"
description: "Das MAUI-Beispiel für .NET 8 von 2023 zeigt AdMob-Handler für ein festes Android-Banner und ein adaptives iOS-Banner mit öffentlichen Test-IDs von Google."
pubDate: 2023-11-17
updatedDate: 2026-12-27
tags:
  - "maui"
  - "dotnet"
  - "dotnet-8"
lang: "de"
translationOf: "2023/11/how-to-add-admob-to-your-maui-app"
translatedBy: "claude"
translationDate: 2026-05-01
---

**Diese Anleitung vom November 2023 zeigt, wie Sie in .NET 8 MAUI einen eigenen Handler für AdMob-Banner schreiben.** Für .NET 10 oder 11 lesen Sie die [aktuelle Anleitung zur Monetarisierung von MAUI-Apps mit Plugin.AdMob (auf Englisch)](/2026/07/monetize-a-net-maui-app-with-admob-banner-interstitial-rewarded/).

Das ursprüngliche Projekt verwendete `Xamarin.GooglePlayServices.Ads.Lite` für Android und `Xamarin.Google.iOS.MobileAds` für iOS. Konflikte zwischen Android-Bindings konnten diesen Fehler auslösen.

```plaintext
Type androidx.collection.LongSparseArrayKt$keyIterator$1 is defined multiple times.
```

Für Android lautete die Empfehlung 2023, `Xamarin.AndroidX.Collection.Ktx` auf Version `1.3.0.1` festzulegen. Unabhängig davon kam unter iOS `Xamarin.Build.Download` in Version `0.11.4` zum Einsatz. Prüfen Sie die Abhängigkeiten Ihrer Bindings, bevor Sie diese Versionen übernehmen.

### Vor dem Erstellen des Banners

AdMob benötigt für jede Plattform eine eigene **App-ID** (`~`). Die **Anzeigenblock-ID** (`/`) bezeichnet den Platz für das Banner in XAML. Alle vier IDs sind öffentliche Beispiele von Google.

Fügen Sie dieses Element in `Platforms/Android/AndroidManifest.xml` innerhalb des vorhandenen Elements `<application>` ein ([Android-Einrichtung](https://developers.google.com/admob/android/quick-start)).

```xml
<meta-data xmlns:android="http://schemas.android.com/apk/res/android"
    android:name="com.google.android.gms.ads.APPLICATION_ID"
    android:value="ca-app-pub-3940256099942544~3347511713" />
```

Übernehmen Sie Schlüssel und Wert in das vorhandene Wörterbuch auf oberster Ebene in `Platforms/iOS/Info.plist`. Die [Anleitung für iOS](https://developers.google.com/admob/ios/quick-start) beschreibt auch den Eintrag `SKAdNetworkItems`.

```xml
<dict>
    <key>GADApplicationIdentifier</key>
    <string>ca-app-pub-3940256099942544~1458002511</string>
</dict>
```

Das SDK kann schon bei der Initialisierung Anzeigen vorladen. Erfüllen Sie zuvor die geltenden Datenschutzanforderungen, holen Sie erforderliche Einwilligungen ein und setzen Sie die nötigen Anfrageparameter. Falls Sie Googles User Messaging Platform (UMP) verwenden, aktualisieren Sie die Einwilligungsinformationen bei jedem App-Start, zeigen Sie bei Bedarf das Formular an und prüfen Sie vor Anzeigenanfragen `canRequestAds`. Siehe die Datenschutzhinweise für [Android](https://developers.google.com/admob/android/privacy) und [iOS](https://developers.google.com/admob/ios/privacy).

Initialisieren Sie Google Mobile Ads einmal beim App-Start. Rufen Sie unter Android `MobileAds.Initialize(context, listener)` mit einem Android-Kontext auf, unter iOS `MobileAds.SharedInstance.Start(OnReady)`. Implementieren Sie die jeweiligen Abschluss-Callbacks. Erstellen Sie die Seite mit `BannerAd` erst dann im UI-Thread, wenn die Initialisierung abgeschlossen ist und Anzeigenanfragen zulässig sind. Die Handler fordern Anzeigen an, sobald MAUI die nativen Views erstellt.

### Die gemeinsame MAUI-View

Verwenden Sie für `BannerAd` und alle Teile von `BannerAdHandler` denselben Namespace. Im XAML-Beispiel heißt er `AdDemo`. Definieren Sie zunächst die bindbare Eigenschaft für die Anzeigenblock-ID.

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

Als Nächstes erstellen wir einen leeren Handler für unsere View (plattformspezifische Implementierungen folgen gleich):

```cs
internal partial class BannerAdHandler { }
```

Und registrieren den Handler in `MauiProgram.cs`, direkt nach `.UseMauiApp()`:

```cs
builder
    .UseMauiApp<App>()
    .ConfigureMauiHandlers(handlers =>
        {
            handlers.AddHandler(typeof(BannerAd), typeof(BannerAdHandler));
        });
```

Mit der Grundstruktur ist es Zeit, die plattformspezifischen Handler zu implementieren. Diese kommen jeweils in die Ordner `Platforms/Android` und `Platforms/iOS`.

Verwenden Sie unter Android `Microsoft.Maui.Handlers` und `Android.Gms.Ads`. Das [Banner mit fester Größe](https://developers.google.com/admob/android/banner/fixed-size) misst 320 × 50 dp. Lassen Sie mindestens 320 dp nutzbare Breite frei und reservieren Sie 50 dp Höhe.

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

Verwenden Sie unter iOS `Microsoft.Maui.Handlers`, `Google.MobileAds` und `UIKit`. Das SDK liefert die Höhe des [verankerten adaptiven Banners](https://developers.google.com/admob/ios/banner) in Punkten. Dieses Beispiel geht von einem einzelnen Fenster mit der vollen Bildschirmbreite aus. Bei weniger Platz oder nach einer Drehung berechnen Sie die Größe anhand der verfügbaren Breite neu.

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

Ersetzen Sie in `MainPage.xaml` den Namespace `AdDemo` durch den von `BannerAd`. `OnPlatform` wählt den Google-Testanzeigenblock für ein [festes Android-Banner](https://developers.google.com/admob/android/test-ads) oder ein [adaptives iOS-Banner](https://developers.google.com/admob/ios/test-ads).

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

Diese Anzeigenblöcke fordern Testanzeigen an. Bleibt das Banner leer, prüfen Sie den vom SDK gemeldeten Ladefehler und den verfügbaren Platz.

### Weiterlesen

Der [Android-Handler von Plugin.AdMob im Commit `79b6a7f`](https://github.com/marius-bughiu/Plugin.AdMob/blob/79b6a7f7bdea25a8202422fdb7aee6b93921c19d/src/Plugin.AdMob/Platforms/Android/BannerAdHandler.cs) definiert eine eigene Methode `GetAdSize()`. Für `AdSize.Banner` gibt sie dieselbe feste Größe zurück wie in diesem Beispiel.
