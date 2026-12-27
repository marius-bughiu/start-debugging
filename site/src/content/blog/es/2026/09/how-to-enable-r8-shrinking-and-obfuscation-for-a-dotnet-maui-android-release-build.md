---
title: "Cómo habilitar la reducción y ofuscación con R8 en una compilación Release de .NET MAUI para Android"
description: "Activa R8 en compilaciones Release de .NET MAUI para Android. Compara AndroidR8ObfuscationMode en .NET 10 y 11 y comprueba las reglas y los metadatos."
pubDate: 2026-09-13
template: how-to
tags:
  - "dotnet-maui"
  - "android"
  - "r8"
  - "dotnet-11"
  - "dotnet-10"
  - "google-play"
lang: "es"
translationOf: "2026/09/how-to-enable-r8-shrinking-and-obfuscation-for-a-dotnet-maui-android-release-build"
translatedBy: "claude"
translationDate: 2026-09-13
---

**Para Android en Release**, establece `AndroidLinkTool` en `r8` en el archivo `.csproj` de tu app MAUI. En .NET 10 con el paquete de Android [36.1.118](https://github.com/dotnet/android/releases/tag/36.1.118), establece también `AndroidR8ObfuscationMode` en `private-members` para activar la optimización y la ofuscación selectiva. En .NET 11 con [37.2.31](https://github.com/dotnet/android/releases/tag/37.2.31), ese modo ya es el predeterminado. Mantén activado el recorte de código administrado en ambos paquetes.

El modo por sí solo no activa R8. Un proyecto puede mostrar `private-members` y seguir usando D8. Comprueba ambas propiedades para el destino Android y luego la salida de esa misma compilación.

## Qué toca R8 en una app MAUI y qué no

Un paquete Android de MAUI contiene dos tipos de código, y cada uno lo reduce una herramienta distinta:

- **Código administrado** (tu C#, MAUI, la BCL): lo recorta ILLink cuando `PublishTrimmed` es `true`. R8 nunca lo ve. Ofuscar C# es un problema aparte que R8 no puede resolver.
- El **bytecode de Java y Kotlin** de las bibliotecas y los wrappers Java generados se convierte en `classes*.dex`. En una compilación MAUI estándar, D8 genera DEX sin reducir el código. R8 puede eliminar código sin usar, optimizarlo y renombrar los miembros que permitan las reglas.

## El cambio mínimo en el proyecto

En **.NET 10** con .NET para Android 36.1.118 el modo predeterminado es `disabled`. Agrega este grupo dentro del elemento `Project` existente. Si ahí ya tienes `AndroidLinkTool` en `r8`, basta con agregar el modo.

```xml
<PropertyGroup Condition="'$(Configuration)' == 'Release' And
    $([MSBuild]::GetTargetPlatformIdentifier('$(TargetFramework)')) == 'android'">
  <AndroidLinkTool>r8</AndroidLinkTool>
  <AndroidR8ObfuscationMode>private-members</AndroidR8ObfuscationMode>
</PropertyGroup>
```

En **.NET 11** con .NET para Android 37.2.31 basta con el siguiente grupo. Para usar el valor predeterminado `private-members`, quita cualquier asignación de `disabled` en el proyecto o en el proceso de compilación.

```xml
<PropertyGroup Condition="'$(Configuration)' == 'Release' And
    $([MSBuild]::GetTargetPlatformIdentifier('$(TargetFramework)')) == 'android'">
  <AndroidLinkTool>r8</AndroidLinkTool>
</PropertyGroup>
```

## Qué hace el SDK cuando estableces AndroidLinkTool

En ambos paquetes, `Xamarin.Android.Common.targets` establece `AndroidEnableProguard` al seleccionar R8. Deja `EnableProguard` sin definir. `Xamarin.Android.D8.targets` también puede invocar R8 solo para multidex, así que comprueba `EnableShrinking` en la tarea. Incluso con R8, `AndroidDexTool` puede valer `d8`.

Con R8, `AndroidCreateProguardMappingFile` vale `True` por defecto. La compilación escribe `mapping.txt` en `$(OutputPath)`. Guarda el archivo correspondiente para reconstruir las trazas de Java. Su existencia no demuestra que R8 haya cambiado nombres.

## Cómo protege el recorte administrado los enlaces con Java

Los valores habituales para Android en Release son `PublishTrimmed=true` y `TrimMode=partial`. En 36.1.118 un paso de ILLink genera `proguard_project_references.cfg`. En 37.2.31 la compilación con CoreCLR obtiene esas reglas de los ensamblados procesados por el enlazador. Protegen el código Java al que acceden los enlaces administrados.

Con `PublishTrimmed=false` en estos paquetes, R8 puede ejecutarse aunque falten reglas. Si XA4304 indica que falta el archivo de referencias, reactiva el recorte. Sin esas reglas puede producirse una `ClassNotFoundException` en tiempo de ejecución. [La guía de MAUI de Microsoft](https://learn.microsoft.com/en-us/dotnet/maui/android/deployment/google-play-requirements?view=net-maui-10.0) recomienda las actualizaciones de mantenimiento. [36.1.135](https://github.com/dotnet/android/releases/tag/36.1.135) corrige la conservación de campos Java enlazados en .NET 10. En .NET 11, usa [37.2.65](https://github.com/dotnet/android/releases/tag/37.2.65) o posterior si necesitas generar estas reglas sin recorte.

## Qué archivos de configuración recibe realmente R8

Deja vacío `$(ProguardConfigFiles)`. Asignarle un valor **sustituye** la lista predeterminada de `_CalculateProguardConfigurationFiles`. Para agregar reglas, usa `@(ProguardConfiguration)`.

- El paquete elige la configuración base de la tabla de abajo. `proguard_xamarin.cfg` agrega reglas para el entorno de ejecución y los nombres, `proguard_project_references.cfg` cubre los enlaces y `proguard_project_primary.cfg` protege los wrappers Java.
- Revisa las entradas `--pg-conf` de la app y las reglas de consumo de las bibliotecas. En la configuración combinada, `-dontobfuscate` desactiva el cambio de nombres en toda la app y `-dontoptimize` desactiva la optimización.

## Por qué los paquetes anteriores conservaban los nombres Java

El 13 de septiembre de 2026 la guía cubría 36.1.69 (.NET 10) y 37.0.0-rc.1.2257 (.NET 11 RC 1). Ambos insertaban `-dontobfuscate` en `proguard_xamarin.cfg` y carecían del selector de modo. Usa un paquete compatible. Modificar el SDK instalado o eliminar las reglas generadas puede romper las búsquedas por nombre mediante JNI.

## Cómo afecta AndroidR8ObfuscationMode a R8

Ambos modos eliminan código Java sin usar. `disabled` desactiva la ofuscación y usa una configuración base con `-dontoptimize`. `private-members` activa la optimización. Con `AndroidLinkTool=r8`, un modo no admitido provoca XA1050.

| Modo | Ofuscación | Base de optimización | Valor por defecto |
|---|---|---|---|
| `disabled` | ninguna, se conservan todos los nombres Java | `proguard-android.txt` | .NET 10 (36.1.118) |
| `private-members` | pueden cambiar los nombres de miembros privados y con acceso de paquete | `proguard-android-optimize.txt` | .NET 11 (37.2.31) |

En el modo `private-members`, la tarea de R8 escribe estas reglas en lugar de `-dontobfuscate`:

```proguard
-keep,allowshrinking,allowoptimization class **
-keepclassmembers,allowshrinking,allowoptimization class ** {
   public protected *;
}
-keep,allowoptimization interface ** {
   public protected *;
}
-keep,allowshrinking class * implements **
```

Las reglas conservan los nombres de clases e interfaces y de los miembros públicos y protegidos para JNI. Otras reglas keep pueden limitar aún más los cambios de nombre. Mantén las reglas generadas.

## Escribir reglas keep que realmente importan

Con los elementos de Android predeterminados, ambos paquetes ya incluyen `proguard.cfg`. Antes de agregar una [regla keep](https://developer.android.com/topic/performance/app-optimization/keep-rules-best-practices), revisa las reglas de la biblioteca. Para usar un archivo aparte solo en Android en Release, crea `Platforms/Android/r8-custom.cfg` y agrega este elemento.

```xml
<ItemGroup Condition="'$(Configuration)' == 'Release' And
    $([MSBuild]::GetTargetPlatformIdentifier('$(TargetFramework)')) == 'android'">
  <ProguardConfiguration Include="Platforms/Android/r8-custom.cfg" />
</ItemGroup>
```

Por ejemplo, si usas reflexión para cargar `com.example.Probe` e invocar su constructor público sin argumentos, conserva solo la clase y ese constructor.

```proguard
-keep class com.example.Probe {
    public <init>();
}
```

Vale la pena agregar temporalmente dos reglas de diagnóstico mientras ajustas esto, porque tu propio archivo `ProguardConfiguration` se trata como configuración de la aplicación y puede usar opciones globales:

```proguard
-printusage r8-usage.txt
-printconfiguration r8-merged.txt
```

Busca reglas demasiado amplias y opciones globales en `r8-merged.txt`, y el código eliminado en `r8-usage.txt`. Quita las líneas de diagnóstico al terminar.

## Trampas que muerden en la práctica

- `AndroidR8IgnoreWarnings` vale `True` por defecto. Revisa la salida detallada en busca de clases ausentes y resuelve las dependencias antes de plantearte silenciar una advertencia concreta.
- Ni `EnableR8` ni `AndroidLinkMode=r8` seleccionan R8. `AndroidLinkMode` controla el enlace administrado. Si aparece XA4304, comprueba también la ruta de `ProguardConfiguration`, incluidas las mayúsculas.
- En .NET 11, [XA4322](https://learn.microsoft.com/en-us/dotnet/android/messages/xa4322) indica que se omitió el `proguard.txt` de una biblioteca por una opción global. Actualiza la biblioteca o agrega las reglas keep necesarias en tu app sin la opción global.
- **R8 cuesta tiempo de compilación.** Espera que las compilaciones Release tarden notablemente más, ya que R8 hace un análisis de programa completo sobre todo el bytecode de AndroidX y de los servicios de Play. Mantenlo solo en Release.

## Comprobar que R8 realmente se ejecutó

Consulta el proyecto con su framework de destino real (usa `net10.0-android` para .NET 10). `NETCoreSdkVersion` identifica el SDK de .NET y `AndroidNETSdkVersion` el paquete de Android.

```bash
dotnet msbuild MyApp.csproj -p:TargetFramework=net11.0-android -p:Configuration=Release \
  -getProperty:NETCoreSdkVersion,AndroidNETSdkVersion,PublishTrimmed,TrimMode \
  -getProperty:AndroidLinkTool,AndroidR8ObfuscationMode
```

1. Con los ejemplos anteriores, las cuatro últimas propiedades deberían valer `true`, `partial`, `r8` y `private-members`. Si ves `disabled`, revisa las importaciones del proyecto y las opciones de la línea de comandos.
2. En el registro binario (`-bl`) de una compilación Release nueva, busca la tarea `R8` bajo `_CompileToDalvik`. Comprueba `EnableShrinking=True`, `ObfuscationMode=private-members` y `proguard-android-optimize.txt`. Si solo se ejecutó `D8`, revisa la condición y el framework de destino.
3. En `obj/Release`, para el mismo framework y entorno de ejecución, compara `proguard/proguard_xamarin.cfg` con el bloque anterior y comprueba que se generó el archivo de referencias. Busca opciones globales en las reglas combinadas. Con `disabled`, busca en su lugar `-dontobfuscate`.
4. Abre el AAB como ZIP. En `BUNDLE-METADATA/com.android.tools/r8.json`, busca `isShrinkingEnabled`, `isOptimizationsEnabled` e `isObfuscationEnabled` en `options`. Los tres valores deberían ser `true`. Indican qué pasos se activaron, sin medir la cobertura. El mapeo predeterminado está en `BUNDLE-METADATA/com.android.tools.build.obfuscation/proguard.map`.

[La versión preliminar de los requisitos de Google Play](https://support.google.com/googleplay/android-developer/answer/18852573) indica que desde el 15 de febrero de 2027 se exigirá al menos un 25 % en cada métrica disponible (optimización, reducción y ofuscación) al superar los 10 MB de DEX en apps o los 50 MB en juegos. [Android vitals](https://developer.android.com/google/play/vitals/code-optimization) incluye esos valores límite de DEX sin comprimir. En el límite, consulta el bundle concreto en Play Console.

Play puede usar estadísticas válidas de `r8.json`. Si faltan, puede estimar la ofuscación a partir del mapeo o del DEX. Usa `android analyze MyApp.aab` localmente si está disponible. Ni un AAB más pequeño ni una puntuación local garantizan la aceptación. Prueba el arranque, los enlaces y la reflexión en Release y revisa las puntuaciones y los avisos en el explorador de app bundles.

## Lecturas relacionadas

- Si Play también rechazó tu bundle por la alineación de bibliotecas nativas, la solución está en [Google Play rechaza una app MAUI por el tamaño de página de 16 KB](/es/2026/08/fix-google-play-rejects-flutter-or-maui-app-for-16-kb-page-size/).
- Cambiar el runtime modifica el contenido del APK con el que trabaja R8; consulta [migrar una app MAUI para Android de Mono a CoreCLR en .NET 11](/es/2026/09/migrate-a-dotnet-maui-android-app-from-mono-to-coreclr-in-dotnet-11/).
- El otro requisito de Play de este ciclo se trata en [apuntar al nivel de API 36 de Android desde .NET MAUI](/es/2026/09/migrate-a-dotnet-maui-android-app-to-target-android-api-level-36/).
- Cuando una compilación Release falla dentro de la cadena de herramientas de Java en lugar de hacerlo en silencio, empieza por [La compilación de Gradle no pudo producir un archivo .apk en MAUI Android](/es/2026/05/fix-gradle-build-failed-to-produce-an-apk-file-in-maui-android/).
- La técnica de `-printusage` de arriba es la misma que se usa para descartar R8 en [El inicio de sesión de Firebase Auth no persiste en una compilación Release de Flutter para Android](/es/2026/08/fix-firebase-auth-sign-in-does-not-persist-in-a-flutter-android-release-build/).

## Fuentes

- [Propiedades de compilación de .NET for Android](https://learn.microsoft.com/en-us/dotnet/android/building-apps/build-properties) (`AndroidLinkTool`, `AndroidR8ObfuscationMode`, `AndroidCreateProguardMappingFile`, `AndroidProguardMappingFile`, `AndroidR8IgnoreWarnings`)
- [Elementos de compilación de .NET for Android](https://learn.microsoft.com/en-us/dotnet/android/building-apps/build-items) (`ProguardConfiguration`, `AndroidAppBundleMetaDataFile`)
- [dotnet/android #6612: R8 sin el enlazador de .NET](https://github.com/dotnet/android/issues/6612) y [#12535: -dontobfuscate incondicional frente al requisito de Play](https://github.com/dotnet/android/issues/12535)
- [dotnet/android #12668: ofuscación y optimización configurables de miembros privados](https://github.com/dotnet/android/pull/12668) y el [backport a .NET 10 #12752](https://github.com/dotnet/android/pull/12752)
