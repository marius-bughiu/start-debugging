---
title: "How to make VS Code's Run and Debug launch Flutter web with --disable-web-security (and what to use instead for CORS)"
description: "Put --web-browser-flag=--disable-web-security in toolArgs in .vscode/launch.json so F5 starts Chrome without CORS checks, or set dart.flutterRunAdditionalArgs for the default Run button. Why args also works, why commas in flags break, and two better fixes: the web_dev_config.yaml proxy in Flutter 3.44 and a dev-only CORS policy in ASP.NET Core. Verified on Flutter 3.44.8 with Chrome 159."
pubDate: 2026-12-21
template: how-to
tags:
  - "flutter"
  - "flutter-web"
  - "vs-code"
  - "cors"
  - "aspnetcore"
---

To make VS Code's Run and Debug start Flutter web with Chrome's `--disable-web-security`, add a launch configuration to `.vscode/launch.json` with `"deviceId": "chrome"` and `"toolArgs": ["--web-browser-flag=--disable-web-security"]`. The Dart extension passes `toolArgs` to `flutter run`, and `flutter run` appends every `--web-browser-flag` value to the Chrome command line it builds. If you want the flag without a launch.json at all, put the same string in the `dart.flutterRunAdditionalArgs` setting of the workspace. For most CORS problems there is a better fix than turning off browser security: proxy the API through the Flutter dev server with `web_dev_config.yaml`, or add a development CORS policy to the backend. Everything below was run on Flutter 3.44.8 (Dart 3.12.2) with Google Chrome 159 on macOS 27.0.1, against an ASP.NET Core 11 API.

## The question this answers

[A Stack Overflow question](https://stackoverflow.com/questions/79499251) with about 1,500 views asks exactly this. The asker's Flutter web app calls APIs on other domains, and the calls fail with CORS errors. From the terminal this works:

```bash
flutter run -d chrome --web-browser-flag "--disable-web-security"
```

But the Run and Debug button in VS Code launches Chrome without the flag, so the calls fail again. The accepted answer puts the flag in the `args` array of a launch configuration. That works, but for a reason that isn't obvious, and `args` is the wrong field according to the Dart extension's own documentation. The sections below show what each field does, prove the flag reaches Chrome, and then cover the two fixes that make the flag unnecessary.

## Reproducing the CORS failure

The test setup is a Flutter web app that calls a separate ASP.NET Core API on `http://localhost:5080`. The API has no CORS configuration:

```csharp
// .NET 11, ASP.NET Core 11 (SDK 11.0.100)
var builder = WebApplication.CreateBuilder(args);
var app = builder.Build();
app.Use(async (ctx, next) =>
{
    Console.WriteLine($"{ctx.Request.Method} {ctx.Request.Path} Origin={ctx.Request.Headers.Origin}");
    await next();
});
app.MapGet("/api/hello", () => new { message = "hello from .NET" });
app.Run("http://localhost:5080");
```

The Flutter app makes one request at startup with `package:http` 1.6.0 and prints the result:

```dart
// Flutter 3.44.8, Dart 3.12.2, http 1.6.0
import 'package:flutter/material.dart';
import 'package:http/http.dart' as http;

const apiBase = String.fromEnvironment('API_BASE', defaultValue: 'http://localhost:5080');

Future<void> main() async {
  try {
    final res = await http.get(Uri.parse('$apiBase/api/hello'));
    print('API OK ${res.statusCode}: ${res.body}');
  } catch (e) {
    print('API FAILED: $e');
  }
  runApp(const MaterialApp(home: Scaffold(body: Center(child: Text('cors test')))));
}
```

To get the same behaviour as the VS Code button, the app was not started with `flutter run` directly. VS Code's Dart extension starts `flutter debug_adapter` and sends it Debug Adapter Protocol `initialize`, `launch` and `configurationDone` requests with the fields from your launch configuration. The test drove that same adapter from a small script with `"deviceId": "chrome"` and `"program": "lib/main.dart"`. With no extra arguments, the app printed:

```text
API FAILED: ClientException: Failed to fetch, uri=http://localhost:5080/api/hello
```

The API log shows the other half of the story:

```text
GET /api/hello Origin=http://localhost:64382
```

The request reached the server, and the server returned 200. Chrome then refused to give the response to the page, because the page's origin (`http://localhost:64382`, the Flutter dev server on a random port) is not the API's origin and the response had no `Access-Control-Allow-Origin` header. In `package:http` on the web, that refusal shows up as a `ClientException` with the message "Failed to fetch" and no status code. The browser console has the actual CORS message; the Dart side only ever sees the generic failure. That's the root cause: **CORS is enforced by the browser, not by the server and not by Flutter.** That's also why the same code works on Android, iOS and desktop, where there is no browser in the way.

## Step-by-step: add the flag to launch.json

1. Open the Run and Debug view and click "create a launch.json file", or create `.vscode/launch.json` in the project root by hand.
2. Add a configuration that targets Chrome and passes the flag through `toolArgs`:

```json
// .vscode/launch.json (Dart-Code extension, Flutter 3.44.8)
{
  "version": "0.2.0",
  "configurations": [
    {
      "name": "Flutter web (no CORS, dev only)",
      "type": "dart",
      "request": "launch",
      "program": "lib/main.dart",
      "deviceId": "chrome",
      "toolArgs": [
        "--web-browser-flag=--disable-web-security"
      ]
    }
  ]
}
```

3. Choose that configuration in the Run and Debug dropdown and press F5.

With this configuration the app printed `API OK 200: {"message":"hello from .NET"}`, and the Chrome process that `flutter run` started had this command line (from `ps`, temp path shortened):

```text
/Applications/Google Chrome.app/Contents/MacOS/Google Chrome
  --user-data-dir=/var/folders/.../flutter_tools.iMzYV6/flutter_tools_chrome_device.CwckdA
  --remote-debugging-port=64468 --disable-background-timer-throttling
  --disable-extensions --disable-popup-blocking --bwsi --no-first-run
  --no-default-browser-check --disable-default-apps --disable-translate
  --disable-search-engine-choice-screen --disable-web-security
  http://localhost:64462
```

Note that the API log now shows `Origin=` with an empty value. With web security off, Chrome treats the request as if it came from the same origin and doesn't send an `Origin` header at all. That's a hint at how much this flag changes: it doesn't just skip one CORS check. It also turns off the same-origin policy for every page in that browser instance.

## toolArgs vs args: why the accepted answer also works

The [Dart-Code launch configuration docs](https://dartcode.org/docs/launch-configuration/) show where each field goes on the command line:

```text
flutter run (toolArgs) -t lib/main.dart (args)
```

`toolArgs` are meant for the `flutter` tool, and `args` are meant for your app. The adapter source in Flutter 3.44.8 (`packages/flutter_tools/lib/src/debug_adapters/flutter_adapter.dart`) builds the process arguments in exactly that order:

```dart
// flutter_tools, Flutter 3.44.8: FlutterDebugAdapter._startProcess
final processArgs = <String>[
  ...toolArgs,          // run --machine --start-paused ...
  ...?userToolArgs,     // launch.json "toolArgs"
  if (targetProgram != null) ...<String>['--target', targetProgram],
  ...?userArgs,         // launch.json "args"
];
```

So the accepted answer's `"args": ["--web-browser-flag", "--disable-web-security"]` ends up as `flutter run --machine ... --target lib/main.dart --web-browser-flag --disable-web-security`. Flutter's argument parser (`package:args`) accepts options after positional values, so it still reads `--web-browser-flag` as a tool option. The test confirmed it: the `args` variant also printed `API OK 200` and produced the same Chrome command line. It works, but it's an accident of parsing. Use `toolArgs`, which is the documented place for tool options, and keep `args` for values your `main()` actually reads.

Two more details about the syntax. The `--web-browser-flag=--disable-web-security` form (one element, with `=`) and the two-element form (`"--web-browser-flag", "--disable-web-security"`) both work, because the parser accepts both for options. The single-element form is easier to read in JSON, and it can't be split by accident if you reorder the array.

## Without a launch.json: dart.flutterRunAdditionalArgs

If you just want the plain F5 or the "Run" CodeLens above `main()` to include the flag, the Dart extension has a setting for it. Put it in the workspace settings so it doesn't apply to every Flutter project on the machine:

```json
// .vscode/settings.json (Dart-Code extension)
{
  "dart.flutterRunAdditionalArgs": [
    "--web-browser-flag=--disable-web-security"
  ]
}
```

The [Dart-Code settings reference](https://dartcode.org/docs/settings/) describes this as additional args for the `flutter run` command and recommends the launch.json fields where possible, because the setting applies to every run. Don't use `dart.flutterAdditionalArgs` for this: that one goes to all `flutter` commands, including `flutter daemon`, and `--web-browser-flag` isn't an option of those commands. The test above drove the adapter directly, so this setting is documented behaviour from Dart-Code rather than something the test ran. In practice, if you also run the app on a phone, the extra flag does nothing there, because `--web-browser-flag` is only read when the target is Chrome or Edge.

## Gotchas with --web-browser-flag

- **Commas split a flag in two.** `--web-browser-flag` is declared with `argParser.addMultiOption`, and `package:args` splits multi-option values on commas by default. A test with `--web-browser-flag=--window-size=900,700` gave Chrome two arguments, `--window-size=900` and `700`. A bare `700` on Chrome's command line is a URL argument, not part of the window size, so the size setting doesn't do what you wanted. Flags with comma-separated values (`--window-size`, `--disable-features=A,B`) need one `--web-browser-flag` per value, or a form without a comma.
- **The profile is always temporary.** Chrome only honours `--disable-web-security` when it runs with a non-default `--user-data-dir`. `flutter run` always creates a fresh `flutter_tools_chrome_device.*` folder in the system temp directory (see `ChromiumLauncher._createUserDataDirectory` in `lib/src/web/chrome.dart`), so the flag works without you adding one. It also means that this Chrome has no extensions, no saved logins and no cookies from your normal profile.
- **Your own --user-data-dir replaces the temp one.** If you pass `--web-browser-flag=--user-data-dir=/some/path`, Flutter removes it from the flags and uses that folder instead of a temp folder. The tool splits on `=` and takes the second piece, so a path that contains `=` is cut off.
- **Only Chrome and Edge get the flags.** The flags are passed by the `ChromiumDevice` class, which `GoogleChromeDevice` and `MicrosoftEdgeDevice` extend. With `-d web-server`, Flutter doesn't start a browser, so the flags are silently ignored, and you have to start the browser yourself.
- **It only helps you.** The flag changes one browser on your machine. Your users run Chrome with security turned on, so a release build calling the same API fails exactly as before. If the API you're calling is third party and doesn't send CORS headers, you need a backend or proxy in production anyway.
- **Hot restart keeps the browser.** The flags are applied when Chrome starts. If you change them in launch.json, stop the session completely and press F5 again; a hot restart reuses the running Chrome.

## Better fix 1: proxy the API through the Flutter dev server

Since Flutter 3.38, `flutter run` reads a `web_dev_config.yaml` file from the directory it runs in, and that file can proxy request paths to another server. The browser then sees the API calls as same-origin requests to the dev server, so CORS never comes into play and you don't have to touch Chrome's security:

```yaml
# web_dev_config.yaml, in the Flutter project root (Flutter 3.44.8)
server:
  proxy:
    - prefix: "/api/"
      target: "http://localhost:5080/"
```

The app then needs to call a relative URL during development. With the `API_BASE` define from the earlier code, that's one more tool argument:

```json
// .vscode/launch.json, configuration for the proxy setup
{
  "name": "Flutter web (dev proxy)",
  "type": "dart",
  "request": "launch",
  "program": "lib/main.dart",
  "deviceId": "chrome",
  "toolArgs": ["--dart-define=API_BASE="]
}
```

Run without any browser flag, the debug console showed `[WebDevServer] Loaded configuration from web_dev_config.yaml`, and the app printed `API OK 200: {"message":"hello from .NET"}`. The request arrived at the API through the dev server, without an `Origin` header. A rule takes either `prefix` or `regex` (not both), and an optional `replace` rewrites the path, with `$1` style groups for regex rules. The same file can also set `headers`, `host`, `port` and `https` for the dev server. Note that the file is read relative to the working directory, so in a monorepo it has to sit in the folder `flutter run` is started from, which is the launch configuration's `cwd`.

This is the setup that most resembles production when your deployed app and API share a host behind a reverse proxy. It's also the only option of the three that works for a third-party API that will never send CORS headers to `localhost`, as long as you then put a real proxy in front of it in production.

## Better fix 2: a dev-only CORS policy on the backend

If you own the API, have it send the headers the browser wants. In ASP.NET Core that's `AddCors` plus `UseCors`. The Flutter dev server picks a random port each run, so a fixed `WithOrigins("http://localhost:1234")` breaks the next time. Either pin the port with `--web-port=1234` in `toolArgs`, or allow any loopback origin in development only:

```csharp
// .NET 11, ASP.NET Core 11: allow the Flutter dev server on any localhost port, Development only
var builder = WebApplication.CreateBuilder(args);

if (builder.Environment.IsDevelopment())
{
    builder.Services.AddCors(o => o.AddPolicy("FlutterDev", p => p
        .SetIsOriginAllowed(origin => new Uri(origin).IsLoopback)
        .AllowAnyHeader()
        .AllowAnyMethod()));
}

var app = builder.Build();

if (app.Environment.IsDevelopment())
{
    app.UseCors("FlutterDev");
}

app.MapGet("/api/hello", () => new { message = "hello from .NET" });
app.Run();
```

With this policy and no browser flag, the app printed `API OK 200`. `curl` against the same endpoint showed the policy working as expected:

```text
$ curl -si -H "Origin: http://localhost:61234" http://localhost:5080/api/hello
Access-Control-Allow-Origin: http://localhost:61234

$ curl -si -X OPTIONS -H "Origin: http://localhost:61234" \
    -H "Access-Control-Request-Method: POST" \
    -H "Access-Control-Request-Headers: content-type" http://localhost:5080/api/hello
HTTP/1.1 204 No Content
Access-Control-Allow-Headers: content-type
Access-Control-Allow-Methods: POST
Access-Control-Allow-Origin: http://localhost:61234
Vary: Origin
```

A request with `Origin: https://evil.example` got no `Access-Control-Allow-*` headers, so a page on any other origin is still blocked. For production, replace the loopback check with your real web app origin. If the API uses bearer tokens or cookies, the policy details change; [the CORS setup for a JWT-protected ASP.NET Core 11 API](/2026/06/how-to-configure-cors-for-a-jwt-protected-api-in-aspnetcore-11/) covers preflight caching, credentials and the middleware order.

## Which one to use

- You need to try something against an API for five minutes: the `toolArgs` launch configuration. Give it a name that says "no CORS" so nobody mistakes it for the normal setup.
- The API is yours: a development CORS policy, plus the production origin in the real policy. This is the only option that also fixes the release build.
- The API is third party, or production serves app and API from the same host: the `web_dev_config.yaml` proxy now, and a real reverse proxy or backend in production. If the reason for the cross-origin call is a secret key, the backend is required anyway, as [calling the OpenAI API from Flutter web without exposing the key](/2026/10/how-to-call-the-openai-api-from-a-flutter-web-app-without-exposing-the-api-key/) explains.

If your web debugging sessions have other surprises, [the stale cached build after reload fix](/2026/09/fix-flutter-web-serves-a-stale-cached-build-after-reload/) covers the service worker side, and [moving from dart:html to package:web](/2026/09/migrate-a-flutter-web-app-from-dart-html-to-package-web/) covers the browser API layer `package:http` now uses on the web.

## Sources

- [Stack Overflow: How to configure VSCode to run Flutter web with --disable-web-security flag automatically](https://stackoverflow.com/questions/79499251)
- [Dart-Code: Launch configuration (args, toolArgs)](https://dartcode.org/docs/launch-configuration/)
- [Dart-Code: Settings (dart.flutterRunAdditionalArgs, dart.flutterAdditionalArgs)](https://dartcode.org/docs/settings/)
- [Flutter docs: Set up a web development server (web_dev_config.yaml)](https://docs.flutter.dev/platform-integration/web/web-dev-config-file)
- Flutter 3.44.8 source: [`debug_adapters/flutter_adapter.dart`](https://github.com/flutter/flutter/blob/stable/packages/flutter_tools/lib/src/debug_adapters/flutter_adapter.dart), [`web/chrome.dart`](https://github.com/flutter/flutter/blob/stable/packages/flutter_tools/lib/src/web/chrome.dart), [`web/devfs_config.dart`](https://github.com/flutter/flutter/blob/stable/packages/flutter_tools/lib/src/web/devfs_config.dart)
- [ASP.NET Core: Enable Cross-Origin Requests (CORS)](https://learn.microsoft.com/en-us/aspnet/core/security/cors)
