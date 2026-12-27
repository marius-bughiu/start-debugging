---
title: "Wie Sie beheben: MissingPluginException: No implementation found for method getAll"
description: "So unterscheiden Sie in Flutter einen Binding-Fehler, einen fehlenden Handler für getAll und einen leeren Speicher bei shared_preferences, ohne Daten zu ändern."
pubDate: 2023-10-30
updatedDate: 2023-11-01
tags:
  - "flutter"
lang: "de"
translationOf: "2023/10/how-to-fix-missingpluginexception-no-implementation-found-for-method-getall"
translatedBy: "claude"
translationDate: 2026-05-01
---

**Haben Sie `shared_preferences` bei laufender App hinzugefügt? Beenden Sie die App vollständig und bauen Sie dieselbe Variante neu.** Tritt der Fehler nur in einem Test oder einer Hintergrundaufgabe auf, prüfen Sie zuerst, wo dieser Code läuft.

`MissingPluginException(No implementation found for method getAll on channel plugins.flutter.io/shared_preferences)`

Beim ersten Lesen kann die ältere API `SharedPreferences.getInstance()` die Methode [`getAll` über einen Methodenkanal aufrufen](https://pub.dev/documentation/shared_preferences_platform_interface/2.4.2/method_channel_shared_preferences/MethodChannelSharedPreferencesStore/getAll.html). Die [Ausnahme](https://api.flutter.dev/flutter/services/MissingPluginException-class.html) bedeutet, dass in dieser Engine kein Plugin den Aufruf verarbeitet hat. Andere Implementierungen können andere Kanäle verwenden.

**Speichern Sie nach einem Lesefehler keine Standardwerte.** Lassen Sie die App und ihre Daten unverändert. Halten Sie Fehler und Stacktrace fest, beheben Sie die Ursache und wiederholen Sie den Lesezugriff. Prüfen Sie einen bekannten Schlüssel, bevor Sie wieder Daten schreiben.

## Den ersten Lesezugriff beim Start prüfen

Benötigen Sie die Einstellungen vor `runApp`, [initialisieren Sie das Binding](https://api.flutter.dev/flutter/widgets/WidgetsFlutterBinding/ensureInitialized.html) vor dem ersten Plugin-Aufruf. Andernfalls übernimmt das `runApp`. Diese `main.dart` zeigt zur Diagnose nur die Anzahl der sichtbaren Schlüssel an. Schlägt das Lesen fehl, wird der Fehler bereits vor `runApp` weitergegeben.

```dart
import 'package:flutter/widgets.dart';
import 'package:shared_preferences/shared_preferences.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  final prefs = await SharedPreferences.getInstance();
  final count = prefs.getKeys().length;
  runApp(Text('$count', textDirection: TextDirection.ltr));
}
```

- **`FlutterError` mit `Binding has not yet been initialized`** trat im Debug-Test ohne die Zeile zur Initialisierung auf. Suchen Sie nach einem früheren Lesezugriff, etwa im Konstruktor eines Dienstes.
- **`MissingPluginException` nach der Initialisierung** bedeutet, dass weiterhin ein Handler für den Aufruf fehlt. Über das Binding kann Dart Nachrichten senden. Es ergänzt keinen nativen Code in der laufenden App.
- **Eine `0` auf dem Bildschirm** bedeutet, dass der Lesezugriff erfolgreich war und keine Schlüssel sichtbar waren. Falls Sie Daten erwarten, prüfen Sie vor dem Schreiben App-ID, Build-Variante, Schlüsselpräfix und Speicherort. Ein Wechsel zu `SharedPreferencesAsync` kann unter Android dazu führen, dass Sie aus DataStore lesen.

## Den nativen Build prüfen

Deklarieren Sie in einer normalen Flutter-App `shared_preferences` in der `pubspec.yaml`. Flutter bindet die Implementierungen für Android und iOS automatisch ein. Wenn nativer Plugin-Code hinzukommt oder sich ändert, beenden Sie die App, führen Sie `flutter pub get` aus, bauen Sie dieselbe Variante neu und starten Sie sie. [Hot Reload und Hot Restart](https://docs.flutter.dev/packages-and-plugins/using-packages) aktualisieren nur den Dart-Code. Suchen Sie in den Build- und Startprotokollen nach dem ersten Plugin-Fehler.

Meldet Gradle einen `minSdk`-Konflikt, prüfen Sie die Version in der `pubspec.lock`. [Das Android-Plugin in Version 2.5.5](https://github.com/flutter/packages/blob/shared_preferences_android-v2.5.5/packages/shared_preferences/shared_preferences_android/android/build.gradle.kts) legt `minSdk = 24` fest. Das ist eine Voraussetzung für den Build. Eine Änderung von `minSdk` registriert keinen Handler in einer laufenden App.

Tritt der Fehler nur im Release-Build auf, vergleichen Sie Einstiegspunkt, Build-Variante und Protokolle der Plugin-Registrierung mit dem Debug-Build. Lassen Sie die R8-Einstellungen unverändert. Prüfen Sie [eine gezielte Keep-Regel](https://developer.android.com/topic/performance/app-optimization/keep-rules-best-practices) erst, wenn Sie feststellen können, welchen Code der Optimierer entfernt oder umbenannt hat.

## Die aufrufende Engine ermitteln

Klappt das Lesen auf dem Hauptbildschirm, aber in einer zweiten `FlutterEngine` schlägt es fehl? Suchen Sie im generierten Code für die Plugin-Registrierung nach `SharedPreferencesPlugin`. Prüfen Sie, ob die Registrierung in der betroffenen Engine erfolgreich war. Ein Aufruf von `registerWith()` in Dart kann den fehlenden nativen Handler nicht installieren.

- Wenn unter Android die [`FlutterActivity`](https://api.flutter.dev/javadoc/io/flutter/embedding/android/FlutterActivity.html#configureFlutterEngine(io.flutter.embedding.engine.FlutterEngine)) die Engine erstellt und Sie `configureFlutterEngine` überschreiben, behalten Sie den Aufruf von `super.configureFlutterEngine(flutterEngine)` bei. Bei einer extern bereitgestellten Engine prüfen Sie den Code, der sie erstellt.
- Wenn Sie [Flutter in eine iOS-App einbetten](https://docs.flutter.dev/add-to-app/ios/add-flutter-screen), prüfen Sie, ob `GeneratedPluginRegistrant` für die Engine dieses Bildschirms läuft. Vermeiden Sie eine doppelte Registrierung.

## Ausführung im Hintergrund prüfen

Richten Sie bei Aufgaben ohne Oberfläche, etwa mit `background_fetch`, den Callback nach den Vorgaben des Schedulers ein. Prüfen Sie die Engine, die er startet. Wenn Sie [selbst ein Isolate erzeugen](https://docs.flutter.dev/perf/isolates#using-platform-plugins-in-isolates), übergeben Sie ihm das `RootIsolateToken` des Root-Isolates und rufen Sie dort `BackgroundIsolateBinaryMessenger.ensureInitialized(token)` auf, bevor Sie Plattformkanäle nutzen.

## Leeren Speicher und Lesefehler getrennt testen

[Unit- und Widget-Tests](https://docs.flutter.dev/testing/plugins-in-tests) laufen ohne die nativen Plugins der App. Für einen leeren Speicher rufen Sie im Test vor dem ersten Lesen [`SharedPreferences.setMockInitialValues({})`](https://pub.dev/documentation/shared_preferences/2.5.6/shared_preferences/SharedPreferences/setMockInitialValues.html) auf. Lassen Sie den Lesezugriff in einem separaten Test eine Ausnahme auslösen und prüfen Sie, dass die App nichts schreibt. Prüfen Sie die native Registrierung in einem Integrationstest.

**Geprüft unter macOS arm64** mit `dart analyze` und `flutter test --no-pub`. Die lokalen Tests reproduzierten alle drei Ergebnisse. Nach einem fehlgeschlagenen Aufruf lieferte ein erneuter Lesezugriff mit einem simulierten Handler einen vorhandenen Schlüssel. Es gab keinen Android- oder iOS-Build.

Flutter 3.44.8, Dart 3.12.2, [`shared_preferences` 2.5.6](https://pub.dev/packages/shared_preferences/versions/2.5.6), [`shared_preferences_android` 2.5.5](https://pub.dev/packages/shared_preferences_android/versions/2.5.5), [`shared_preferences_foundation` 2.5.7](https://pub.dev/packages/shared_preferences_foundation/versions/2.5.7), [`shared_preferences_platform_interface` 2.4.2](https://github.com/flutter/packages/blob/shared_preferences_platform_interface-v2.4.2/packages/shared_preferences/shared_preferences_platform_interface/lib/method_channel_shared_preferences.dart), `jni` 1.1.2.
