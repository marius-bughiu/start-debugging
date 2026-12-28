---
title: "Solución: A restricted method in java.lang.System has been called en una compilación Gradle de Flutter"
description: "Localiza el origen de la advertencia de acceso nativo de JDK 24+ en Flutter. Comprueba la clase, la ruta del JAR, la JVM y el classpath del script de Gradle."
pubDate: 2026-08-22
updatedDate: 2026-12-28
template: error-page
tags:
  - "errors"
  - "flutter"
  - "android"
  - "gradle"
  - "jdk"
lang: "es"
translationOf: "2026/08/fix-a-restricted-method-in-java-lang-system-has-been-called-in-a-flutter-gradle-build"
translatedBy: "claude"
translationDate: 2026-08-22
---

La advertencia de [JEP 472](https://openjdk.org/jeps/472) indica que un módulo llamó a `System.load` o `System.loadLibrary` sin tener habilitado el acceso nativo. En modo `warn` la JVM permite la llamada. Si la compilación falló, busca por separado el error que la detuvo. Fíjate en **la clase que hizo la llamada y la ruta del JAR en la segunda línea** y averigua qué JVM emitió la advertencia.

Las mediciones originales se hicieron en Windows 11 con Flutter 3.44.2 stable (revisión `c9a6c48423`), Gradle 9.1.0, JDK 26.0.2 (`26.0.2+10-55`) y Microsoft OpenJDK 21.0.11.

## El error en contexto

```text
WARNING: A restricted method in java.lang.System has been called
WARNING: java.lang.System::load has been called by net.rubygrapefruit.platform.internal.NativeLibraryLoader in an unnamed module (file:/C:/Users/mariu/.gradle/wrapper/dists/gradle-9.1.0-all/7wzd0jkjit61aq2p43wpjgij9/gradle-9.1.0/lib/native-platform-0.22-milestone-28.jar)
WARNING: Use --enable-native-access=ALL-UNNAMED to avoid a warning for callers in this module
WARNING: Restricted methods will be blocked in a future release unless native access is enabled
```

En este caso, `net.rubygrapefruit.platform.internal.NativeLibraryLoader` llamó a `System::load` desde el JAR `native-platform` de la distribución de Gradle 9.1.0. Si se pasa el nombre de la biblioteca, aparece `System::loadLibrary`. Si ves `com.sun.jna.Native`, la llamada procede de JNA. Varias herramientas pueden cargar esa biblioteca.

## ¿Qué significa "a restricted method in java.lang.System has been called"?

JEP 472, entregado en JDK 24, convirtió `System::load`, `System::loadLibrary`, `Runtime::load` y `Runtime::loadLibrary` en métodos restringidos, y volvió una operación restringida el enlazar un método `native` de JNI. Restringido significa que la JVM exige una habilitación explícita antes de que el código salga fuera del runtime, porque una biblioteca nativa defectuosa puede corromper el heap de formas que la JVM no puede reportar.

La JVM comprueba si el módulo que hace la llamada tiene acceso nativo. En modo `warn`, si falta el permiso, emite la advertencia.

La advertencia aparece **una vez por módulo llamante** en esa JVM. Este bucle intenta cargar la misma biblioteca tres veces.

```java
// JDK 26.0.2, plain javac, no flags
public class MultiProbe {
    public static void main(String[] args) {
        for (int i = 0; i < 3; i++) {
            try { System.load("C:/Windows/System32/winhttp.dll"); }
            catch (Throwable t) { /* ignore */ }
        }
        System.out.println("DONE-MULTI");
    }
}
```

La prueba imprimió un bloque de advertencia seguido de `DONE-MULTI`. Varios módulos o JVM pueden generar bloques repetidos en el registro, incluso si la ruta del JAR es la misma.

En JDK 26.0.2 la salida con `--illegal-native-access=warn` coincidió con la salida predeterminada.

Y la última línea es un pronóstico, no un aviso de obsolescencia sobre tu código. "Blocked in a future release" se refiere a un JDK futuro, no a un Gradle o un Flutter futuro.

## ¿Qué versiones de JDK imprimen esto, y por qué JDK 21 no?

JDK 24 es el piso. Esta advertencia no existe en JDK 21 ni en 17. Ejecutar la misma prueba en Microsoft OpenJDK 21.0.11 imprime `DONE-MULTI` y nada más.

Conviene ser preciso aquí porque la restricción llegó en dos olas. JDK 22 y 23 advierten sobre métodos restringidos en la Foreign Function and Memory API, así que el mensaje nombra `java.lang.foreign.Linker` o similar. La mitad correspondiente a JNI, que es la variante `java.lang.System::load` sobre la que estás leyendo, llegó en JDK 24. Si tu advertencia nombra `java.lang.System`, estás en JDK 24 o posterior.

Eso importa para Flutter porque Flutter no elige el JDK más nuevo de tu máquina. Resuelve uno, en este orden, según `packages/flutter_tools/lib/src/android/java.dart`:

1. La ruta almacenada por `flutter config --jdk-dir`.
2. El JBR incluido con Android Studio.
3. `JAVA_HOME`.
4. El primer `java` en el `PATH`.

Comprueba con `flutter doctor --verbose` qué ejecutable de Java y qué versión eligió Flutter. El daemon de Gradle o un worker pueden usar otro JDK.

## ¿Gradle ya pasa --enable-native-access a su daemon?

En Gradle 8.14 y 9.1.0 depende del JDK de destino y de los servicios nativos. El bytecode de `org.gradle.internal.jvm.JpmsConfiguration` mostró la misma lógica en `gradle-base-services-8.14.jar` y `gradle-base-services-9.1.0.jar`. `forDaemonProcesses(int, boolean)` y `forWorkerProcesses(int, boolean)` comparan la versión de Java objetivo contra `24`, y cuando es 24 o superior y el booleano es verdadero devuelven una lista que contiene `--enable-native-access=ALL-UNNAMED`. Quienes las llaman, `DefaultDaemonStarter` y `DefaultWorkerProcessBuilder`, pasan `NativeServices.NativeServicesMode.isPotentiallyEnabled()` como ese booleano.

Durante la compilación, busca el identificador de proceso del registro en la salida de `jps -l`. Sustituye `<pid>` por ese número para consultar localmente la versión de la JVM y los argumentos de inicio.

```bash
# JDK 26.0.2 jcmd against a running Gradle 9.1.0 daemon
jps -l
jcmd <pid> VM.version
jcmd <pid> VM.command_line
```

En un daemon de Gradle 9.1.0 corriendo sobre JDK 26.0.2 eso imprime, entre las entradas `--add-opens`, un único `--enable-native-access=ALL-UNNAMED`. Vale la pena conocer dos consecuencias:

- Definir tu propio `org.gradle.jvmargs` no lo sobrescribe. Con `org.gradle.jvmargs=-Xmx4G -XX:MaxMetaspaceSize=2G` en `gradle.properties`, la línea de comandos del daemon sigue llevando `-Xmx4G`, `-XX:MaxMetaspaceSize=2G` **y** `--enable-native-access=ALL-UNNAMED`. Esto importa especialmente en Flutter, porque la plantilla de la app trae una línea `org.gradle.jvmargs` no vacía por defecto.
- Definir `org.gradle.native=false` sí lo elimina, porque `isPotentiallyEnabled()` devuelve falso. Eso no es una solución, es Gradle apagando su integración nativa por completo, y con ella pierdes la vigilancia del sistema de archivos.

Estas observaciones corresponden al daemon examinado. Un cliente de la Tooling API, como un IDE, se ejecuta en su propia JVM y también puede usar JNI, como explican las notas de Gradle 8.14.

## ¿Qué JVM de la compilación está imprimiendo la advertencia?

**Identifica el proceso.** Busca en el registro detallado los mensajes de inicio y de ejecución de tareas que rodean la advertencia. Usa el PID o el registro de cada proceso para distinguir entre el cliente de Gradle, el daemon y los workers que se ejecutan por separado. Si se mezcla la salida de varios procesos, la segunda línea por sí sola no identifica la JVM.

**Comprueba la ruta completa del JAR.** La propia distribución de Gradle 9.1.0 incluye `gradle-9.1.0/lib/plugins/jna-5.17.0.jar`. Una ruta bajo `~/.gradle/caches/modules-2/` indica dónde guardó Gradle un artefacto. Ni el nombre del archivo de JNA ni la ruta de la caché demuestran que un plugin lo haya cargado.

**Consulta el classpath del script de compilación.** En una app Android puede faltar la configuración `runtimeClasspath`. `debugRuntimeClasspath` muestra las dependencias de ejecución de la variante de depuración de la app. No identifica qué plugin de compilación usa JNA. La guía [Viewing Dependencies](https://docs.gradle.org/current/userguide/viewing_debugging_dependencies.html#sec:listing-dependencies) de Gradle explica cómo `buildEnvironment` muestra las dependencias declaradas en la configuración `classpath` del bloque `buildscript` del proyecto seleccionado.

Ejecuta el wrapper desde `android/`. En macOS o Linux, usa el siguiente comando.

```bash
./gradlew :app:buildEnvironment
```

En Windows PowerShell, usa el archivo por lotes del mismo directorio.

```powershell
.\gradlew.bat :app:buildEnvironment
```

**Si aparece `net.java.dev.jna:jna`**, sigue el árbol hasta la dependencia que incorporó JNA. Compara la versión seleccionada con la ruta del JAR de la advertencia. Aunque coincidan, el informe no demuestra qué JVM cargó esa copia.

**Si JNA no aparece**, compara la ruta con la de la distribución de Gradle. El informe solo cubre `:app`. Si el registro apunta a otro proyecto o a una compilación incluida por separado, revisa las dependencias de su propio script. Si es un worker en otra JVM, comprueba su comando de inicio y su classpath. Si la configuración falla antes de generar el informe, empieza por ese error.

## ¿Cómo elimino la advertencia?

**Comprueba primero la compatibilidad.** Para ejecutar Gradle, Java 24 requiere Gradle 8.14 o posterior, Java 25 requiere 9.1.0 o posterior y Java 26 requiere 9.4.0 o posterior. El proyecto de Flutter 3.44.2 usaba Gradle 9.1.0, AGP 9.0.1 y Kotlin 2.3.20. Antes de cambiar `android/gradle/wrapper/gradle-wrapper.properties`, comprueba que las demás herramientas admitan esa versión. Esta es la URL del wrapper para Gradle 9.4.0.

```properties
# Flutter 3.44.2 default is gradle-9.1.0-all; 9.4.0+ is required for JDK 26
distributionUrl=https\://services.gradle.org/distributions/gradle-9.4.0-all.zip
```

La compilación original con Gradle 9.1.0 y JDK 26.0.2 falló por otro error.

```text
BUG! exception in phase 'semantic analysis' in source unit '_BuildScript_' Unsupported class file major version 70
```

Flutter reconoce ese caso. `gradle_errors.dart` coincide con `Unsupported class file major version\s+\d+` e imprime un recuadro diciéndote que tu versión de Gradle es incompatible con la versión de Java que Flutter está usando, con un puntero a `flutter doctor --verbose`.

**Revisa la herramienta que inicia esa JVM.** Busca una actualización compatible o consulta la documentación de sus responsables. Si Flutter eligió un JDK inesperado, revisa el orden de selección anterior. Los argumentos del daemon no configuran la JVM de un cliente independiente.

Mantén restringido el acceso nativo. `--enable-native-access=ALL-UNNAMED` lo concede a todo el código del classpath de esa JVM. No copies esa opción en `org.gradle.jvmargs`, `kotlin.daemon.jvmargs` ni `GRADLE_OPTS` para silenciar la advertencia.

## ¿Es seguro poner --illegal-native-access=allow en gradle.properties?

No. También puede impedir que se inicie la JVM de un compañero.

`--illegal-native-access` se introdujo junto con JEP 472 en JDK 24. En JDK 21 no existe, y una opción `-` desconocida es fatal al arrancar la JVM:

```text
Unrecognized option: --illegal-native-access=deny
Error: Could not create the Java Virtual Machine.
Error: A fatal exception has occurred. Program will exit.
```

Evita `--illegal-native-access` en la configuración compartida. El modo `allow` relaja las restricciones y JEP 472 lo describe como temporal.

## ¿Qué pasa cuando la advertencia se convierte en error?

En la prueba con JDK 26.0.2 y `--illegal-native-access=deny`, la carga de la biblioteca nativa de Gradle produjo esta excepción.

```text
Exception in thread "main" net.rubygrapefruit.platform.NativeException: Failed to load native library 'native-platform.dll' for Windows 11 amd64.
	at net.rubygrapefruit.platform.internal.NativeLibraryLoader.load(NativeLibraryLoader.java:67)
	at net.rubygrapefruit.platform.Native.init(Native.java:60)
Caused by: java.lang.IllegalCallerException: Illegal native access from an unnamed module (file:/C:/.../gradle-9.1.0/lib/native-platform-0.22-milestone-28.jar)
	at java.base/java.lang.Module.ensureNativeAccess(Module.java:311)
	at java.base/java.lang.System$1.ensureNativeAccess(System.java:2110)
```

La biblioteca informó de un fallo al cargar la DLL. Busca `IllegalCallerException` en la cadena de excepciones `Caused by` para ver por qué el JDK rechazó la llamada.

## Relacionado

- [Toolchain installation does not provide the required capabilities: \[JAVA_COMPILER\]](/es/2026/08/fix-toolchain-installation-does-not-provide-the-required-capabilities-in-flutter/) cubre la otra mitad de la historia del JDK en Flutter, donde Gradle resuelve un JRE en lugar de un JDK.
- [Gradle task assembleDebug failed with exit code 1](/es/2026/07/fix-gradle-task-assembledebug-failed-with-exit-code-1-in-flutter/) recorre cómo sacar el error real de un registro de compilación Android de Flutter.
- [flutter doctor reporta que falta el componente cmdline-tools](/es/2026/08/fix-flutter-doctor-cmdline-tools-component-is-missing/) es el complemento para cuando el propio `flutter doctor --verbose` no está contento.
- [La UI de Flutter se superpone a la barra de navegación de Android tras apuntar a SDK 35](/es/2026/08/fix-flutter-ui-overlaps-the-android-navigation-bar-after-targeting-sdk-35/) es otro caso donde un cambio de la plataforma Android aparece tarde en un proyecto Flutter.

## Fuentes

- [JEP 472: Prepare to Restrict the Use of JNI](https://openjdk.org/jeps/472), que define los métodos restringidos y la habilitación `--enable-native-access`.
- [JDK 24: Prepares Restricted Native Access](https://inside.java/2024/12/09/quality-heads-up/) en Inside Java, la nota de difusión de calidad para el cambio de JDK 24.
- [Matriz de compatibilidad de Java en Gradle](https://docs.gradle.org/current/userguide/compatibility.html), para la versión de Gradle requerida por cada release de Java.
- [Notas de la versión Gradle 8.14](https://docs.gradle.org/8.14/release-notes.html), que agregan soporte del daemon para Java 24 y señalan el requisito de JNI de la propia Tooling API.
- Fuentes de Flutter 3.44.2: `packages/flutter_tools/lib/src/android/java.dart` para el orden de resolución del JDK y `packages/flutter_tools/lib/src/android/gradle_errors.dart` para el manejador de la versión de class file.
