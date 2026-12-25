---
title: "Dart 3.14.5 Hardens pub, but Your shelf_static Server Needs Its Own Upgrade"
description: "Dart 3.14.5 stops dart pub from extracting symlinks and tightens archive path checks. The shelf_static path traversal fix it lists only reaches your server through shelf_static 1.2.1, so check your pubspec.lock."
pubDate: 2026-12-25
tags:
  - "dart"
  - "flutter"
  - "security"
  - "pub"
---

Dart 3.14.5 came out on December 22, 2026 with three entries in the [stable CHANGELOG](https://github.com/dart-lang/sdk/blob/stable/CHANGELOG.md), all of them security hardening. One is easy to misread: it lists a path traversal fix for `shelf_static`, but upgrading the SDK does not change the `shelf_static` version your own server resolves from pub.dev.

## An encoded slash walks out of the web root

The bug, fixed in [dart-lang/shelf#561](https://github.com/dart-lang/shelf/pull/561), affects handlers created with `serveFilesOutsidePath: true`. That flag exists so symlinks inside the root can point elsewhere. It also skipped the containment check, and because `%2F` is decoded only after the URL is split into segments, a request could smuggle in a whole path.

This is an ordinary static server:

```dart
import 'package:shelf/shelf_io.dart' as io;
import 'package:shelf_static/shelf_static.dart';

Future<void> main() async {
  final handler = createStaticHandler(
    'public',
    serveFilesOutsidePath: true,
  );
  await io.serve(handler, 'localhost', 8080);
}
```

I put a `secret.txt` next to `public/` and requested it from a local script on macOS with Dart 3.12.2, changing only the package version:

| Request | shelf_static 1.2.0 | shelf_static 1.2.1 |
| --- | --- | --- |
| `/index.html` | 200 | 200 |
| `/..%2Fsecret.txt` | 200 | 404 |
| `/%2F<absolute path to secret.txt>` | 200 | 404 |

The SDK was the same in both runs, so the package version is what matters. `shelf_packages_handler` turns the flag on internally, so it was exposed too; its fix is in 3.0.3. Both fixed versions require Dart 3.9 or later.

```bash
dart pub upgrade shelf_static shelf_packages_handler
dart pub deps | grep -E "shelf_static|shelf_packages_handler"
```

Name only the packages you actually depend on, then redeploy. If you do not need links that leave the root, drop `serveFilesOutsidePath` as well: it defaults to `false`.

One side effect: encoded slashes now return 404 even when the file is inside the root. A client that requests `/dir%2Fb.txt` instead of `/dir/b.txt` will stop working.

## What pub refuses to unpack now

The `dart pub` change, [dart-lang/pub#4880](https://github.com/dart-lang/pub/pull/4880), does come with the SDK. When pub extracts a `.tar.gz` package archive, it now writes only regular files and directories. Symlinks, hardlinks and special files are skipped, with a message only at pub's `fine` log level.

Other entries are rejected with a `FormatException`:

- names containing backslashes, NUL or control characters
- absolute paths and `..` segments
- duplicate paths, including names that differ only by case on Windows and macOS
- on Windows, names with colons, reserved device names such as `CON`, and segments ending in a dot or space

`dart pub publish` already replaces symlinks with regular files, so packages published that way should be fine. The case to check is a private package server fed by a hand-rolled `tar` step. A symlink in such an archive will now simply be missing after `dart pub get`, and `README.md` beside `readme.md` can fail on a Mac while still extracting on Linux CI.

## Flutter users may have to wait

The third entry makes DevTools `api/*` endpoints check `Sec-Fetch-Site` when `Origin` is absent, a check [Flutter 3.50.4 already brought to its debug services](/2026/12/flutter-3-50-4-debug-services-reject-cross-origin-requests-with-403/).

Flutter 3.50.4 bundles Dart 3.14.4, and the [Flutter stable CHANGELOG](https://github.com/flutter/flutter/blob/stable/CHANGELOG.md) had no newer release when I checked, so the pub hardening is available only through the standalone Dart SDK for now. The `shelf_static` fix does not have to wait: it is a normal package upgrade you can ship today.
