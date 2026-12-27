---
title: "Como adicionar o AdMob ao seu app MAUI"
description: "O exemplo de .NET 8 MAUI de 2023 usa handlers do AdMob para um banner fixo no Android e um adaptativo no iOS, com os IDs de teste públicos do Google."
pubDate: 2023-11-17
updatedDate: 2026-12-27
tags:
  - "maui"
  - "dotnet"
  - "dotnet-8"
lang: "pt-br"
translationOf: "2023/11/how-to-add-admob-to-your-maui-app"
translatedBy: "claude"
translationDate: 2026-05-01
---

**Este tutorial de novembro de 2023 mostra como criar seu próprio handler de banners do AdMob no .NET 8 MAUI.** Para .NET 10 ou 11, consulte o [guia atual de monetização de apps MAUI com o Plugin.AdMob (em inglês)](/2026/07/monetize-a-net-maui-app-with-admob-banner-interstitial-rewarded/).

O projeto original usava `Xamarin.GooglePlayServices.Ads.Lite` no Android e `Xamarin.Google.iOS.MobileAds` no iOS. Um conflito entre os bindings do Android podia causar este erro.

```plaintext
Type androidx.collection.LongSparseArrayKt$keyIterator$1 is defined multiple times.
```

Em 2023, a solução sugerida para Android era fixar `Xamarin.AndroidX.Collection.Ktx` na versão `1.3.0.1`. No iOS, a solução era outra e usava `Xamarin.Build.Download` na versão `0.11.4`. Confira as dependências dos seus bindings antes de reutilizar essas versões.

### Antes de criar o banner

O AdMob exige um **ID do app** (`~`) por plataforma. O **ID do bloco de anúncios** (`/`) identifica o espaço do banner no XAML. Os quatro IDs abaixo são exemplos públicos do Google.

Insira este elemento dentro de `<application>` em `Platforms/Android/AndroidManifest.xml` ([configuração do Android](https://developers.google.com/admob/android/quick-start)).

```xml
<meta-data xmlns:android="http://schemas.android.com/apk/res/android"
    android:name="com.google.android.gms.ads.APPLICATION_ID"
    android:value="ca-app-pub-3940256099942544~3347511713" />
```

Adicione a chave e o valor ao dicionário principal de `Platforms/iOS/Info.plist`. Consulte também a [configuração do iOS](https://developers.google.com/admob/ios/quick-start) para incluir `SKAdNetworkItems`.

```xml
<dict>
    <key>GADApplicationIdentifier</key>
    <string>ca-app-pub-3940256099942544~1458002511</string>
</dict>
```

O SDK pode pré-carregar anúncios durante a inicialização. Antes disso, atenda aos requisitos de privacidade aplicáveis, obtenha o consentimento exigido e configure os parâmetros necessários das solicitações. Se usar a User Messaging Platform (UMP) do Google, atualize as informações de consentimento a cada abertura do app, exiba o formulário quando necessário e verifique `canRequestAds` antes de solicitar anúncios. Consulte os guias de privacidade para [Android](https://developers.google.com/admob/android/privacy) e [iOS](https://developers.google.com/admob/ios/privacy).

Inicialize o Google Mobile Ads uma única vez ao iniciar o app. No Android, chame `MobileAds.Initialize(context, listener)` com um contexto do Android. No iOS, use `MobileAds.SharedInstance.Start(OnReady)`. Implemente os callbacks de conclusão. Crie a página que contém `BannerAd` na thread da interface somente após o término da inicialização e quando for permitido solicitar anúncios. Os handlers fazem a solicitação assim que o MAUI cria as views nativas.

### A view compartilhada do MAUI

Use o mesmo namespace para `BannerAd` e todas as partes de `BannerAdHandler`. O XAML deste exemplo usa `AdDemo`. Comece pela propriedade vinculável que armazena o ID do bloco de anúncios.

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

Em seguida, criamos um handler vazio para a view (mais adiante forneceremos implementações específicas por plataforma para isso):

```cs
internal partial class BannerAdHandler { }
```

E registramos o handler no `MauiProgram.cs`, logo após `.UseMauiApp()`:

```cs
builder
    .UseMauiApp<App>()
    .ConfigureMauiHandlers(handlers =>
        {
            handlers.AddHandler(typeof(BannerAd), typeof(BannerAdHandler));
        });
```

Com tudo configurado, é hora de trabalhar nos handlers específicos por plataforma. Eles vão para as pastas `Platforms/Android` e `Platforms/iOS`, respectivamente.

No Android, use `Microsoft.Maui.Handlers` e `Android.Gms.Ads`. O [banner fixo](https://developers.google.com/admob/android/banner/fixed-size) mede 320 × 50 dp. Deixe pelo menos 320 dp de largura útil e reserve 50 dp de altura.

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

No iOS, use `Microsoft.Maui.Handlers`, `Google.MobileAds` e `UIKit`. O SDK fornece a altura em pontos do [banner adaptativo ancorado](https://developers.google.com/admob/ios/banner). Este exemplo pressupõe uma única janela com toda a largura da tela disponível. Se o espaço for menor ou a orientação mudar, recalcule o tamanho com a largura disponível.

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

Em `MainPage.xaml`, substitua `AdDemo` pelo namespace de `BannerAd`. `OnPlatform` seleciona o bloco de teste do Google para um [banner fixo no Android](https://developers.google.com/admob/android/test-ads) ou um [banner adaptativo no iOS](https://developers.google.com/admob/ios/test-ads).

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

Esses blocos solicitam anúncios de teste. Se o banner ficar em branco, confira o erro de carregamento do SDK e o espaço disponível.

### Leia em seguida

O [handler do Plugin.AdMob para Android em `79b6a7f`](https://github.com/marius-bughiu/Plugin.AdMob/blob/79b6a7f7bdea25a8202422fdb7aee6b93921c19d/src/Plugin.AdMob/Platforms/Android/BannerAdHandler.cs) define seu próprio método `GetAdSize()`. O caso `AdSize.Banner` retorna o mesmo tamanho fixo usado aqui.
