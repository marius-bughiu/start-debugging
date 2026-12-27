---
title: "Migrar de .NET 8 a .NET 11: la lista de verificación completa"
description: "Migre de .NET 8 a .NET 11 con un SDK estable, revise los cambios incompatibles, pruebe el endpoint publicado de ASP.NET Core y planifique la reversión."
pubDate: 2026-05-28
updatedDate: 2026-11-02
template: migration
tags:
  - "migration"
  - "dotnet-8"
  - "dotnet-11"
  - "csharp-14"
  - "ef-core-11"
lang: "es"
translationOf: "2026/05/migrate-from-dotnet-8-to-dotnet-11-full-checklist"
translatedBy: "claude"
translationDate: 2026-05-28
---

**Corrección — 2 de noviembre de 2026:** .NET 11 se describía incorrectamente como una versión LTS ya publicada. También se corrigen selección del SDK, paquetes, hosting, serialización, consultas EF, bloqueos y rollback. Las afirmaciones anteriores sobre resultados de migraciones no tenían pruebas registradas.

El soporte de .NET 8 terminó el **10 de noviembre de 2026**. Según la [política de Microsoft](https://dotnet.microsoft.com/en-us/platform/support/policy/dotnet-core), el soporte de .NET 10 LTS y el de .NET 11 STS finalizan el **14 de noviembre de 2028**. Mantenga el entorno de ejecución al día y vuelva a implementar la aplicación. Instalar el SDK por sí solo no modifica las aplicaciones ya implementadas.

## 1. Registrar la referencia y elegir el SDK

Registre runtime desplegado, SDK, sistema operativo, dependencias, resultados de pruebas y comportamiento representativo. Una referencia verde ayuda a detectar regresiones, pero no demuestra que cualquier fallo posterior sea causado por la migración.

```bash
dotnet --info
dotnet --list-sdks
dotnet --version
dotnet restore
dotnet list package --include-transitive
dotnet test -c Release
```

Ejecute los comandos desde el directorio de la solución antes de cambiar de SDK. Instale un [SDK estable de .NET 11](https://dotnet.microsoft.com/en-us/download/dotnet/11.0) tanto en local como en CI. Guarde este `global.json` en la raíz de la solución para [seleccionar el SDK](https://learn.microsoft.com/en-us/dotnet/core/tools/global-json). El archivo de proyecto define la plataforma de destino.

```json
{
  "sdk": {
    "version": "11.0.100",
    "rollForward": "latestFeature",
    "allowPrerelease": false
  }
}
```

Compruebe la selección allí con `dotnet --version`. `latestFeature` elige la versión estable más alta del SDK 11.0 instalada a partir de 11.0.100. Para fijar el SDK con dependencias bloqueadas, indique en `version` la versión completa instalada en ambos entornos y establezca `rollForward` en `disable`. Si deja fijada una RC con `disable`, puede aparecer «A compatible .NET SDK was not found» aunque tenga instalado un SDK estable.

## 2. Cambiar el destino y revisar cada dependencia

Para probar el ejemplo por separado, copie `global.json` a un directorio vacío y guarde allí este archivo como `Smoke.csproj`.

```xml
<Project Sdk="Microsoft.NET.Sdk.Web">
  <PropertyGroup>
    <TargetFramework>net11.0</TargetFramework>
    <Nullable>enable</Nullable>
    <ImplicitUsings>enable</ImplicitUsings>
  </PropertyGroup>
</Project>
```

Conserve la versión del lenguaje predeterminada para el SDK y el TFM salvo que necesite fijarla. C# 14 se publicó con .NET 10.

**No actualice todos los paquetes `Microsoft.*` a versión 11.** Cada producto tiene su propia línea. Compruebe frameworks, dependencias, proveedores y estado de publicación. Alinee paquetes EF Core, proveedor, paquete de diseño y herramientas según su documentación. Revise `Directory.Packages.props` si usa administración centralizada. Un paquete `net8.0` puede seguir siendo compatible; NuGet no prefiere automáticamente un recurso .NET Standard antiguo porque el destino sea más nuevo.

## 3. Revisar los cambios de cada versión intermedia

Lea las listas de [.NET 9](https://learn.microsoft.com/en-us/dotnet/core/compatibility/9.0), [.NET 10](https://learn.microsoft.com/en-us/dotnet/core/compatibility/10.0) y [.NET 11](https://learn.microsoft.com/en-us/dotnet/core/compatibility/11), además de las notas de frameworks y proveedores. La lista de .NET 11 sigue explícitamente en elaboración.

- **BinaryFormatter:** Desde .NET 9, la implementación incorporada lanza una excepción; los tipos de API siguen existiendo. Prefiera otro formato. La [guía de migración](https://learn.microsoft.com/en-us/dotnet/standard/serialization/binaryformatter-migration-guide/) explica cómo leer NRBF sin construir tipos serializados arbitrarios. Convertir no exige necesariamente ejecutar la aplicación antigua en .NET 8.
- **Hosting:** `WebHostBuilder`, `IWebHost` y `WebHost` se [marcaron obsoletos en .NET 10](https://learn.microsoft.com/en-us/aspnet/core/breaking-changes/10/webhostbuilder-deprecated?view=aspnetcore-10.0). Eso no demuestra que se haya eliminado todo código `IWebHostBuilder` o `ConfigureWebHostDefaults`. Prefiera `WebApplication.CreateBuilder` para código nuevo y atienda diagnósticos reales.
- **Consultas EF:** Para SQL Server, EF8 introdujo parámetros JSON para colecciones; [EF10 usa parámetros escalares por defecto](https://learn.microsoft.com/en-us/ef/core/what-is-new/ef-core-10.0/whatsnew#improved-translation-for-parameterized-collection). Inspeccione SQL y planes con su proveedor real. Añadir `ToList()` indiscriminadamente puede llevar trabajo a memoria; no es una solución universal.
- **Serialización y compilación:** Pruebe contratos JSON reales, fechas, números, enums y polimorfismo. Investigue diagnósticos concretos, incluidas conversiones span, sin asumir que toda sobrecarga span gana a una de array.
- **Bloqueos:** `System.Threading.Lock` y Monitor son reentrantes. Un `Lock` con tipo estático usa un mecanismo distinto de una referencia convertida a `object`; no los mezcle para el mismo estado protegido. Cambiar bloqueos es opcional.
- [**Azure Functions 4.x**](https://learn.microsoft.com/en-us/azure/azure-functions/dotnet-isolated-process-guide#supported-versions) admite .NET 11 en el modelo de trabajo aislado. Requiere `Azure.Functions.Sdk` 1.0.1 o posterior y una referencia explícita a `Microsoft.Azure.Functions.Worker`. Compruebe la compatibilidad del lenguaje y del plan de hospedaje antes del cambio.

## 4. Verificar el artefacto desplegado

Este `Program.cs` completo ofrece un endpoint de humo. No configura autenticación, controladores ni base de datos de producción:

```csharp
var builder = WebApplication.CreateBuilder(args);
var app = builder.Build();
app.MapGet("/health", () => Results.Ok(new { status = "ok" }));
app.Run();
```

```bash
dotnet restore
dotnet build -c Release --no-restore
dotnet test -c Release --no-build
dotnet publish -c Release --self-contained false
dotnet bin/Release/net11.0/publish/Smoke.dll --urls http://127.0.0.1:5080
```

Compruebe la aplicación publicada desde otra terminal. El ejemplo no incluye un proyecto de pruebas, de modo que el éxito de `dotnet test` por sí solo no valida el endpoint.

```bash
curl -i http://127.0.0.1:5080/health
```

En macOS arm64 con el SDK 11.0.101 y ASP.NET Core 11.0.1, la respuesta fue HTTP 200 con `{"status":"ok"}`. Detenga el servidor con Ctrl+C. El despliegue dependiente del framework requiere un entorno de ejecución compatible en el host. Para un despliegue autónomo, especifique el RID de destino y `--self-contained true` y pruebe en ese sistema operativo.

Pruebe también autenticación, autorización, contratos de lectura/escritura, transacciones, tareas en segundo plano y rollback en staging. Mida una carga acordada. Con trimming o AOT, resuelva advertencias concretas y ejecute el resultado publicado; las anotaciones no hacen compatible cualquier generación dinámica de código con Native AOT.

## 5. Mantener un rollback compatible

Conserve el artefacto anterior y su configuración. Esquema, datos persistidos, mensajes y estado de autenticación determinan si ambas versiones pueden coexistir. La primera escritura no impide automáticamente volver atrás y cambiar SDK no genera una migración de base de datos. Use cambios compatibles y ensaye la reversión del tráfico antes del corte.

La comprobación local cubrió esta aplicación web mínima. No se realizaron migraciones de producción, actualizaciones de EF o de bases de datos, despliegues en Azure ni pruebas de rendimiento.

## Otras fuentes primarias

- [System.Threading.Lock](https://learn.microsoft.com/en-us/dotnet/api/system.threading.lock?view=net-10.0)
- [C# 14 span overload resolution](https://learn.microsoft.com/en-us/dotnet/core/compatibility/core-libraries/10.0/csharp-overload-resolution)
- [.NET application publishing](https://learn.microsoft.com/en-us/dotnet/core/deploying/)
