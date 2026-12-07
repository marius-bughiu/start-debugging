---
title: "Flutter 3.50.2 Stops Holding Your Git Token and Fixes the Windows Image-Decode Crash"
description: "Flutter 3.50.2 ships Dart 3.14.2, strips credentials embedded in SDK repository URLs and FLUTTER_GIT_URL, fixes a Windows crash when images decode while frames present, and fixes an iOS crash after engine shutdown."
pubDate: 2026-12-07
tags:
  - "flutter"
  - "dart"
  - "windows"
  - "ios"
---

Flutter 3.50.2 is the second stable hotfix for the 3.50 line. The commit behind the `3.50.2` tag is dated December 4, 2026, and the [CHANGELOG](https://github.com/flutter/flutter/blob/stable/CHANGELOG.md) lists eight entries, including the bump to Dart 3.14.2. Two weeks ago [3.50.1 fixed Android builds that succeeded but shipped broken](/2026/11/flutter-3-50-1-hotfix-dot-file-assets-and-split-apk-versioncode/). This round is about a credential leak in the tool and two platform crashes.

## Your SDK remote URL no longer travels with its password

If you install Flutter from a fork or a private mirror, there is a decent chance the remote URL carries a token, for example `https://ci-bot:ghp_xxx@git.example.com/flutter.git`. Before 3.50.2, `flutter_tools` kept that URL raw. It read it from `git remote get-url`, from `bin/cache/flutter.version.json`, or from `FLUTTER_GIT_URL`, and then formatted it in `FlutterValidator` and `VersionUpstreamValidator`, which means it could show up in `flutter doctor` output and in whatever CI logs capture it.

[flutter/197400](https://github.com/flutter/flutter/issues/197400) changes that: credentials, query parameters, and fragments are stripped from `http`, `https`, and `ssh` URLs. Username-only SSH remotes, SCP-style remotes like `git@github.com:org/flutter.git`, and local paths are left alone.

The fix stops future output from containing the secret. It does not scrub logs you already have. If your build agents pass a token this way, rotate it, then upgrade:

```bash
# See what flutter_tools has been reading
git -C "$(dirname "$(dirname "$(which flutter)")")" remote get-url origin
echo "$FLUTTER_GIT_URL"

# Move to the hotfix
flutter upgrade
flutter --version   # Flutter 3.50.2 ... Dart 3.14.2
```

A credential helper or a deploy key is a better home for the token than the URL anyway.

## The platform crashes

- **Windows**: [flutter/196618](https://github.com/flutter/flutter/issues/196618). Apps on 3.50 could crash within seconds when images were decoded while frames were being presented. On ANGLE's D3D11 device, `eglSwapBuffers` no longer excluded the IO context's GL calls, so the IO and raster threads raced on the GPU. Any image-heavy screen was a candidate.
- **iOS**: [flutter/195495](https://github.com/flutter/flutter/issues/195495). Platform message handlers queued before `destroyContext` could run after it and crash with "Setting a message handler before the FlutterEngine has been run". This hit plugins that send messages during engine shutdown, common in add-to-app setups.
- **Linux**: [flutter/101591](https://github.com/flutter/flutter/issues/101591) and [flutter/196529](https://github.com/flutter/flutter/issues/196529) address performance problems and lockups in the new Linux rendering path.
- **macOS builds**: [flutter/195906](https://github.com/flutter/flutter/issues/195906) stops `flutter_tools` crashing with `PathNotFoundException` when the temporary Xcode build directory disappears mid-build.

## Smaller tooling fixes

`flutter test --platform=chrome` no longer re-downloads every test asset for each suite ([flutter/195700](https://github.com/flutter/flutter/issues/195700)), which had made web test runs noticeably slower. And `gen-l10n` now imports the right delegates in `app_localizations.dart` for apps built on the standalone `material_ui` or `cupertino_ui` packages ([flutter/191072](https://github.com/flutter/flutter/issues/191072)).

## What Dart 3.14.2 adds

The [Dart 3.14.2 changelog](https://github.com/dart-lang/sdk/blob/3.14.2/CHANGELOG.md#3142), released December 1, 2026, has a single fix: `Process.start` and `Process.run` failed with `ENOENT` on macOS versions before macOS 26 when `executable` was a relative path containing `/`, such as `./tool/gen.sh`. Build scripts written in Dart that shell out to project-local tools are the ones that tripped on it.

If you are on Windows, run a private SDK mirror, or ship an add-to-app iOS module, this hotfix is worth taking now rather than waiting for 3.51.
