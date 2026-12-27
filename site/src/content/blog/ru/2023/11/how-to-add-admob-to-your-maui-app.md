---
title: "Как добавить AdMob в ваше приложение на MAUI"
description: "Баннеры AdMob в .NET 8 MAUI с тестовыми ID Google. На Android размер фиксированный, на iOS — адаптивный."
pubDate: 2023-11-17
updatedDate: 2026-12-27
tags:
  - "maui"
  - "dotnet"
  - "dotnet-8"
lang: "ru"
translationOf: "2023/11/how-to-add-admob-to-your-maui-app"
translatedBy: "claude"
translationDate: 2026-05-01
---

**Пример для .NET 8 от ноября 2023 года.** Для .NET 10 и 11 см. [руководство по монетизации с Plugin.AdMob (на английском)](/2026/07/monetize-a-net-maui-app-with-admob-banner-interstitial-rewarded/).

В исходном проекте для обработчиков баннеров использовались `Xamarin.GooglePlayServices.Ads.Lite` для Android и `Xamarin.Google.iOS.MobileAds` для iOS. Конфликт библиотек привязок для Android мог привести к такой ошибке.

```plaintext
Type androidx.collection.LongSparseArrayKt$keyIterator$1 is defined multiple times.
```

В 2023 году для решения этой проблемы на Android предлагалось зафиксировать версию `Xamarin.AndroidX.Collection.Ktx` на `1.3.0.1`. Для iOS была отдельная рекомендация использовать `Xamarin.Build.Download` версии `0.11.4`. Прежде чем использовать эти версии, проверьте зависимости библиотек привязок в своём проекте.

### Перед созданием баннера

Для каждой платформы AdMob требует отдельный **идентификатор приложения** (`~`). **Идентификатор рекламного блока** (`/`) указывает место размещения баннера в XAML. Все четыре идентификатора ниже взяты из открытых примеров Google.

Вставьте этот элемент внутрь существующего элемента `<application>` в `Platforms/Android/AndroidManifest.xml` ([настройка Android](https://developers.google.com/admob/android/quick-start)).

```xml
<meta-data xmlns:android="http://schemas.android.com/apk/res/android"
    android:name="com.google.android.gms.ads.APPLICATION_ID"
    android:value="ca-app-pub-3940256099942544~3347511713" />
```

Добавьте ключ и значение в существующий словарь верхнего уровня в `Platforms/iOS/Info.plist`. В [инструкции для iOS](https://developers.google.com/admob/ios/quick-start) также описана настройка `SKAdNetworkItems`.

```xml
<dict>
    <key>GADApplicationIdentifier</key>
    <string>ca-app-pub-3940256099942544~1458002511</string>
</dict>
```

SDK может начать загрузку рекламы уже во время инициализации. Заранее выполните применимые требования к конфиденциальности, получите необходимое согласие и задайте нужные параметры запросов. Если вы используете User Messaging Platform (UMP) от Google, обновляйте сведения о согласии при каждом запуске, при необходимости показывайте форму и проверяйте `canRequestAds` перед запросом рекламы. Подробнее об этом в руководствах для [Android](https://developers.google.com/admob/android/privacy) и [iOS](https://developers.google.com/admob/ios/privacy).

Инициализируйте Google Mobile Ads один раз при запуске приложения. На Android вызовите `MobileAds.Initialize(context, listener)`, передав контекст Android, а на iOS вызовите `MobileAds.SharedInstance.Start(OnReady)`. Реализуйте обработчики завершения инициализации для обеих платформ. Создавайте страницу с `BannerAd` в потоке интерфейса только после завершения инициализации и при условии, что запросы рекламы разрешены. Обработчики запрашивают рекламу сразу при создании нативных представлений в MAUI.

### Общее представление MAUI

Используйте одно пространство имён для `BannerAd` и всех частей `BannerAdHandler`. В примере XAML оно называется `AdDemo`. Сначала определим привязываемое свойство для идентификатора рекламного блока.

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

Затем нам нужно создать пустой обработчик для нашей view (платформенно-специфичные реализации мы предоставим чуть позже):

```cs
internal partial class BannerAdHandler { }
```

И зарегистрировать обработчик в `MauiProgram.cs`, сразу после `.UseMauiApp()`:

```cs
builder
    .UseMauiApp<App>()
    .ConfigureMauiHandlers(handlers =>
        {
            handlers.AddHandler(typeof(BannerAd), typeof(BannerAdHandler));
        });
```

Когда всё настроено, пора заняться платформенно-специфичными обработчиками. Они помещаются в папки `Platforms/Android` и `Platforms/iOS` соответственно.

На Android используйте `Microsoft.Maui.Handlers` и `Android.Gms.Ads`. Размер [фиксированного баннера](https://developers.google.com/admob/android/banner/fixed-size) составляет 320 × 50 dp. Оставьте не менее 320 dp по ширине без учёта отступов и выделите 50 dp по высоте.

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

На iOS используйте `Microsoft.Maui.Handlers`, `Google.MobileAds` и `UIKit`. Высоту [закреплённого адаптивного баннера](https://developers.google.com/admob/ios/banner) в пунктах возвращает SDK. Пример рассчитан на одно окно во всю ширину экрана. Если места меньше или экран повернули, пересчитайте размер с учётом доступной ширины.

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

В `MainPage.xaml` замените `AdDemo` пространством имён `BannerAd`. `OnPlatform` выбирает тестовый блок Google для [фиксированного баннера на Android](https://developers.google.com/admob/android/test-ads) или [адаптивного баннера на iOS](https://developers.google.com/admob/ios/test-ads).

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

Эти блоки запрашивают тестовую рекламу. Если баннер остаётся пустым, проверьте сообщение SDK об ошибке загрузки и убедитесь, что для баннера достаточно места.

### Что почитать дальше

В [обработчике Plugin.AdMob для Android в коммите `79b6a7f`](https://github.com/marius-bughiu/Plugin.AdMob/blob/79b6a7f7bdea25a8202422fdb7aee6b93921c19d/src/Plugin.AdMob/Platforms/Android/BannerAdHandler.cs) определён собственный метод `GetAdSize()`. Для `AdSize.Banner` он возвращает тот же фиксированный размер, что и в этом примере.
