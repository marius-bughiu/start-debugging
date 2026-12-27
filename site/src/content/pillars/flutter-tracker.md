---
title: "The Flutter & Dart tracker"
description: "Flutter and Dart in one place: jank profiling, isolates, state management, CI matrices, platform channels, and the 3.x release cycle."
tagline: "One bookmark for everything Flutter and Dart on this site."
pubDate: 2026-05-10
updatedDate: 2026-12-27
indexTags:
  - "flutter"
  - "dart"
---

This pillar collects posts about **Flutter and Dart** — the 3.x release cycle, Dart isolates, platform channels, state-management migrations, jank profiling, CI workflows, and exception fixes.

## What to read first

Start with [profiling jank with DevTools](/2026/05/how-to-profile-jank-in-a-flutter-app-with-devtools/) and [writing a Dart isolate for CPU-bound work](/2026/05/how-to-write-a-dart-isolate-for-cpu-bound-work/), then [catch escaping async errors](/2026/10/how-to-catch-uncaught-async-errors-in-flutter-with-runzonedguarded-and-platformdispatcher/) with `PlatformDispatcher.instance.onError`. For state management, [Provider vs Riverpod vs Bloc](/2026/06/provider-vs-riverpod-vs-bloc-for-flutter-state-management-in-2026/) settles the choice, then [provider to Riverpod](/2026/06/migrate-from-provider-to-riverpod-in-flutter/) walks the common migration; if you're already on it, [Riverpod 2.x to 3.0](/2026/07/migrate-from-riverpod-2-x-to-riverpod-3-0-in-flutter/) covers the new major. For routing, [go-router vs auto_route vs Navigator 2.0](/2026/07/go-router-vs-auto-route-vs-navigator-2-0-in-flutter/) settles the stack, [StatefulShellRoute's currentIndex](/2026/10/how-to-keep-the-navigationbar-selected-tab-in-sync-with-the-current-route-in-go-router/) keeps the NavigationBar in sync, and [cold-start deep links](/2026/11/fix-go-router-deep-link-cold-start-app-links-getinitiallink-null/) need app_links 7 on iOS.

[Flutter 3.50](/2026/11/flutter-3-50-wasm-on-safari-and-firefox-and-web-content-hash/) opens the Wasm build to Safari and Firefox ([3.50.4](/2026/12/flutter-3-50-4-debug-services-reject-cross-origin-requests-with-403/) blocks cross-origin debug requests), and [Dart 3.14's `dart migrate`](/2026/11/dart-3-14-dart-migrate-upgrades-your-package-language-version/) raises language versions stepwise. [Flutter 3.44 splitting Material and Cupertino out of the SDK](/2026/05/flutter-3-44-material-cupertino-packages-swiftpm-default/) is the packaging change; [moving imports to material_ui and cupertino_ui](/2026/09/migrate-flutter-material-and-cupertino-imports-to-standalone-packages/) is the migration, and [the undefined `awaitNotRequired` error](/2026/10/fix-undefined-name-awaitnotrequired-material-ui-cupertino-ui-flutter-3-44/) is the lockfile snag; on iOS, [CocoaPods to Swift Package Manager](/2026/10/migrate-a-flutter-ios-app-from-cocoapods-to-swift-package-manager/) is the matching migration, now that [CocoaPods trunk is read-only](/2026/12/cocoapods-trunk-goes-read-only-today-what-flutter-ios-builds-still-get/). `dart fix` won't finish [Color.withOpacity to withValues](/2026/10/migrate-a-flutter-app-from-color-withopacity-to-color-withvalues/) and [WidgetsBindingObserver to AppLifecycleListener](/2026/10/migrate-a-flutter-app-from-widgetsbindingobserver-to-applifecyclelistener/). On Android, [moving to AGP 9 with built-in Kotlin](/2026/09/migrate-a-flutter-android-project-to-agp-9-with-built-in-kotlin/) is the toolchain move; [the white flash between dark screens](/2026/12/why-flutter-flashes-white-between-dark-screens-on-android/) is the default transition, and [a 130 MB `FULL`-symbols bundle](/2026/12/why-is-my-flutter-app-bundle-over-100-mb-with-debugsymbollevel-full/) is symbols, not download size.

## What's on this page

The list below auto-collects posts tagged with any of: `flutter`, `dart`. Newest first.
