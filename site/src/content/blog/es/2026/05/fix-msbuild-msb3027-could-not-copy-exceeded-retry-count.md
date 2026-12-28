---
title: "Solución: MSB3027 Could not copy X to Y. Exceeded retry count of 10. Failed"
description: "MSB3027 indica que MSBuild agotó los reintentos de copia. Revisa las rutas y el error del sistema para detectar archivos en uso o problemas de escritura."
pubDate: 2026-05-11
updatedDate: 2026-12-28
template: error-page
tags:
  - "errors"
  - "csharp"
  - "dotnet"
  - "dotnet-11"
  - "msbuild"
  - "csproj"
lang: "es"
translationOf: "2026/05/fix-msbuild-msb3027-could-not-copy-exceeded-retry-count"
translatedBy: "claude"
translationDate: 2026-05-11
---

MSB3027 indica que MSBuild agotó los reintentos al copiar un archivo. Busca en el registro de compilación **el origen, el destino y el mensaje del sistema operativo** de esa copia. Si el mensaje indica que `out` ya existe, comprueba si un archivo ocupa el lugar de ese directorio. En ese caso puede bastar con corregir la ruta de salida.

## ¿Qué mensaje explica el fallo?

Comprueba que coincidan el proyecto y las dos rutas. Si hay compilaciones en paralelo, los mensajes de distintas copias pueden aparecer intercalados.

- [MSB3026](https://learn.microsoft.com/en-us/visualstudio/msbuild/errors/msb3026) es una advertencia que anuncia el siguiente reintento y el tiempo de espera. La copia aún puede tener éxito o fallar.
- [MSB3027](https://learn.microsoft.com/en-us/visualstudio/msbuild/errors/msb3027) indica que falló el último reintento. `Exceeded retry count of 10` significa que hubo un intento inicial y diez reintentos para ese archivo.
- [MSB3021](https://learn.microsoft.com/en-us/visualstudio/msbuild/errors/msb3021) informa del fallo de la copia y suele incluir el error del sistema. Puede aparecer solo, incluso con un SDK actual.

## ¿Qué conviene comprobar antes de volver a compilar?

- **Archivo en uso en Windows.** Si el mensaje identifica un proceso, comprueba su PID y la ruta completa en el momento del fallo. En [Process Explorer](https://learn.microsoft.com/en-us/sysinternals/downloads/process-explorer), busca el nombre del archivo entre los identificadores abiertos y las DLL cargadas. Una coincidencia por sí sola no demuestra que el proceso impidiera la escritura. Si se trata de tu propia sesión de depuración, espera a que termine normalmente. Deja intactos los procesos y los identificadores que no reconozcas.
- **La ruta ya existe o no se encuentra.** Comprueba que el origen exista y que los componentes que ya existen en la ruta antes del nombre de destino sean directorios. Si un archivo ocupa uno de esos nombres, corrige la ruta de salida. Si dos compilaciones escriben en la misma ruta completa, usa directorios de salida distintos u ordena los pasos para que solo una escriba a la vez.
- **Acceso denegado.** Revisa los permisos de la cuenta que compila sobre el origen y el destino, así como los atributos de solo lectura. Elige un directorio de salida autorizado donde esa cuenta pueda escribir. Si sospechas de una herramienta de seguridad, contrasta sus eventos con la ruta y la hora del fallo. Mantén activa la protección y consulta al administrador si hace falta.
- **Disco lleno o recurso compartido no disponible.** Comprueba el espacio libre y la cuota en el volumen de destino o verifica que la cuenta tenga acceso al recurso compartido. Recupera el acceso o elige un destino con espacio suficiente.

Vuelve a compilar el proyecto afectado y comprueba que el archivo esté en la ruta prevista. Si la compilación termina bien pero la aplicación publicada no encuentra un ensamblado, [revisa la carpeta de publicación y la lista de dependencias](/es/2026/05/fix-could-not-load-file-or-assembly-in-published-app/).

## ¿Cuántos intentos hace MSBuild?

Si el error admite reintentos, el [bucle de `Copy`](https://github.com/dotnet/msbuild/blob/a7b6af355f101427db71fe56264a6663444654b2/src/Tasks/Copy.cs#L991-L1115) permite hasta `1 + Retries` intentos por archivo. `RetryDelayMilliseconds` fija la pausa antes de cada reintento. Diez pausas de 1000 ms suman unos diez segundos de espera, a los que se añade el tiempo de E/S. La compilación puede durar más. Algunos errores se producen sin que se vuelva a intentar la copia.

La [documentación de la tarea](https://learn.microsoft.com/en-us/visualstudio/msbuild/copy-task) indica que el valor predeterminado de `Retries` es cero. El [código de MSBuild](https://github.com/dotnet/msbuild/blob/a7b6af355f101427db71fe56264a6663444654b2/src/Tasks/Copy.cs#L114-L130) lo inicializa en 10 y fija la pausa en 1000 ms. En macOS arm64 con los SDK de .NET 10.0.301, 10.0.302, 10.0.403 y 11.0.100, tanto una tarea `Copy` sin esos parámetros como un proyecto del SDK con `CopyToOutputDirectory="Always"` anunciaron diez reintentos con pausas de 1000 ms.

Revisa el elemento `Target` que invoca `Copy`. [El que usa el SDK para copiar los archivos de salida](https://github.com/dotnet/msbuild/blob/a7b6af355f101427db71fe56264a6663444654b2/src/Tasks/Microsoft.Common.CurrentVersion.targets#L5516-L5533) pasa `CopyRetryCount` y `CopyRetryDelayMilliseconds` a la tarea. Ambas propiedades se evaluaron como cadenas vacías en el proyecto de prueba. Un `Target` personalizado puede ignorarlas. Usa un límite bajo y explícito solo si has confirmado que el fallo es transitorio. Aumentarlo en todo el repositorio puede ocultar escrituras simultáneas.

## Cómo reproducir el error sin bloquear un archivo

En un directorio temporal nuevo, crea dos archivos de texto normales llamados `input.txt` y `out` (sin extensión en el segundo). Guarda este contenido en `Copy.proj` junto a ellos.

```xml
<Project>
  <Target Name="Probe">
    <Copy SourceFiles="input.txt" DestinationFiles="out/result.txt"
          Retries="$(CopyRetryCount)"
          RetryDelayMilliseconds="$(CopyRetryDelayMilliseconds)" />
  </Target>
</Project>
```

Ejecuta este comando desde el directorio de prueba. Para esta copia se permiten hasta tres intentos y las pausas programadas suman como máximo 200 ms.

```text
dotnet msbuild Copy.proj -nologo -p:CopyRetryCount=2 -p:CopyRetryDelayMilliseconds=100
```

Con los SDK anteriores, MSB3026 anunció los reintentos 1 y 2 con una espera de 100 ms cada uno. Después aparecieron MSB3027 y MSB3021. La pista estaba en el último mensaje, `The file '…/out' already exists`. Con `CopyRetryCount=0` solo hubo un intento y apareció únicamente MSB3021.

Mantén `DestinationFiles="out/result.txt"` en el ejemplo. Al sustituirlo por `DestinationFolder="out"`, `Copy` detectó un archivo en la ruta del directorio de destino y emitió MSB3021 de inmediato, incluso con dos reintentos configurados.

Cambia únicamente el nombre del archivo de prueba `out` a `note.txt` y repite el comando original. Ahora la copia se completa y `out/result.txt` tiene el mismo contenido que `input.txt`.
