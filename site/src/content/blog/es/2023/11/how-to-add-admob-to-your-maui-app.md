---
title: "Cómo añadir AdMob a tu app de MAUI"
description: "El ejemplo de .NET 8 MAUI de 2023 usa handlers de AdMob para un banner fijo en Android y uno adaptable en iOS, con los ID de prueba públicos de Google."
pubDate: 2023-11-17
updatedDate: 2026-12-27
tags:
  - "maui"
  - "dotnet"
  - "dotnet-8"
lang: "es"
translationOf: "2023/11/how-to-add-admob-to-your-maui-app"
translatedBy: "claude"
translationDate: 2026-05-01
---

**Este tutorial de noviembre de 2023 explica cómo escribir tu propio handler de banners de AdMob en .NET 8 MAUI.** Para .NET 10 u 11, consulta la [guía actual de monetización de apps MAUI con Plugin.AdMob (en inglés)](/2026/07/monetize-a-net-maui-app-with-admob-banner-interstitial-rewarded/).

El proyecto original usaba `Xamarin.GooglePlayServices.Ads.Lite` en Android y `Xamarin.Google.iOS.MobileAds` en iOS. Un conflicto entre los bindings de Android podía producir este error.

```plaintext
Type androidx.collection.LongSparseArrayKt$keyIterator$1 is defined multiple times.
```

En 2023 se sugería fijar `Xamarin.AndroidX.Collection.Ktx` en la versión `1.3.0.1` para Android. En iOS, por separado, se usaba `Xamarin.Build.Download` en la versión `0.11.4`. Revisa las dependencias de tus bindings antes de reutilizar esas versiones.

### Antes de crear el banner

AdMob requiere un **ID de aplicación** (`~`) por plataforma. El **ID de bloque de anuncios** (`/`) identifica el espacio del banner en XAML. Los cuatro ID que aparecen aquí son ejemplos públicos de Google.

Coloca este elemento dentro de `<application>` en `Platforms/Android/AndroidManifest.xml` ([configuración de Android](https://developers.google.com/admob/android/quick-start)).

```xml
<meta-data xmlns:android="http://schemas.android.com/apk/res/android"
    android:name="com.google.android.gms.ads.APPLICATION_ID"
    android:value="ca-app-pub-3940256099942544~3347511713" />
```

Añade la clave y su valor al diccionario principal de `Platforms/iOS/Info.plist`. Consulta también la [configuración de iOS](https://developers.google.com/admob/ios/quick-start) para incluir `SKAdNetworkItems`.

```xml
<dict>
    <key>GADApplicationIdentifier</key>
    <string>ca-app-pub-3940256099942544~1458002511</string>
</dict>
```

El SDK puede precargar anuncios al inicializarse. Antes, cumple los requisitos de privacidad aplicables, obtén el consentimiento que corresponda y configura los parámetros necesarios de las solicitudes. Si usas User Messaging Platform (UMP) de Google, actualiza la información de consentimiento en cada inicio, muestra el formulario si hace falta y comprueba `canRequestAds` antes de solicitar anuncios. Consulta las guías de privacidad para [Android](https://developers.google.com/admob/android/privacy) e [iOS](https://developers.google.com/admob/ios/privacy).

Inicializa Google Mobile Ads una sola vez al arrancar la app. En Android llama a `MobileAds.Initialize(context, listener)` con un contexto de Android. En iOS usa `MobileAds.SharedInstance.Start(OnReady)`. Implementa los callbacks de finalización. Crea la página que contiene `BannerAd` en el hilo de la interfaz solo cuando haya terminado la inicialización y se puedan solicitar anuncios. Los handlers los solicitan en cuanto MAUI crea las vistas nativas.

### La vista compartida de MAUI

Usa el mismo espacio de nombres para `BannerAd` y todas las partes de `BannerAdHandler`. En el XAML de este ejemplo se llama `AdDemo`. Empieza por definir la propiedad enlazable para el ID del bloque de anuncios.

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

A continuación, queremos crear un handler vacío para nuestra vista (un poco más adelante proporcionaremos implementaciones específicas por plataforma para esto):

```cs
internal partial class BannerAdHandler { }
```

Y registramos el handler en tu `MauiProgram.cs`, justo después de `.UseMauiApp()`:

```cs
builder
    .UseMauiApp<App>()
    .ConfigureMauiHandlers(handlers =>
        {
            handlers.AddHandler(typeof(BannerAd), typeof(BannerAdHandler));
        });
```

Con todo configurado, es momento de trabajar en los handlers específicos por plataforma. Estos van en las carpetas `Platforms/Android` y `Platforms/iOS`, respectivamente.

En Android usa `Microsoft.Maui.Handlers` y `Android.Gms.Ads`. El [banner fijo](https://developers.google.com/admob/android/banner/fixed-size) mide 320 × 50 dp. Deja al menos 320 dp de ancho útil y reserva 50 dp de alto.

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

En iOS usa `Microsoft.Maui.Handlers`, `Google.MobileAds` y `UIKit`. El SDK devuelve la altura en puntos del [banner adaptable anclado](https://developers.google.com/admob/ios/banner). Este ejemplo supone que hay una sola ventana y que se puede usar todo el ancho de la pantalla. Si el espacio es menor o cambia la orientación, vuelve a calcular el tamaño con el ancho disponible.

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

En `MainPage.xaml`, sustituye `AdDemo` por el espacio de nombres de `BannerAd`. `OnPlatform` elige el bloque de prueba de Google para un [banner fijo en Android](https://developers.google.com/admob/android/test-ads) o un [banner adaptable en iOS](https://developers.google.com/admob/ios/test-ads).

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

Estos bloques solicitan anuncios de prueba. Si el banner queda en blanco, revisa el error de carga del SDK y el espacio disponible.

### Lectura recomendada

El [handler de Android de Plugin.AdMob en `79b6a7f`](https://github.com/marius-bughiu/Plugin.AdMob/blob/79b6a7f7bdea25a8202422fdb7aee6b93921c19d/src/Plugin.AdMob/Platforms/Android/BannerAdHandler.cs) define su propio método `GetAdSize()`. El caso `AdSize.Banner` devuelve el mismo tamaño fijo que usamos aquí.
