---
title: "Как исправить: MissingPluginException: No implementation found for method getAll"
description: "Как отличить ошибку инициализации Flutter от отсутствия обработчика getAll и пустого хранилища shared_preferences, не перезаписывая настройки."
pubDate: 2023-10-30
updatedDate: 2023-11-01
tags:
  - "flutter"
lang: "ru"
translationOf: "2023/10/how-to-fix-missingpluginexception-no-implementation-found-for-method-getall"
translatedBy: "claude"
translationDate: 2026-05-01
---

**Если вы добавили `shared_preferences` в уже запущенное приложение, полностью остановите его и заново соберите тот же вариант.** Если ошибка возникает только в тесте или фоновой задаче, сначала выясните, где выполняется этот код.

`MissingPluginException(No implementation found for method getAll on channel plugins.flutter.io/shared_preferences)`

При первом чтении старый API `SharedPreferences.getInstance()` может вызвать [`getAll` через канал методов](https://pub.dev/documentation/shared_preferences_platform_interface/2.4.2/method_channel_shared_preferences/MethodChannelSharedPreferencesStore/getAll.html). Это [исключение](https://api.flutter.dev/flutter/services/MissingPluginException-class.html) означает, что в данном экземпляре движка ни один плагин не обработал вызов. Другие реализации могут использовать другие каналы.

**Если чтение завершилось ошибкой, не сохраняйте значения по умолчанию.** Сохраните приложение и его данные. Зафиксируйте ошибку и стек вызовов, устраните причину сбоя и повторите чтение. Прежде чем возобновить запись, проверьте ключ, значение которого вам известно.

## Проверьте первое чтение при запуске

Если настройки нужны до вызова `runApp`, [инициализируйте привязку Flutter](https://api.flutter.dev/flutter/widgets/WidgetsFlutterBinding/ensureInitialized.html) до первого обращения к плагину. В остальных случаях это делает `runApp`. Этот диагностический пример для `main.dart` выводит только число видимых ключей. При ошибке чтения исключение передаётся вызывающему коду до вызова `runApp`.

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

- **`FlutterError` с сообщением `Binding has not yet been initialized`** возникла в тесте в режиме отладки без строки инициализации. Проверьте, нет ли более раннего чтения, например в конструкторе сервиса.
- **`MissingPluginException` после инициализации** означает, что у вызова по-прежнему нет обработчика. Инициализация позволяет Dart отправлять сообщения. Она не добавляет нативный код в запущенное приложение.
- **`0` на экране** означает, что чтение прошло успешно, но видимых ключей нет. Если вы ожидали найти данные, перед записью проверьте идентификатор приложения, вариант сборки, префикс ключей и хранилище. При переходе на `SharedPreferencesAsync` на Android данные могут читаться уже из DataStore.

## Проверьте нативную сборку

В обычном приложении Flutter укажите `shared_preferences` в `pubspec.yaml`. Flutter автоматически подключит реализации для Android и iOS. После добавления или изменения нативного кода плагина остановите приложение, выполните `flutter pub get`, заново соберите и запустите тот же вариант. [Hot reload и hot restart](https://docs.flutter.dev/packages-and-plugins/using-packages) обновляют только код Dart. Найдите первую ошибку плагина в журналах сборки и запуска.

Если Gradle сообщает о конфликте `minSdk`, проверьте версию в `pubspec.lock`. В [плагине Android версии 2.5.5](https://github.com/flutter/packages/blob/shared_preferences_android-v2.5.5/packages/shared_preferences/shared_preferences_android/android/build.gradle.kts) указано `minSdk = 24`. Это требование к сборке. Изменение `minSdk` не зарегистрирует обработчик в уже работающем приложении.

Если ошибка возникает только в релизной сборке, сравните точку входа, вариант приложения и логи регистрации плагина с отладочной сборкой. Оставьте настройки R8 без изменений. Рассматривайте [узкое правило сохранения кода](https://developer.android.com/topic/performance/app-optimization/keep-rules-best-practices), только если удалось выяснить, какой именно код оптимизатор удалил или переименовал.

## Определите, какой движок отправил вызов

Если на главном экране настройки читаются, а в другом экземпляре `FlutterEngine` чтение завершается ошибкой, найдите `SharedPreferencesPlugin` в сгенерированном коде регистрации плагинов. Убедитесь, что регистрация прошла успешно именно в том экземпляре, где возникает ошибка. Вызов `registerWith()` из Dart не установит недостающий нативный обработчик.

- Если на Android движок создаёт [`FlutterActivity`](https://api.flutter.dev/javadoc/io/flutter/embedding/android/FlutterActivity.html#configureFlutterEngine(io.flutter.embedding.engine.FlutterEngine)) и вы переопределяете `configureFlutterEngine`, сохраните вызов `super.configureFlutterEngine(flutterEngine)`. Если движок передаётся извне, проверьте код, который его создаёт.
- При [встраивании Flutter в приложение для iOS](https://docs.flutter.dev/add-to-app/ios/add-flutter-screen) убедитесь, что `GeneratedPluginRegistrant` вызывается для движка нужного экрана. Избегайте повторной регистрации плагинов.

## Проверьте выполнение в фоне

Для задачи без интерфейса, например в `background_fetch`, настройте обратный вызов по инструкции планировщика и проверьте движок, который он запускает. Если вы [сами создаёте изолят](https://docs.flutter.dev/perf/isolates#using-platform-plugins-in-isolates), передайте ему `RootIsolateToken` корневого изолята. В новом изоляте вызовите `BackgroundIsolateBinaryMessenger.ensureInitialized(token)` до обращения к платформенным каналам.

## Проверяйте пустое хранилище и ошибку чтения отдельно

В [модульных тестах и тестах виджетов](https://docs.flutter.dev/testing/plugins-in-tests) нативные плагины приложения недоступны. Чтобы имитировать пустое хранилище, вызовите [`SharedPreferences.setMockInitialValues({})`](https://pub.dev/documentation/shared_preferences/2.5.6/shared_preferences/SharedPreferences/setMockInitialValues.html) до первого чтения в тесте. В отдельном тесте смоделируйте исключение при чтении и убедитесь, что приложение ничего не записывает. Регистрацию нативного плагина проверьте в интеграционном тесте.

**Проверено на macOS arm64** командами `dart analyze` и `flutter test --no-pub`. Локальные тесты воспроизвели все три результата. После сбоя повторное чтение с имитацией обработчика вернуло один существующий ключ. Сборки для Android и iOS не запускались.

Flutter 3.44.8, Dart 3.12.2, [`shared_preferences` 2.5.6](https://pub.dev/packages/shared_preferences/versions/2.5.6), [`shared_preferences_android` 2.5.5](https://pub.dev/packages/shared_preferences_android/versions/2.5.5), [`shared_preferences_foundation` 2.5.7](https://pub.dev/packages/shared_preferences_foundation/versions/2.5.7), [`shared_preferences_platform_interface` 2.4.2](https://github.com/flutter/packages/blob/shared_preferences_platform_interface-v2.4.2/packages/shared_preferences/shared_preferences_platform_interface/lib/method_channel_shared_preferences.dart), `jni` 1.1.2.
