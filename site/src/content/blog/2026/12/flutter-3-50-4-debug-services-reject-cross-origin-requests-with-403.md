---
title: "Flutter 3.50.4 Debug Services Now Answer Cross-Origin Requests With 403"
description: "Flutter 3.50.4 ships dds 6.0.0 and dwds 28.0.0, which validate Host, Origin and Sec-Fetch-Site on local debugging services. It also fixes hanging flutter pub prompts and an Impeller Vulkan memory leak, and moves to Dart 3.14.4."
pubDate: 2026-12-22
tags:
  - "flutter"
  - "dart"
  - "security"
  - "android"
---

Flutter 3.50.4, tagged December 18, 2026, has only four entries in the [stable CHANGELOG](https://github.com/flutter/flutter/blob/stable/CHANGELOG.md). One of them can break a working setup: if you reach Flutter's debugging services through a reverse proxy, expect `403 Forbidden` after upgrading. Two weeks ago [3.50.2 stopped the tool from printing Git credentials](/2026/12/flutter-3-50-2-strips-git-credentials-and-fixes-windows-image-crash/), and this release continues the hardening.

## Your browser could talk to your debugger

While you debug, Flutter runs HTTP and WebSocket servers on your machine: the Dart Development Service (DDS), DevTools, and DWDS for web apps. A page open in your browser can attempt requests to local ports too, and those servers did not check where a request came from.

[flutter/198472](https://github.com/flutter/flutter/pull/198472) rolls in `dds` 6.0.0, `dwds` 28.0.0, `devtools_shared` 15.0.0 and `sse` 5.0.0. Per the [DDS changelog](https://github.com/dart-lang/sdk/blob/main/pkg/dds/CHANGELOG.md), DDS now validates `Host` and `Origin` on every HTTP, WebSocket and SSE request. The DevTools server does the same for `api/*`, falling back to `Sec-Fetch-Site` when `Origin` is missing.

To see the check, send a foreign origin to the VM service URL that `flutter run` prints. I have not run this against 3.50.4; the expected status comes from the changelog:

```bash
# Paste the URL from your own flutter run output
VM_URL="http://127.0.0.1:54321/AbCdEf=/"

curl -s -o /dev/null -w "%{http_code}\n" \
  -H "Origin: https://example.com" \
  "$VM_URL"
# Expected on 3.50.4: 403
```

Standard local workflows and `chrome-extension://` DWDS clients keep working, according to the [stable cherry-pick](https://github.com/flutter/flutter/pull/198901). The likely casualties are proxies that rewrite `Host` and custom browser extensions.

## The obvious flag does not reach DDS

`flutter run` has a `--disable-service-origin-check` flag, visible only in verbose help. It looks like the way out, but in the 3.50.4 source, [`base/dds.dart`](https://github.com/flutter/flutter/blob/3.50.4/packages/flutter_tools/lib/src/base/dds.dart) does not forward it to DDS. From reading the code, it should not lift the new DDS check.

The opt-out exists on the standalone `dart development-service` command and the DevTools server. Its help text in Flutter warns of remote code execution, so fix the proxy first: have it send a loopback `Host` and `Origin` upstream, and keep it behind authentication. An allowlist through `--allowed-origin` and `--allowed-external-uri` appears in the DDS changelog under 7.0.0-wip, so it is not in this release.

## Prompts that hang, memory that grows

- **`flutter pub` prompts**: commands such as `flutter pub cache clean` printed `Are you sure? (y/N)?` and then ignored the keyboard, because the tool started `dart pub` without connecting stdin ([flutter/197031](https://github.com/flutter/flutter/issues/197031)). If you are stuck on an older 3.50 build, `flutter pub cache clean --force` skips the question.
- **Android GPU memory**: with HCPP enabled on Impeller Vulkan, animating a Flutter overlay above a platform view leaked host buffers. The [original report](https://github.com/flutter/flutter/issues/194406) measured about 0.56 MB per change. Apps with maps, web views or video under animated UI should retest.

## Dart 3.14.4 fixes a silent Wasm bug

The bundled [Dart 3.14.4](https://github.com/dart-lang/sdk/blob/stable/CHANGELOG.md) fixes [sdk/64788](https://github.com/dart-lang/sdk/issues/64788). When overrides declared different defaults for a nullable optional parameter, `dart2wasm` could replace an explicit `null` with the default:

```dart
class A {
  int? f([int? x = 1]) => x;
}

class B extends A {
  @override
  int? f([int? x = 2]) => x;
}

void main() {
  final A a = B();
  print(a.f());     // 2
  print(a.f(null)); // null on the VM, 2 on affected dart2wasm builds
}
```

Nothing throws, so a Wasm build can simply disagree with your VM tests. If you ship with `flutter build web --wasm`, that alone justifies running `flutter upgrade`.
