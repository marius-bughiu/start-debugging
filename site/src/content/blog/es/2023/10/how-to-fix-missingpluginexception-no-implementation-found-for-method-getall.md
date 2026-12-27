---
title: "Cómo arreglar: MissingPluginException: No implementation found for method getAll"
description: "Distingue un fallo del binding de Flutter, una llamada a getAll sin controlador y un almacén vacío de shared_preferences sin sobrescribir tus ajustes."
pubDate: 2023-10-30
updatedDate: 2026-12-27
tags:
  - "flutter"
lang: "es"
translationOf: "2023/10/how-to-fix-missingpluginexception-no-implementation-found-for-method-getall"
translatedBy: "claude"
translationDate: 2026-05-01
---

**Si acabas de añadir `shared_preferences` con la app en marcha, detén la ejecución por completo y vuelve a compilar el mismo destino.** Si el error solo aparece en una prueba o en una tarea en segundo plano, comprueba primero dónde se ejecuta ese código.

`MissingPluginException(No implementation found for method getAll on channel plugins.flutter.io/shared_preferences)`

En la primera lectura, la API clásica `SharedPreferences.getInstance()` puede llamar a [`getAll` a través de un canal de métodos](https://pub.dev/documentation/shared_preferences_platform_interface/2.4.2/method_channel_shared_preferences/MethodChannelSharedPreferencesStore/getAll.html). Esta [excepción](https://api.flutter.dev/flutter/services/MissingPluginException-class.html) indica que ningún plugin atendió la llamada en ese motor. Otras implementaciones pueden usar canales distintos.

**Si falla la lectura, no guardes los valores predeterminados.** Conserva la app y sus datos. Anota el error y la traza de la pila, corrige el fallo y repite la lectura. Comprueba una clave conocida antes de volver a escribir.

## Comprueba la primera lectura al arrancar

Si necesitas las preferencias antes de `runApp`, [inicializa el binding](https://api.flutter.dev/flutter/widgets/WidgetsFlutterBinding/ensureInitialized.html) antes de la primera llamada al plugin. En caso contrario, `runApp` lo inicializa por ti. Este `main.dart` de diagnóstico solo muestra el número de claves visibles. Si falla la lectura, el error se propaga antes de llegar a `runApp`.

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

- **`FlutterError` con `Binding has not yet been initialized`** apareció al omitir la línea de inicialización en una prueba en modo debug. Busca una lectura anterior, por ejemplo en el constructor de un servicio.
- **`MissingPluginException` tras la inicialización** indica que la llamada sigue sin tener un controlador. El binding proporciona a Dart un medio para enviar mensajes. No añade código nativo a la app en ejecución.
- **Un `0` en pantalla** indica que la lectura se completó sin encontrar claves visibles. Si esperabas datos, comprueba el identificador de la app, la variante de compilación, el prefijo de las claves y el almacén antes de escribir. Al pasar a `SharedPreferencesAsync` en Android podrías estar leyendo de DataStore.

## Comprueba la compilación nativa

En una app Flutter estándar, declara `shared_preferences` en `pubspec.yaml`. Flutter incluye automáticamente las implementaciones de Android e iOS. Tras añadir o modificar código nativo del plugin, detén la app, ejecuta `flutter pub get` y vuelve a compilar y ejecutar la misma variante. [Hot reload y hot restart](https://docs.flutter.dev/packages-and-plugins/using-packages) solo actualizan el código Dart. Busca el primer error del plugin en los registros de compilación y arranque.

Si Gradle detecta un conflicto de `minSdk`, consulta la versión resuelta en `pubspec.lock`. [La versión 2.5.5 del plugin de Android](https://github.com/flutter/packages/blob/shared_preferences_android-v2.5.5/packages/shared_preferences/shared_preferences_android/android/build.gradle.kts) declara `minSdk = 24`. Es un requisito de compilación. Cambiar `minSdk` no registra ningún controlador en una app que ya se ejecuta.

Si solo falla en release, compara el punto de entrada, la variante y los mensajes de registro del plugin con los de debug. Mantén la configuración de R8. Considera [una regla de conservación específica](https://developer.android.com/topic/performance/app-optimization/keep-rules-best-practices) solo si identificas código que el optimizador ha eliminado o renombrado.

## Identifica el motor que hizo la llamada

Si las preferencias se cargan en la pantalla principal pero fallan en otro `FlutterEngine`, busca `SharedPreferencesPlugin` en el código generado para registrar los plugins. Comprueba que el registro se completó en el motor que falla. Llamar a `registerWith()` en Dart no instala el controlador nativo que falta.

- En Android, si [`FlutterActivity`](https://api.flutter.dev/javadoc/io/flutter/embedding/android/FlutterActivity.html#configureFlutterEngine(io.flutter.embedding.engine.FlutterEngine)) crea el motor y sobrescribes `configureFlutterEngine`, conserva la llamada a `super.configureFlutterEngine(flutterEngine)`. Si proporcionas el motor desde fuera, revisa el código que lo crea.
- Si [integras Flutter en una app de iOS](https://docs.flutter.dev/add-to-app/ios/add-flutter-screen), comprueba que `GeneratedPluginRegistrant` se ejecuta para el motor de esa pantalla. Evita registrar los plugins dos veces.

## Revisa la ejecución en segundo plano

Para una tarea sin interfaz como las de `background_fetch`, sigue las instrucciones del programador de tareas para configurar el callback y comprueba el motor que inicia. Si [creas un isolate](https://docs.flutter.dev/perf/isolates#using-platform-plugins-in-isolates), pásale el `RootIsolateToken` del isolate raíz y llama allí a `BackgroundIsolateBinaryMessenger.ensureInitialized(token)` antes de usar canales de plataforma.

## Prueba por separado una lectura vacía y una fallida

Las [pruebas unitarias y de widgets](https://docs.flutter.dev/testing/plugins-in-tests) se ejecutan sin los plugins nativos de la app. Para simular un almacén vacío, llama a [`SharedPreferences.setMockInitialValues({})`](https://pub.dev/documentation/shared_preferences/2.5.6/shared_preferences/SharedPreferences/setMockInitialValues.html) antes de la primera lectura de esa prueba. En otra prueba, haz que la lectura lance una excepción y comprueba que la app no escribe nada. Verifica el registro nativo con una prueba de integración.

**Verificado en macOS arm64** con `dart analyze` y `flutter test --no-pub`. Las pruebas locales reprodujeron los tres resultados. Tras el fallo, se repitió la lectura con un controlador simulado y se obtuvo una clave existente. No se compiló la app para Android ni para iOS.

Flutter 3.44.8, Dart 3.12.2, [`shared_preferences` 2.5.6](https://pub.dev/packages/shared_preferences/versions/2.5.6), [`shared_preferences_android` 2.5.5](https://pub.dev/packages/shared_preferences_android/versions/2.5.5), [`shared_preferences_foundation` 2.5.7](https://pub.dev/packages/shared_preferences_foundation/versions/2.5.7), [`shared_preferences_platform_interface` 2.4.2](https://github.com/flutter/packages/blob/shared_preferences_platform_interface-v2.4.2/packages/shared_preferences/shared_preferences_platform_interface/lib/method_channel_shared_preferences.dart), `jni` 1.1.2.
