---
title: "How to keep the Android navigation bar hidden in a Flutter kiosk app"
description: "SystemUiMode.immersiveSticky hides the bars, but a swipe from the edge brings them back and setSystemUIChangeCallback never fires. Tested on Flutter 3.44.8 and an Android 16 emulator: why the callback stays silent, what plain immersive mode and screen pinning change, and the device-owner lock task setup that keeps a user inside the app."
pubDate: 2026-12-07
template: how-to
tags:
  - "flutter"
  - "android"
  - "kiosk"
  - "systemchrome"
  - "how-to"
---

**Short answer:** a normal Android app cannot stop the user from revealing the system bars. `SystemUiMode.immersiveSticky` hides them, the edge swipe shows them for a moment, and Flutter's `SystemChrome.setSystemUIChangeCallback` is never told, because in sticky mode Android only shows the bars transiently and never clears the hide flags that the engine listens to. If you want to react to the swipe, use `SystemUiMode.immersive` instead: the callback fires with `true` and you can re-apply the mode about a second later. If you need the user to stay inside the app, which is what a kiosk actually needs, make the app the device owner and run it in lock task mode with `setLockTaskFeatures(admin, LOCK_TASK_FEATURE_NONE)`. The bars can still flash on a swipe, but they are empty, and Home, Recents, the notification shade and swipe-up-and-hold all stop working.

Everything below was run with Flutter 3.44.8 (Homebrew, Dart 3.12) building a debug APK with `targetSdk 36`, on an Android 16 (API 36) Pixel 6 emulator image (`google_apis_playstore`, arm64) with gesture navigation, on macOS. The tests drove the emulator with `adb shell input swipe` and read bar visibility from `adb shell dumpsys window`. They were not repeated on a physical device or on 3-button navigation.

## The code from the question, and why it looks broken

This post answers two Stack Overflow questions, ["setSystemUIChangeCallback is not triggered when navigation bar appear"](https://stackoverflow.com/questions/79953107) and ["How to hide and disable Android navigation bar"](https://stackoverflow.com/questions/79944276). Both start from roughly this:

```dart
// Flutter 3.44.8 -- the approach that does not work
await SystemChrome.setEnabledSystemUIMode(SystemUiMode.immersiveSticky);
await SystemChrome.setSystemUIChangeCallback((bool overlaysVisible) async {
  if (overlaysVisible) {
    await Future<void>.delayed(const Duration(milliseconds: 500));
    await SystemChrome.setEnabledSystemUIMode(SystemUiMode.immersiveSticky);
  }
});
```

The callback runs once at startup with `overlaysVisible=false` and never again, no matter how often the user swipes. That matches what the repro app logged:

```text
I flutter : KIOSK setEnabledSystemUIMode(SystemUiMode.immersiveSticky)
I flutter : KIOSK systemUIChange callback: overlaysVisible=false
```

After a swipe up from the bottom edge, `dumpsys window` reported the navigation bar inset source as `visible=true` for the next samples (taken every 0.5 s) and `visible=false` again within about two seconds. During that window the app logged nothing: no callback, and not even a `didChangeMetrics`, because transient bars overlay the content and do not change the insets Flutter sees.

## Why the callback is silent in sticky mode

The Android half of `SystemChrome` lives in the engine's [`PlatformPlugin.java`](https://github.com/flutter/flutter/blob/3.44.8/engine/src/flutter/shell/platform/android/io/flutter/plugin/platform/PlatformPlugin.java). For `immersiveSticky` it calls the deprecated `View.setSystemUiVisibility` with these flags:

```java
// engine/src/flutter/shell/platform/android/io/flutter/plugin/platform/PlatformPlugin.java, Flutter 3.44.8
enabledOverlays =
    View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
        | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
        | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
        | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
        | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
        | View.SYSTEM_UI_FLAG_FULLSCREEN;
```

`setSystemUIChangeCallback` registers an `OnSystemUiVisibilityChangeListener` on the decor view. The listener fires only when those visibility flags change, and it reports "visible" when `SYSTEM_UI_FLAG_FULLSCREEN` is cleared:

```java
// same file, setSystemChromeChangeListener()
if ((visibility & View.SYSTEM_UI_FLAG_FULLSCREEN) == 0) {
  platformChannel.systemChromeChanged(true);
} else {
  platformChannel.systemChromeChanged(false);
}
```

With `IMMERSIVE_STICKY`, the swipe shows the bars as *transient* bars. Android keeps your hide flags in place and hides the bars again on its own after a timeout (the [immersive mode guide](https://developer.android.com/develop/ui/views/layout/immersive) describes `BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE` the same way: the bars "are automatically hidden after a short timeout"). No flag changes, so the listener has nothing to report. The callback is not broken. It simply has no event to deliver in this mode, and nothing you do in Dart can turn the transient reveal into one.

There is also no API that stops the reveal itself. The edge gesture belongs to System UI, not to your window, and the immersive guide offers no way for an app to refuse it. A kiosk that relies on the bars staying hidden needs a different layer, which is what the rest of this post builds.

## A note on targetSdk 36

The engine comments and the [`SystemUiMode` API docs](https://api.flutter.dev/flutter/services/SystemUiMode.html) say that when an app targets API 36 or later, "the Android system will ignore this value" for `leanBack`, `immersive` and `immersiveSticky`. On this Android 16 emulator, with the default Flutter 3.44.8 template targeting API 36, both modes did hide the bars: `dumpsys window` showed `type=navigationBars ... visible=false` and `type=statusBars ... visible=false` right after launch. What Android 16 removes is the opt-out from edge-to-edge *layout*, which is the subject of [fixing Flutter UI that overlaps the navigation bar after targeting SDK 35](/2026/08/fix-flutter-ui-overlaps-the-android-navigation-bar-after-targeting-sdk-35/). Hiding the bars kept working in this test. Treat that as one emulator image, not a guarantee for every OEM build.

## Option 1: react to the swipe with plain immersive mode

If you only want the bars to go away again quickly, switch to `SystemUiMode.immersive`. In this mode the swipe is consumed by the system, the bars stay visible, and Android clears the hide flags, so the listener fires:

```dart
// Flutter 3.44.8, Dart 3.12 -- tested on Android 16 emulator, targetSdk 36
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  await SystemChrome.setEnabledSystemUIMode(SystemUiMode.immersive);
  await SystemChrome.setSystemUIChangeCallback((bool overlaysVisible) async {
    if (overlaysVisible) {
      // Android rejects system UI changes made within ~1 s of the last one.
      await Future<void>.delayed(const Duration(seconds: 1));
      await SystemChrome.setEnabledSystemUIMode(SystemUiMode.immersive);
    }
  });
  runApp(const MaterialApp(home: Scaffold(body: Center(child: Text('Kiosk')))));
}
```

The log from one swipe:

```text
09:11:02.945 I flutter : KIOSK systemUIChange callback: overlaysVisible=false
09:11:06.233 I flutter : KIOSK systemUIChange callback: overlaysVisible=true
09:11:07.240 I flutter : KIOSK re-applied SystemUiMode.immersive
09:11:07.292 I flutter : KIOSK systemUIChange callback: overlaysVisible=false
```

Without the re-apply, the bars stayed up indefinitely (still `visible=true` ten seconds after the swipe), and `MediaQuery` picked up a 63 px bottom `viewPadding`, so content that respects insets will jump. The one-second delay comes from the [`restoreSystemUIOverlays` docs](https://api.flutter.dev/flutter/services/SystemChrome/restoreSystemUIOverlays.html): "the system UI cannot be changed until 1 second after the previous change". A shorter delay is a gamble.

This is cosmetic, not containment. In both immersive modes, a second swipe while the bars are showing goes Home. In the sticky test, two swipes 0.5 s apart left the Pixel launcher as `topResumedActivity`, and `adb shell input keyevent HOME` did the same.

One more thing showed up on a freshly wiped emulator: the first time an app enters immersive mode, Android puts up its "Viewing full screen" confirmation (`mCurrentFocus=Window{... ImmersiveModeConfirmation}`), which takes focus until the user dismisses it. Plan for it on first boot of a kiosk device.

## Option 2: screen pinning, which the user can undo

`Activity.startLockTask()` called by an app that is *not* allowlisted by a device policy controller starts screen pinning. The [lock task mode guide](https://developer.android.com/work/dpc/dedicated-devices/lock-task-mode) notes the key difference: in screen pinning the person "can exit the mode whenever they want."

With App pinning turned on in Settings (`settings put secure lock_to_app_enabled 1` on the emulator), the call showed an "App is pinned" sheet that has to be confirmed. After tapping "Got it", `dumpsys activity activities` reported `mLockTaskModeState=PINNED`. A single swipe up kept the app in front. A swipe up held for 3 seconds unpinned it (`mLockTaskModeState=NONE`), which is exactly what the sheet tells the user to do. Good enough for a demo device at a trade show, not for an unattended kiosk.

## Option 3: device owner plus lock task mode

This is the setup that actually keeps a user in the app. It needs three pieces: a `DeviceAdminReceiver`, the app provisioned as device owner, and a call to `startLockTask()` after the app has allowlisted itself.

### Steps

1. Add a device admin receiver and its policy file.
2. Allowlist the app, turn off every lock task feature, and call `startLockTask()` from the activity.
3. Provision the app as device owner on a device with no accounts.
4. Keep `immersiveSticky` for looks, since lock task mode does not hide the bars by itself.

The receiver can be empty:

```kotlin
// android/app/src/main/kotlin/net/startdebugging/kiosk_demo/KioskAdminReceiver.kt
// Kotlin, compileSdk 36, Flutter 3.44.8
package net.startdebugging.kiosk_demo

import android.app.admin.DeviceAdminReceiver

class KioskAdminReceiver : DeviceAdminReceiver()
```

```xml
<!-- android/app/src/main/res/xml/device_admin.xml -->
<?xml version="1.0" encoding="utf-8"?>
<device-admin>
    <uses-policies />
</device-admin>
```

Register it inside `<application>` in `android/app/src/main/AndroidManifest.xml`:

```xml
<receiver
    android:name=".KioskAdminReceiver"
    android:exported="true"
    android:permission="android.permission.BIND_DEVICE_ADMIN">
    <meta-data
        android:name="android.app.device_admin"
        android:resource="@xml/device_admin" />
    <intent-filter>
        <action android:name="android.app.action.DEVICE_ADMIN_ENABLED" />
    </intent-filter>
</receiver>
```

`MainActivity` exposes start and stop over a `MethodChannel`. When the app is device owner, it adds its own package to the lock task allowlist and clears every lock task feature before starting:

```kotlin
// android/app/src/main/kotlin/net/startdebugging/kiosk_demo/MainActivity.kt
// Kotlin, compileSdk 36, Flutter 3.44.8 embedding
package net.startdebugging.kiosk_demo

import android.app.ActivityManager
import android.app.admin.DevicePolicyManager
import android.content.ComponentName
import android.content.Context
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel

class MainActivity : FlutterActivity() {
    private val dpm by lazy { getSystemService(Context.DEVICE_POLICY_SERVICE) as DevicePolicyManager }
    private val am by lazy { getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager }
    private val admin by lazy { ComponentName(this, KioskAdminReceiver::class.java) }

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "kiosk")
            .setMethodCallHandler { call, result ->
                when (call.method) {
                    "startKiosk" -> { startKiosk(); result.success(am.lockTaskModeState) }
                    "stopKiosk" -> { stopLockTask(); result.success(am.lockTaskModeState) }
                    else -> result.notImplemented()
                }
            }
    }

    private fun startKiosk() {
        if (dpm.isDeviceOwnerApp(packageName)) {
            dpm.setLockTaskPackages(admin, arrayOf(packageName))
            dpm.setLockTaskFeatures(admin, DevicePolicyManager.LOCK_TASK_FEATURE_NONE)
        }
        if (am.lockTaskModeState == ActivityManager.LOCK_TASK_MODE_NONE) startLockTask()
    }
}
```

On the Dart side, hide the bars and enter lock task mode once the first frame is up:

```dart
// Flutter 3.44.8, Dart 3.12 (KioskApp is your root widget)
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

const kiosk = MethodChannel('kiosk');

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  await SystemChrome.setEnabledSystemUIMode(SystemUiMode.immersiveSticky);
  runApp(const KioskApp());
  WidgetsBinding.instance.addPostFrameCallback((_) {
    kiosk.invokeMethod<int>('startKiosk');
  });
}
```

In the test run, `startKiosk()` was triggered from `onResume` on a one-second `postDelayed`, not through the channel; the channel handler above calls the same method. If the app is not device owner, the same code falls through to screen pinning, which is a reasonable fallback during development.

Provision the device owner over adb. Android only accepts this on a device with no accounts added, which is why kiosk fleets are normally provisioned at setup time (QR code, zero-touch or an EMM) instead:

```bash
adb shell dpm set-device-owner net.startdebugging.kiosk_demo/.KioskAdminReceiver
```

```text
Success: Device owner set to package net.startdebugging.kiosk_demo/.KioskAdminReceiver
Active admin set to component net.startdebugging.kiosk_demo/.KioskAdminReceiver
```

After launch, the app logged `deviceOwner=true lockTaskModeState=1` (`LOCK_TASK_MODE_LOCKED`) and `dumpsys activity activities` showed `mLockTaskModeState=LOCKED` with the app's task as the only lock task. No confirmation sheet appears in this mode.

### What the user can and cannot do in lock task mode

These are the escape attempts tried in `LOCKED` state with `LOCK_TASK_FEATURE_NONE`, read back from `dumpsys` after each one:

| Attempt | Result |
| --- | --- |
| One swipe up from the bottom edge | Bars visible for a moment, then hidden. App stays in front |
| Two swipes up 0.4 s apart | App stays in front, still `LOCKED` |
| Swipe up and hold for 3 s | App stays in front, still `LOCKED` (this unpins in screen pinning) |
| `input keyevent HOME` | App stays in front |
| `input keyevent APP_SWITCH` (Recents) | App stays in front |
| Two swipes down from the top edge | Bars appear, the notification shade does not open |

So the bars do still appear transiently, which surprises people who expect lock task mode to remove them. What changes is that they are inert: the screenshot taken during the swipe shows only blank bands at the top and bottom, with no gesture handle and no status icons. `LOCK_TASK_FEATURE_NONE` turns off Home, Overview, notifications, the status bar system info, the keyguard and the power-menu dialog. That last one matters for real deployments: the lock task guide warns that a user "typically can't power off the device if you disable this dialog," so add `LOCK_TASK_FEATURE_GLOBAL_ACTIONS` back if staff need to reboot. If you enable `LOCK_TASK_FEATURE_OVERVIEW` or `LOCK_TASK_FEATURE_NOTIFICATIONS`, you also have to enable `LOCK_TASK_FEATURE_HOME`.

## Gotchas

- **Never test device owner on your own phone.** The device-owner state survives app restarts and `am force-stop` did not get the app out of lock task mode in this test. The way out was wiping the emulator. A debug build can call `dpm.clearDeviceOwnerApp(packageName)` to release itself (it is deprecated but still present), or you can mark the app `android:testOnly="true"` so `adb shell dpm remove-active-admin` works. Neither path was exercised here.
- **Lock task mode does not replace immersive mode.** Without `immersiveSticky`, the bars stay on screen, just with nothing to tap. Keep both.
- **Prefer sticky over plain immersive inside lock task mode.** In plain immersive mode a swipe leaves the bars up and changes the insets until you re-apply the mode; in sticky mode the system hides them for you.
- **The manifest route.** The lock task guide also shows `android:lockTaskMode="if_whitelisted"` on the activity, which starts lock task automatically once the package is allowlisted. That avoids the `startLockTask()` call but was not tested here.
- **Other activities.** Anything your app launches (a camera intent, a browser for OAuth) must also be in `setLockTaskPackages`, or it will not start inside the locked task. Plan the allowlist before you add plugins that open other apps.
- **3-button navigation.** All tests above used gesture navigation. The lock task guide's features describe the Home and Overview *buttons*, so expect the same behaviour, but it was not checked here.

## Related

- [Fix Flutter UI that overlaps the Android navigation bar after targeting SDK 35](/2026/08/fix-flutter-ui-overlaps-the-android-navigation-bar-after-targeting-sdk-35/) covers the edge-to-edge layout side of system bars.
- [Migrate from WidgetsBindingObserver to AppLifecycleListener](/2026/10/migrate-a-flutter-app-from-widgetsbindingobserver-to-applifecyclelistener/) if your kiosk needs to re-enter immersive mode on resume.
- [Restore UI state after Android process death in Flutter](/2026/10/how-to-restore-ui-state-after-android-process-death-in-flutter-with-restorationmixin/) for kiosks that must survive the OS killing them in the background.
- [Migrate a Flutter Android project to AGP 9 with built-in Kotlin](/2026/09/migrate-a-flutter-android-project-to-agp-9-with-built-in-kotlin/) before adding Kotlin code like the `MainActivity` above to an older project.

## Sources

- [`PlatformPlugin.java`](https://github.com/flutter/flutter/blob/3.44.8/engine/src/flutter/shell/platform/android/io/flutter/plugin/platform/PlatformPlugin.java), flutter/flutter at `3.44.8`
- [`SystemUiMode`](https://api.flutter.dev/flutter/services/SystemUiMode.html) and [`SystemChrome.restoreSystemUIOverlays`](https://api.flutter.dev/flutter/services/SystemChrome/restoreSystemUIOverlays.html), Flutter API docs
- [Hide system bars for immersive mode](https://developer.android.com/develop/ui/views/layout/immersive), Android Developers
- [Lock task mode](https://developer.android.com/work/dpc/dedicated-devices/lock-task-mode), Android Developers
- [`DevicePolicyManager.setLockTaskFeatures`](https://developer.android.com/reference/android/app/admin/DevicePolicyManager#setLockTaskFeatures(android.content.ComponentName,%20int)), Android Developers
- [setSystemUIChangeCallback is not triggered when navigation bar appear](https://stackoverflow.com/questions/79953107) and [How to hide and disable Android navigation bar](https://stackoverflow.com/questions/79944276), Stack Overflow
