---
title: "Solución: System.IO.FileNotFoundException: Could not load file or assembly en una aplicación publicada"
description: "Funciona con dotnet run y falla tras dotnet publish. La DLL suele faltar en la carpeta de publicación, no en el runtime. Revise deps.json, Private en ProjectReference y el trimming."
pubDate: 2026-05-12
template: error-page
tags:
  - "errors"
  - "csharp"
  - "dotnet"
  - "dotnet-11"
  - "msbuild"
  - "publish"
  - "trimming"
lang: "es"
translationOf: "2026/05/fix-could-not-load-file-or-assembly-in-published-app"
translatedBy: "claude"
translationDate: 2026-05-12
---

Empiece con una carpeta de salida vacía. Compare `dotnet run -c Release` con la aplicación publicada. Si ambos fallan, revise primero la configuración Release. Para una publicación normal en carpeta, busque la DLL indicada en la salida y en `MyApp.deps.json`.

```text
Unhandled exception. System.IO.FileNotFoundException: Could not load file or assembly 'Contoso.Shared, Version=1.0.0.0, Culture=neutral, PublicKeyToken=null'. The system cannot find the file specified.
File name: 'Contoso.Shared, Version=1.0.0.0, Culture=neutral, PublicKeyToken=null'
   at MyApp.Program.Main(String[] args)

--- End of stack trace from previous location ---
   at System.Runtime.ExceptionServices.ExceptionDispatchInfo.Throw()
   at System.Runtime.CompilerServices.TaskAwaiter.ThrowForNonSuccess(Task task)
```

En macOS arm64 con el SDK 11.0.100 y el runtime 11.0.0, el ejemplo muestra `Hello world` en Debug. En Release falta la DLL. Al quitar una línea funcionan tanto la compilación Release como la aplicación publicada.

## Por qué el runtime no encuentra el ensamblado

El host usa el manifiesto de dependencias de la aplicación y el framework seleccionado para configurar la [búsqueda predeterminada de ensamblados](https://learn.microsoft.com/en-us/dotnet/core/dependency-loading/default-probing). Si la dependencia falta en el manifiesto, es posible que no aparezca en la traza. Revise las referencias condicionales, los destinos de compilación y las opciones de los paquetes.

## Una reproducción mínima

Cree dos proyectos en un directorio vacío. Ejecute todos los comandos desde ese directorio.

```bash
dotnet new classlib -n Contoso.Shared -f net11.0 --no-restore
dotnet new console -n MyApp -f net11.0 --no-restore
```

Sustituya el contenido de los tres archivos siguientes.

**`Contoso.Shared/Class1.cs`**

```csharp
namespace Contoso.Shared;

public sealed class Greeter
{
    public string Hello(string name) => $"Hello {name}";
}
```

**`MyApp/MyApp.csproj`**

```xml
<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <OutputType>Exe</OutputType>
    <TargetFramework>net11.0</TargetFramework>
  </PropertyGroup>
  <ItemGroup>
    <ProjectReference Include="../Contoso.Shared/Contoso.Shared.csproj">
      <Private Condition="'$(Configuration)' == 'Release'">false</Private>
    </ProjectReference>
  </ItemGroup>
</Project>
```

**`MyApp/Program.cs`**

```csharp
using System;
using Contoso.Shared;

Console.WriteLine(new Greeter().Hello("world"));
```

Ejecute la aplicación en Debug, publique una compilación Release en una carpeta nueva y ejecute esa copia.

```bash
dotnet run --project MyApp -c Debug
dotnet publish MyApp -c Release -o ./out
dotnet ./out/MyApp.dll
```

El último comando falla con `FileNotFoundException`. Falta `Contoso.Shared.dll` tanto en `out/` como en `out/MyApp.deps.json`. También falla `dotnet run --project MyApp -c Release`. La condición limita el problema a Release. Si se omite, también falla Debug.

## Solución 1: deje de suprimir la copia

Elimine la línea completa `<Private ...>false</Private>` y conserve la referencia al proyecto. [Private](https://learn.microsoft.com/en-us/visualstudio/msbuild/common-msbuild-project-items#projectreference) controla la opción Copiar localmente. Publique de nuevo en una carpeta vacía para que los archivos anteriores no oculten el resultado.

```bash
dotnet publish MyApp -c Release -o ./out-fixed
dotnet ./out-fixed/MyApp.dll
```

Compruebe que existe `out-fixed/Contoso.Shared.dll` y que el comando muestra `Hello world`.

En NuGet, `PrivateAssets=all` controla lo que se transmite al proyecto que consume la biblioteca. El proyecto que hace referencia directa al paquete sigue usando sus recursos. Compruebe si `IncludeAssets` o `ExcludeAssets` restringen la categoría `runtime`.

La página de MS Learn [Controlling dependency assets](https://learn.microsoft.com/en-us/nuget/consume-packages/package-references-in-project-files#controlling-dependency-assets) lista todos los valores que acepta `PrivateAssets` y qué deshabilita cada uno.

## Solución 2: active el tracing del host y lea el log de sondeo

En .NET 10 o posterior, ejecute la copia que falla con las [trazas del host](https://learn.microsoft.com/en-us/dotnet/core/tools/dotnet-environment-variables#dotnet_host_trace) activadas. Use una sesión aparte de PowerShell.

```powershell
$env:DOTNET_HOST_TRACE = "1"
$env:DOTNET_HOST_TRACEFILE = "host-trace.log"
dotnet ./out/MyApp.dll
```

En Bash puede definir las variables solo para este comando.

```bash
DOTNET_HOST_TRACE=1 DOTNET_HOST_TRACEFILE=host-trace.log dotnet ./out/MyApp.dll
```

Busque el runtime seleccionado y la ruta de `MyApp.deps.json`. En este ejemplo la traza no mencionaba `Contoso.Shared`. Si le ocurre lo mismo, compare los dos manifiestos y las referencias del proyecto.

## Solución 3: cuando el trimming descarta el ensamblado en silencio

Recortar (trimming) una aplicación self-contained de .NET 11 elimina cualquier ensamblado que el trimmer no pueda probar como alcanzable mediante análisis estático. `Assembly.Load("Plugins.Foo")`, `Type.GetType("Some.Type, Some.Assembly")` y la mayoría de contenedores DI basados en reflexión son invisibles para el trimmer. El ensamblado se excluye de la salida de publish y aparece en tiempo de ejecución como `FileNotFoundException`.

Para confirmar que el trimming es la causa, publique una vez con las advertencias del trimmer convertidas en fatales:

```xml
<!-- .NET 11 -->
<PropertyGroup>
  <PublishTrimmed>true</PublishTrimmed>
  <TrimmerSingleWarn>false</TrimmerSingleWarn>
  <SuppressTrimAnalysisWarnings>false</SuppressTrimAnalysisWarnings>
  <TreatWarningsAsErrors>true</TreatWarningsAsErrors>
</PropertyGroup>
```

Si ahora la publicación falla con `IL2026` o `IL3050` señalando el punto donde su código hace reflexión, el trimming es la causa. La solución es enraizar el ensamblado para que el trimmer lo conserve:

```xml
<!-- .NET 11 -->
<ItemGroup>
  <TrimmerRootAssembly Include="Plugins.Foo" />
</ItemGroup>
```

Para un tipo individual, marque el método que dispara la carga con `DynamicDependencyAttribute`:

```csharp
// .NET 11, C# 14
using System;
using System.Diagnostics.CodeAnalysis;

public static class PluginLoader
{
    [DynamicDependency(DynamicallyAccessedMemberTypes.PublicConstructors, "Plugins.Foo.Entry", "Plugins.Foo")]
    public static object Load() => Activator.CreateInstance(Type.GetType("Plugins.Foo.Entry, Plugins.Foo")!)!;
}
```

La lista completa de raíces del trimmer y atributos de dependencia está en [Prepare .NET libraries for trimming](https://learn.microsoft.com/en-us/dotnet/core/deploying/trimming/prepare-libraries-for-trimming). Para una mirada más profunda al lado del runtime, el artículo [Native AOT con ASP.NET Core minimal APIs](/es/2026/04/how-to-use-native-aot-with-aspnetcore-minimal-apis/) recorre las mismas advertencias del trimmer en una forma más agresiva.

## Solución 4: compruebe el runtime y el RID de destino

Este mensaje por sí solo no indica si hay un runtime de .NET compatible en el equipo de destino.

```text
Could not load file or assembly 'System.Runtime, Version=11.0.0.0, Culture=neutral, PublicKeyToken=b03f5f7f11d50a3a'
```

Si la aplicación es framework-dependent y el host le pide que instale o actualice .NET, compare el framework de `MyApp.runtimeconfig.json` con la salida de `dotnet --list-runtimes` en el equipo de destino. Instale un runtime compatible o publique la aplicación como self-contained para el RID de destino. Para Windows x64, ejecute este comando desde la carpeta que contiene ambos proyectos y use una carpeta de salida vacía.

```bash
# .NET 11
dotnet publish MyApp -c Release -r win-x64 --self-contained true -o ./out-win-x64
```

Si omite `MyApp`, obtendrá el error `MSB1003` porque la carpeta superior no contiene ningún archivo de proyecto ni de solución. La publicación self-contained incluye `MyApp.exe` y el runtime de .NET. Si mantiene `Private=false` para Release, seguirá faltando `Contoso.Shared.dll`. Elimine esa línea como en la solución 1 y vuelva a publicar en una carpeta vacía. Compruebe que la DLL esté en esa carpeta y que figure en `MyApp.deps.json`.

El artículo correspondiente [reducir el tiempo de arranque en frío de un AWS Lambda en .NET 11](/es/2026/04/how-to-reduce-cold-start-time-for-a-dotnet-11-aws-lambda/) discute las compensaciones del publish (tamaño vs portabilidad vs cold start) con más profundidad.

El otro fallo con forma de RID es un paquete NuGet con binarios nativos que solo distribuye algunos RIDs. Si publica para `osx-arm64` pero un paquete solo lleva nativos `win-x64` y `linux-x64`, el `runtimes/win-x64/native/foo.dll` del paquete se excluye de su publish y el wrapper administrado lanza `FileNotFoundException`. La solución es reportar el hueco al mantenedor del paquete o fijar una versión que distribuya el RID que necesita. La carpeta `runtimes/` del paquete es la fuente de verdad.

## Sutilezas y casos parecidos

**`Could not load file or assembly 'X' or one of its dependencies`.** El mensaje por sí solo no identifica qué DLL falta. Revise el ensamblado indicado y sus dependencias.

**`FileLoadException`, no `FileNotFoundException`.** Un `FileLoadException: Could not load file or assembly 'X, Version=2.0.0.0'` significa que el archivo está presente, pero la versión, la cultura o el public key token no coinciden con lo solicitado. Este es un problema de redirección de enlace de ensamblados (común cuando una dependencia transitiva se actualiza solo en el nivel superior). La solución es añadir una versión coincidente al `PackageReference` de nivel superior para que el grafo resuelto colapse a una sola versión. El runtime ya no lee las redirecciones de enlace de `app.config` en .NET (Core); solo lo hacía el runtime de .NET Framework. Si migró desde `app.config`, las redirecciones se ignoran ahora y la versión resuelta desde `deps.json` es la que se carga.

**`TypeLoadException` y `MissingMethodException`.** No son errores de "ensamblado no encontrado". Significan que el ensamblado se cargó, pero el tipo o método dentro de él tiene una firma diferente de la que el llamador esperaba, casi siempre un desajuste de versión. La forma de la solución es la misma que para `FileLoadException`: alinear el grafo de versiones.

**`BadImageFormatException`.** El archivo está en disco y tiene el nombre correcto, pero es de la arquitectura incorrecta (una DLL `x86` cargada en un proceso `x64`, o una DLL administrada cargada como nativa). Revise el RID y la `Platform` de ambos lados. Es una categoría hermana, no un `FileNotFoundException` disfrazado.

**Publicación en un solo archivo.** Los ensamblados administrados empaquetados suelen cargarse directamente desde el paquete. Es normal que `Assembly.Location` esté vacío. Para archivos externos situados junto a la aplicación, use `AppContext.BaseDirectory`.

**Despliegue de ASP.NET Core en IIS.** Si la publicación envía el archivo pero IIS aún lanza la excepción, verifique que la `Identity` del application pool tenga acceso de lectura a la carpeta de publish y que `aspnetcorev2.dll` esté en la versión actual (`%programfiles%\IIS\Asp.Net Core Module\V2\aspnetcorev2.dll`). Un ANCM obsoleto toma un `deps.json` viejo. Es un problema de despliegue, no de build.

**Plugins / contextos dinámicos de carga.** Si carga plugins vía `AssemblyLoadContext`, el contexto del plugin no hereda los ensamblados del contexto por defecto. Un plugin que llama a `Newtonsoft.Json` necesita su propio `Newtonsoft.Json.dll` al lado del plugin, o un `AssemblyDependencyResolver` construido a partir de la ruta del plugin. La misma forma que la Solución 1, pero la superficie es la carpeta del plugin, no la de la aplicación. El recorrido de MS Learn en [Create a .NET application with plugins](https://learn.microsoft.com/en-us/dotnet/core/tutorials/creating-app-with-plugin-support) muestra el patrón del resolver de principio a fin.

**El build lo copió, el publish no.** En los archivos de contenido, revise el valor evaluado de `CopyToPublishDirectory`. Si hace falta, especifíquelo de forma explícita, por ejemplo con `<None Update="settings.json" CopyToPublishDirectory="PreserveNewest" />`.

## Relacionados

- [Solución: No se puede encontrar el tipo o el espacio de nombres después de una referencia de proyecto](/es/2026/05/fix-the-type-or-namespace-name-could-not-be-found-after-project-reference/) es el primo en tiempo de compilación de esta excepción: los mismos desajustes de `Private` y `TargetFramework` aparecen como `CS0246` en el build, o como `FileNotFoundException` en tiempo de ejecución.
- [Solución: MSBuild MSB3027 could not copy exceeded retry count](/es/2026/05/fix-msbuild-msb3027-could-not-copy-exceeded-retry-count/) cubre el fallo de copia hermano en tiempo de publish que lo deja con media carpeta publicada.
- [Solución: PlatformNotSupportedException en Native AOT](/es/2026/05/fix-platformnotsupportedexception-in-native-aot/) es el caso parecido de trim-and-publish donde el ensamblado está presente pero falta un camino de código.
- [Cómo reducir el tiempo de arranque en frío de un AWS Lambda en .NET 11](/es/2026/04/how-to-reduce-cold-start-time-for-a-dotnet-11-aws-lambda/) discute las compensaciones self-contained vs framework-dependent para el mismo paso de publish.
- [Cómo usar Native AOT con minimal APIs de ASP.NET Core](/es/2026/04/how-to-use-native-aot-with-aspnetcore-minimal-apis/) es la mirada más profunda a las advertencias del trimmer que atrapan esta clase de bug en tiempo de compilación.

## Fuentes

- [Understand dependency loading in .NET](https://learn.microsoft.com/en-us/dotnet/core/dependency-loading/overview) (MS Learn)
- [Host tracing in the .NET runtime host](https://learn.microsoft.com/en-us/dotnet/core/tools/dotnet-environment-variables#dotnet_host_trace) (Microsoft Learn)
- [Controlling dependency assets with PackageReference](https://learn.microsoft.com/en-us/nuget/consume-packages/package-references-in-project-files#controlling-dependency-assets) (MS Learn)
- [Prepare .NET libraries for trimming](https://learn.microsoft.com/en-us/dotnet/core/deploying/trimming/prepare-libraries-for-trimming) (MS Learn)
- [`DynamicDependencyAttribute` API reference](https://learn.microsoft.com/en-us/dotnet/api/system.diagnostics.codeanalysis.dynamicdependencyattribute) (MS Learn)
- [Create a .NET application with plugins](https://learn.microsoft.com/en-us/dotnet/core/tutorials/creating-app-with-plugin-support) (MS Learn)
- [`AppContext.BaseDirectory` API reference](https://learn.microsoft.com/en-us/dotnet/api/system.appcontext.basedirectory) (MS Learn)
