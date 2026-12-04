---
title: "Why Flutter flashes white between two dark screens on Android, and how to remove it"
description: "Since Flutter 3.38, a programmatic push on Android runs FadeForwardsPageTransitionsBuilder, which paints ColorScheme.surface behind the outgoing page while it fades. In a light theme that is near-white, so a black splash screen flashes white for about 330 ms. Measured frame by frame on Flutter 3.44.8, with four fixes that keep the pixel black."
pubDate: 2026-12-04
tags:
  - "flutter"
  - "dart"
  - "android"
  - "navigation"
  - "material-3"
  - "theming"
---

**Short answer:** the white is your theme's `ColorScheme.surface`, painted by the page transition. Since Flutter 3.38, the default Android page transition is `PredictiveBackPageTransitionsBuilder`, and for any push that is not a back gesture it falls back to `FadeForwardsPageTransitionsBuilder`. That transition wraps the outgoing page in a `ColoredBox` filled with `ColorScheme.surface`, fades the old page out in the first 112 ms, then fades the new page in over the next 225 ms. With a light theme `surface` is near-white, so going from one black screen to another black screen passes through `#FEF7FF`. Fix it by passing `fallbackColor: Colors.black` to `PredictiveBackPageTransitionsBuilder` in your `PageTransitionsTheme`, by making `surface` black, or by using a route whose transition does not paint a background. All numbers below come from widget tests on Flutter 3.44.8 (stable, Dart 3.12.2); the relevant code is unchanged in the `3.50.1` tag.

The question comes from [a Stack Overflow post](https://stackoverflow.com/questions/80011316): a black splash screen rotates a box for two seconds, then calls `Navigator.pushReplacement` to a black home screen, and on Android a white frame flickers between them. On Linux it does not. Adding `backgroundColor: Colors.black` to the first `Scaffold` did not help. The accepted answer correctly blames the page transition and swaps in a custom `FadeTransition` builder, but it does not say what paints the white or why a black `Scaffold` cannot hide it, which matters if you want to keep the platform transition.

## The repro: black to black, white in the middle

Strip the question down to two black pages and a `pushReplacement`:

```dart
// Flutter 3.44.8, Dart 3.12.2
import 'package:flutter/material.dart';

void main() => runApp(MaterialApp(home: const Splash())); // default ThemeData(), light

class Splash extends StatefulWidget {
  const Splash({super.key});
  @override
  State<Splash> createState() => _SplashState();
}

class _SplashState extends State<Splash> with SingleTickerProviderStateMixin {
  late final AnimationController _c = AnimationController(
    vsync: this,
    duration: const Duration(seconds: 2),
  );

  @override
  void initState() {
    super.initState();
    _c.addStatusListener((status) {
      if (status == AnimationStatus.completed && mounted) {
        Navigator.of(context).pushReplacement(
          MaterialPageRoute<void>(builder: (_) => const Home()),
        );
      }
    });
    _c.forward();
  }

  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        backgroundColor: Colors.black,
        body: Center(
          child: RotationTransition(
            turns: _c,
            child: Container(width: 80, height: 40, color: Colors.amber),
          ),
        ),
      );
}

class Home extends StatelessWidget {
  const Home({super.key});
  @override
  Widget build(BuildContext context) =>
      const Scaffold(backgroundColor: Colors.black, body: Center(child: Text('home')));
}
```

Both pages are black edge to edge. On an Android device the screen still goes bright for a fraction of a second after the box stops spinning.

## What actually paints the white

`MaterialPageRoute` asks the theme's `PageTransitionsTheme` for a builder per platform. In Flutter 3.44.8 the defaults in `page_transitions_theme.dart` are:

```dart
// packages/flutter/lib/src/material/page_transitions_theme.dart, Flutter 3.44.8
static const Map<TargetPlatform, PageTransitionsBuilder> _defaultBuilders =
    <TargetPlatform, PageTransitionsBuilder>{
      TargetPlatform.android: PredictiveBackPageTransitionsBuilder(),
      TargetPlatform.iOS: CupertinoPageTransitionsBuilder(),
      TargetPlatform.macOS: CupertinoPageTransitionsBuilder(),
      TargetPlatform.windows: ZoomPageTransitionsBuilder(),
      TargetPlatform.linux: ZoomPageTransitionsBuilder(),
    };
```

Android moved from `ZoomPageTransitionsBuilder` to `PredictiveBackPageTransitionsBuilder` in [flutter/flutter#173860](https://github.com/flutter/flutter/pull/173860) ("Reland predictive back route transitions by default"), which first shipped in Flutter 3.38.0. That is why apps that looked fine on 3.35 started flashing after an upgrade, and why the asker saw nothing on Linux, which still uses the zoom transition.

`PredictiveBackPageTransitionsBuilder` only runs the predictive back animation when `route.popGestureInProgress` is true. Every other navigation, including any `push` or `pushReplacement` from code, takes this branch:

```dart
// packages/flutter/lib/src/material/predictive_back_page_transitions_builder.dart, Flutter 3.44.8
return FadeForwardsPageTransitionsBuilder(
  backgroundColor: fallbackColor,
).buildTransitions(route, context, animation, secondaryAnimation, child);
```

`FadeForwardsPageTransitionsBuilder` is the Material 3 "Android U" style transition: the new page slides in a quarter of the screen from the right while fading in, and the old page slides left while fading out. The part that matters is how it handles the outgoing page:

```dart
// FadeForwardsPageTransitionsBuilder._delegatedTransition, Flutter 3.44.8 (trimmed)
static final Animatable<double> _fadeInTransition = Tween<double>(begin: 0.0, end: 1.0)
    .chain(CurveTween(curve: const Interval(0.0, 0.75)));
static final Animatable<double> _fadeOutTransition = Tween<double>(begin: 1.0, end: 0.0)
    .chain(CurveTween(curve: const Interval(0.0, 0.25)));

// ...
return ColoredBox(
  color: secondaryAnimation.isAnimating
      ? backgroundColor ?? ColorScheme.of(context).surface
      : Colors.transparent,
  child: builder, // the old page, fading out
);
```

While the next route animates in, the old route is wrapped in a `ColoredBox` of `ColorScheme.surface`, and the old page fades to transparent in the first 25% of the 450 ms duration (`kTransitionMilliseconds = 450`). The new page needs 75% of the duration to become opaque. Between those two curves, the only fully opaque thing on screen is the `ColoredBox`. The doc comment on `backgroundColor` even says it exists to "avoid a black background between two page[s]", which is exactly the wrong default for a dark app on a light theme.

That also explains why the asker's fixes did nothing. `Scaffold.backgroundColor` colors the page, and the page is the thing being faded out. The `Container(color: Colors.black, child: MyApp())` wrapper around the second page is inside the incoming route, which is still mostly transparent during the bright frames. No color you put inside either page covers the `ColoredBox` that sits between them.

## Measuring the flash frame by frame

To confirm this is the whole story, the following widget test pushes from one black page to another and reads the color of one pixel at the left edge, which is black on both pages, every 16 ms. It forces the platform with `debugDefaultTargetPlatformOverride` so the same transition logic as on a phone runs in `flutter test`. It renders through the framework's test binding, so it measures what Flutter paints, not what a specific Android device composites.

```dart
// test/flash_test.dart -- Flutter 3.44.8, Dart 3.12.2, run with: flutter test
import 'dart:ui' as ui;

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter_test/flutter_test.dart';

final navKey = GlobalKey<NavigatorState>();
final boundaryKey = GlobalKey();

class BlackPage extends StatelessWidget {
  const BlackPage({super.key, required this.label});
  final String label;
  @override
  Widget build(BuildContext context) => Scaffold(
        backgroundColor: Colors.black,
        body: Center(
          child: Container(width: 80, height: 40, color: Colors.amber, child: Text(label)),
        ),
      );
}

Future<void> measure(
  WidgetTester tester, {
  required TargetPlatform platform,
  ThemeData? theme,
  Route<void> Function()? route,
}) async {
  debugDefaultTargetPlatformOverride = platform;
  await tester.binding.setSurfaceSize(const Size(400, 800));
  await tester.pumpWidget(RepaintBoundary(
    key: boundaryKey,
    child: MaterialApp(
      navigatorKey: navKey,
      theme: theme,
      home: const BlackPage(label: 'splash'),
    ),
  ));
  navKey.currentState!.pushReplacement(route?.call() ??
      MaterialPageRoute<void>(builder: (_) => const BlackPage(label: 'home')));

  for (var ms = 0; ms <= 600; ms += 16) {
    await tester.pump(ms == 0 ? Duration.zero : const Duration(milliseconds: 16));
    final boundary =
        boundaryKey.currentContext!.findRenderObject()! as RenderRepaintBoundary;
    final ui.Image img = (await tester.runAsync(() => boundary.toImage()))!;
    final ByteData data = (await tester.runAsync<ByteData?>(
        () => img.toByteData(format: ui.ImageByteFormat.rawRgba)))!;
    final o = (400 * img.width + 20) * 4; // pixel (20, 400)
    final hex = [0, 1, 2]
        .map((i) => data.getUint8(o + i).toRadixString(16).padLeft(2, '0'))
        .join();
    print('t=${ms}ms #$hex');
    img.dispose();
  }
  debugDefaultTargetPlatformOverride = null;
}

void main() {
  testWidgets('android, default light theme', (t) async {
    await measure(t, platform: TargetPlatform.android);
  });
}
```

`RenderRepaintBoundary` needs the explicit `package:flutter/rendering.dart` import in 3.44.8; `material.dart` alone does not bring it into scope.

Here is the Android run with the default `ThemeData()`:

| time after push | pixel color |
| --- | --- |
| 0 ms | `#000000` |
| 32 ms | `#484648` |
| 64 ms | `#8f8b90` |
| 96 ms | `#d8d2d9` |
| **112 ms** | **`#fcf5fd`** |
| 128 ms | `#9c989d` |
| 192 ms | `#6d6a6d` |
| 256 ms | `#3d3b3d` |
| 320 ms | `#0c0c0c` |
| 336 ms onwards | `#000000` |

The shape matches the code exactly. For the first 112 ms the black page fades out over the surface color, peaking at `#fcf5fd` right where the fade-out interval ends (0.25 x 450 ms = 112.5 ms; the default Material 3 light `surface` is `#FEF7FF`, and the old page is still about 0.4% opaque in that frame). The jump down at 128 ms is the incoming page, already about 38% opaque by then, taking over. From 112 to 336 ms the new black page fades in over the surface. Roughly a third of a second of gray-to-white on a screen that should never leave black is what reads as a "flicker" on a phone.

The same harness, with only the platform or theme changed, gives this brightest frame per scenario:

| scenario | brightest pixel during the transition |
| --- | --- |
| Android, default `ThemeData()` (light) | `#fcf5fd` at 112 ms |
| Android, `ColorScheme.fromSeed(seedColor: Colors.black)`, light (the asker's theme) | `#fdf6f6` at 112 ms |
| Android, `themeMode: ThemeMode.dark` with a default dark theme | `#131117` at 112 ms |
| Linux (`ZoomPageTransitionsBuilder`) | `#010101` at 64 ms |
| iOS (`CupertinoPageTransitionsBuilder`) | `#000000` throughout |
| Android, `PredictiveBackPageTransitionsBuilder(fallbackColor: Colors.black)` | `#000000` throughout |
| Android, `colorScheme` with `surface: Colors.black` | `#000000` throughout |
| Android, `PageRouteBuilder` with a plain `FadeTransition` | `#000000` throughout |
| Android, `MaterialPageRoute` subclass with `transitionDuration` of zero | `#000000` throughout |

Two things stand out. Seeding the scheme from black does not help, because `fromSeed` still produces a light `surface` for `Brightness.light`. And a dark theme does not quite fix it either: Material 3's dark `surface` is `#141218`, not black, so a pure black app still dips to a dark purple-gray, which is visible on an OLED screen.

## Fix 1: give the Android transition a fallback color

If you want to keep the platform transition (and the predictive back animation on a back swipe), tell it what to paint behind the outgoing page:

```dart
// Flutter 3.44.8
MaterialApp(
  theme: ThemeData(
    pageTransitionsTheme: const PageTransitionsTheme(
      builders: <TargetPlatform, PageTransitionsBuilder>{
        TargetPlatform.android:
            PredictiveBackPageTransitionsBuilder(fallbackColor: Colors.black),
        TargetPlatform.iOS: CupertinoPageTransitionsBuilder(),
      },
    ),
  ),
  home: const Splash(),
);
```

Two details. First, passing a `builders` map replaces the defaults, it does not merge with them, so list every platform whose transition you care about; a platform missing from the map gets `CupertinoPageTransitionsBuilder` on iOS and `ZoomPageTransitionsBuilder` everywhere else (including macOS, which would otherwise default to Cupertino). Second, `fallbackColor` only affects programmatic navigation. During an actual predictive back swipe the shared-element transition runs instead and does not use it.

If you prefer the fade-forwards look on every Android version without predictive back, use `FadeForwardsPageTransitionsBuilder(backgroundColor: Colors.black)` instead; it is the same code path.

## Fix 2: make `surface` match your app

If the whole app is dark, the better fix is a color scheme that says so. Everything that defaults to `surface` (dialogs, bottom sheets, cards, menus, this transition) will then agree with your screens:

```dart
// Flutter 3.44.8
final scheme = ColorScheme.fromSeed(
  seedColor: Colors.deepPurple,
  brightness: Brightness.dark,
).copyWith(surface: Colors.black);

MaterialApp(theme: ThemeData(colorScheme: scheme), home: const Splash());
```

Only the `copyWith(surface: Colors.black)` part removes the flash for a pure black app; `brightness: Brightness.dark` alone leaves the `#131117` dip from the table above. If only the splash is black and the rest of the app is light, do not do this; use Fix 1 or Fix 3 for that one navigation instead.

## Fix 3: use a route that does not paint a background

For a splash-to-home handoff you usually want a cross-fade or no animation at all, and only for that one push. A `PageRouteBuilder` with a `FadeTransition` paints nothing behind the pages, so black fades to black:

```dart
// Flutter 3.44.8
Navigator.of(context).pushReplacement(
  PageRouteBuilder<void>(
    transitionDuration: const Duration(milliseconds: 300),
    pageBuilder: (_, __, ___) => const Home(),
    transitionsBuilder: (_, animation, __, child) =>
        FadeTransition(opacity: animation, child: child),
  ),
);
```

Or skip the animation by overriding the duration on a `MaterialPageRoute` subclass:

```dart
// Flutter 3.44.8
class InstantRoute<T> extends MaterialPageRoute<T> {
  InstantRoute({required super.builder});

  @override
  Duration get transitionDuration => Duration.zero;
}
```

Both stayed at `#000000` for every frame in the measurement. This is the scope the accepted answer on Stack Overflow uses, but applied per route rather than replacing the Android builder for the whole app.

## Gotchas and related mistakes in the original code

- **Do not nest a second `MaterialApp`.** The asker's second page was `Container(color: Colors.black, child: MyApp())`, where `MyApp` builds its own `MaterialApp`. That gives the home screen a second `Navigator`, a second theme, and a second `MediaQuery` root, and back navigation will not leave it the way you expect. Build one `MaterialApp` at the top and push plain pages.
- **Use `addStatusListener` for "animation finished".** The question checks `_controller.isCompleted` inside `addListener`, which runs on every tick. `addStatusListener` with `AnimationStatus.completed` states the intent directly, and the `mounted` check protects against the widget being gone by the time the animation ends. If the navigation happens after an `await`, the rules in [using BuildContext safely after an await](/2026/06/how-to-use-buildcontext-safely-after-an-await-in-flutter/) apply.
- **The app launch is a different flash.** A white frame before your first Flutter frame comes from the Android `LaunchTheme` / `NormalTheme` window background in `android/app/src/main/res/values/styles.xml`, not from a page transition. The fixes above do nothing for it.
- **Custom page builders after 3.47.** If you write your own `PageTransitionsBuilder` for Fix 1 or Fix 3, note that the builders moved into the widgets layer in later releases; see [the page transition builders reorganization](/2026/10/migrate-custom-page-transitions-after-the-flutter-page-transition-builders-reorganization/).
- **go_router users** set the transition per route through `pageBuilder`. A `CustomTransitionPage` with a `FadeTransition` is the go_router version of Fix 3, and [the go_router page transition guide](/2026/11/fix-go-router-routes-lose-page-transition-notransitionpage-material-ui/) covers why a page from the wrong library can silently ignore your `PageTransitionsTheme`.

This is the same class of bug as [a FilterChip that flashes a color you never set](/2026/11/why-does-flutter-filterchip-flash-a-color-when-selected/): a Material 3 animation interpolates through a `ColorScheme` role that your theme left at its default. When something flashes a color you did not ask for, look for the `ColorScheme` role the animation starts from or paints behind.

## Sources

- [Stack Overflow: White flicker after animation](https://stackoverflow.com/questions/80011316)
- [`FadeForwardsPageTransitionsBuilder` API docs](https://api.flutter.dev/flutter/material/FadeForwardsPageTransitionsBuilder-class.html)
- [`PredictiveBackPageTransitionsBuilder.fallbackColor` API docs](https://api.flutter.dev/flutter/material/PredictiveBackPageTransitionsBuilder/fallbackColor.html)
- [`PageTransitionsTheme` API docs](https://api.flutter.dev/flutter/material/PageTransitionsTheme-class.html)
- [flutter/flutter#173860: Reland predictive back route transitions by default](https://github.com/flutter/flutter/pull/173860)
- [`page_transitions_theme.dart` at the 3.50.1 tag](https://github.com/flutter/flutter/blob/3.50.1/packages/flutter/lib/src/material/page_transitions_theme.dart)
