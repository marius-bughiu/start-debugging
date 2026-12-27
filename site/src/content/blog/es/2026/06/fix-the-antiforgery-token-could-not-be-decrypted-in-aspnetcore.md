---
title: "Solución: The antiforgery token could not be decrypted en ASP.NET Core"
description: "Si ASP.NET Core rechaza un token antiforgery, revisa el conjunto de claves de Data Protection y el nombre de la aplicación. Mantén activa la validación del formulario."
pubDate: 2026-06-12
template: error-page
tags:
  - "errors"
  - "aspnetcore"
  - "dotnet"
  - "dotnet-11"
lang: "es"
translationOf: "2026/06/fix-the-antiforgery-token-could-not-be-decrypted-in-aspnetcore"
translatedBy: "claude"
translationDate: 2026-06-12
---

ASP.NET Core indica `The antiforgery token could not be decrypted` cuando Data Protection no puede leer el token. Si el error aparece tras un despliegue, comprueba si la instancia que recibe el POST aún puede usar la clave y el nombre de aplicación con los que se protegió el token.

El ejemplo se aplica a ASP.NET Core 10 y 11.

## El error en contexto

Tras un despliegue, un escalado horizontal o la sustitución de un contenedor, un POST puede dejar una excepción como esta en el registro del servidor.

```
Microsoft.AspNetCore.Antiforgery.AntiforgeryValidationException: The antiforgery token could not be decrypted.
 ---> System.Security.Cryptography.CryptographicException: The key {0cf0e637-...} was not found in the key ring.
   at Microsoft.AspNetCore.DataProtection.KeyManagement.KeyRingBasedDataProtector.UnprotectCore(...)
   at Microsoft.AspNetCore.Antiforgery.DefaultAntiforgeryTokenSerializer.Deserialize(String serializedToken)
```

`The key {guid} was not found in the key ring` significa que la clave no está disponible para esta instancia. `The payload was invalid` puede indicar que el nombre de la aplicación es distinto o que los datos están dañados. Evita incluir estos detalles en la respuesta.

## Por qué ocurre

Data Protection cifra los tokens antiforgery y comprueba su integridad. Varios cambios pueden impedir que lea un token anterior.

- **Cambió el almacenamiento.** Los valores predeterminados dependen del entorno de hospedaje. Las claves persistentes pueden sobrevivir a un reinicio. Las que están en memoria se pierden al terminar el proceso y las de la capa de escritura de un contenedor pueden perderse al sustituirlo.
- **Escalaste horizontalmente.** Un token emitido por la instancia A llega a la instancia B, cuyo conjunto no contiene la clave de A.
- **Cambió la identidad.** Una cuenta de servicio nueva puede carecer de acceso al almacén o al certificado que protege las claves.
- **Cambió el nombre de la aplicación.** De forma predeterminada, la ruta raíz del contenido puede determinar el identificador de la aplicación. Moverla puede cambiar ese valor.

La [vida útil predeterminada de una clave](https://learn.microsoft.com/en-us/aspnet/core/security/data-protection/implementation/key-management?view=aspnetcore-11.0) es de 90 días. Este plazo rige la rotación. El formulario no caduca automáticamente a los 90 días. Una clave caducada puede seguir descifrando tokens anteriores si se conserva, sigue siendo legible y no se ha revocado.

## Reproducción mínima

Sustituye `Program.cs` en un proyecto creado con `dotnet new web`. Esta demo local guarda las claves en memoria de forma explícita para probar un reinicio. Usa solo datos ficticios.

```csharp
using System.Text.Encodings.Web;
using Microsoft.AspNetCore.Antiforgery;
using Microsoft.AspNetCore.DataProtection;

var builder = WebApplication.CreateBuilder(args);
builder.Services.AddAntiforgery();
// Local demo only. A restart invalidates old forms.
builder.Services.AddDataProtection()
    .UseEphemeralDataProtectionProvider();
var app = builder.Build();

app.MapGet("/", (HttpContext ctx, IAntiforgery af) =>
{
    var tokens = af.GetAndStoreTokens(ctx);
    var name = HtmlEncoder.Default.Encode(tokens.FormFieldName);
    var value = HtmlEncoder.Default.Encode(tokens.RequestToken!);
    return Results.Content($"""
        <form action="/submit" method="post">
          <input type="hidden" name="{name}" value="{value}">
          <label>Message <input name="message" required></label>
          <button type="submit">Submit</button>
        </form>
        """, "text/html");
});

app.MapPost("/submit", async (HttpContext ctx, IAntiforgery af) =>
{
    if (!ctx.Request.HasFormContentType)
        return Results.BadRequest();

    try
    {
        await af.ValidateRequestAsync(ctx);
    }
    catch (AntiforgeryValidationException)
    {
        return Results.BadRequest();
    }

    var form = await ctx.Request.ReadFormAsync();
    if (string.IsNullOrWhiteSpace(form["message"]))
        return Results.BadRequest();

    return Results.Text("OK");
});

app.Run();
```

Ejecuta `dotnet run --no-launch-profile -- --urls http://127.0.0.1:5000` y abre `/`. `GetAndStoreTokens` establece la cookie si hace falta. El formulario incluye el token de solicitud codificado para HTML. Envía un mensaje para obtener `200 OK`. Sin el campo oculto, el mismo POST devuelve un `400` genérico. El controlador valida el par de tokens antes de procesar el mensaje.

Deja abierto un formulario nuevo, reinicia la demo en la misma dirección y envíalo. El par anterior ya no pasa la validación. Vuelve a cargar la página para obtener otro formulario.

## La solución, en detalle

Al desplegar, sustituye el registro efímero de la demo antes de `builder.Build()` por una de las opciones siguientes. Solo las réplicas de confianza de la misma aplicación en el mismo entorno deben compartir un conjunto de claves persistente. Llama explícitamente a `SetApplicationName` con el mismo nombre estable en cada una.

Restringe la lectura y la escritura a la aplicación. Elegir un almacén explícito sustituye la directiva predeterminada, así que configura explícitamente el cifrado en reposo. En estos fragmentos, `certificate` es un certificado RSA de tipo `X509Certificate2` aprovisionado de forma segura para la aplicación. Cada réplica necesita acceso a su clave privada para leer el conjunto.

### 1. Recurso compartido de archivos (UNC o volumen montado): lo más simple para VMs y hardware dedicado

```csharp
// .NET 11, ASP.NET Core 11
builder.Services.AddDataProtection()
    .PersistKeysToFileSystem(new DirectoryInfo(@"\\fileserver\dpkeys\myapp"))
    .ProtectKeysWithCertificate(certificate)
    .SetApplicationName("MyApp");
```

En Kubernetes, monta un `PersistentVolume` compartido (ReadWriteMany) y apunta `PersistKeysToFileSystem` a la ruta de montaje. Las claves entonces sobreviven a cualquier pod individual. Esta es la solución de menor fricción cuando ya tienes almacenamiento compartido.

### 2. Base de datos vía EF Core: sin infraestructura extra si ya tienes una base de datos

Agrega el paquete [`Microsoft.AspNetCore.DataProtection.EntityFrameworkCore`](https://www.nuget.org/packages/Microsoft.AspNetCore.DataProtection.EntityFrameworkCore/) y un contexto que implemente `IDataProtectionKeyContext`:

```csharp
// .NET 11, EF Core 11
public class KeysDbContext : DbContext, IDataProtectionKeyContext
{
    public KeysDbContext(DbContextOptions<KeysDbContext> options) : base(options) { }
    public DbSet<DataProtectionKey> DataProtectionKeys => Set<DataProtectionKey>();
}
```

```csharp
// Program.cs
builder.Services.AddDbContext<KeysDbContext>(o =>
    o.UseSqlServer(builder.Configuration.GetConnectionString("Keys")));

builder.Services.AddDataProtection()
    .PersistKeysToDbContext<KeysDbContext>()
    .ProtectKeysWithCertificate(certificate)
    .SetApplicationName("MyApp");
```

La aplicación necesita acceso a la tabla `DataProtectionKeys`. El ejemplo usa el proveedor de SQL Server para EF Core.

### 3. Azure Blob Storage: la opción limpia para App Service y Azure Container Apps

Agrega [`Azure.Extensions.AspNetCore.DataProtection.Blobs`](https://www.nuget.org/packages/Azure.Extensions.AspNetCore.DataProtection.Blobs). Usa una identidad administrada en lugar de una cadena de conexión:

```csharp
// .NET 11, ASP.NET Core 11
var credential = new ManagedIdentityCredential(ManagedIdentityId.SystemAssigned);
builder.Services.AddDataProtection()
    .PersistKeysToAzureBlobStorage(blobUri, credential)
    .ProtectKeysWithAzureKeyVault(keyUri, credential)
    .SetApplicationName("MyApp");
```

Agrega [`Azure.Extensions.AspNetCore.DataProtection.Keys`](https://www.nuget.org/packages/Azure.Extensions.AspNetCore.DataProtection.Keys) y `Azure.Identity`. Proporciona el URI del blob (`blobUri`) y el URI de la clave de Key Vault sin versión (`keyUri`). Conserva las versiones necesarias para leer las claves existentes.

### 4. Redis con persistencia

Usa `Microsoft.AspNetCore.DataProtection.StackExchangeRedis` con almacenamiento persistente. Evita que el conjunto de claves caduque o que Redis lo expulse. Una caché temporal puede perderlo.

```csharp
// .NET 11, ASP.NET Core 11
var redis = ConnectionMultiplexer.Connect(builder.Configuration.GetConnectionString("Redis")!);
builder.Services.AddDataProtection()
    .PersistKeysToStackExchangeRedis(redis, "DataProtection-Keys")
    .ProtectKeysWithCertificate(certificate)
    .SetApplicationName("MyApp");
```

## Detalles y variantes

**Ranuras de despliegue.** Mantén separados los nombres de aplicación, las claves y las credenciales de producción y de staging. Nunca compartas secretos entre entornos con distintos niveles de confianza. Usar nombres de aplicación distintos no basta para proteger un almacén compartido.

**Tras un despliegue.** Conserva el almacén, el acceso al mecanismo de protección original y el nombre de aplicación que estaba en uso. Un conjunto nuevo con el mismo nombre no puede descifrar tokens anteriores.

**Mantén activa la validación antiforgery.** Rechaza los envíos no válidos con un `400` genérico y pide al usuario que vuelva a cargar el formulario. Nunca devuelvas detalles de la excepción ni registres tokens.

## Lecturas relacionadas

- [.NET 10.0.7 sale fuera de banda para corregir CVE-2026-40372 en ASP.NET Core Data Protection](/es/2026/04/dotnet-10-0-7-oob-cve-2026-40372-dataprotection/) cubre una falla de validación HMAC en el mismo stack, y por qué quieres tu conjunto de claves parcheado.
- [Cómo implementar refresh tokens en ASP.NET Core Identity](/es/2026/04/how-to-implement-refresh-tokens-in-aspnetcore-identity/) se apoya en Data Protection para la misma canalización de cifrado.
- [Los formularios Blazor con SSR estático obtienen validación del lado del cliente en .NET 11 Preview 5](/es/2026/06/blazor-static-ssr-client-side-validation-dotnet-11-preview-5/) es donde los tokens de antiforgery aparecen en formularios Blazor renderizados estáticamente.
- [Cómo persistir estado a través del límite de renderizado estático-a-interactivo de Blazor en .NET 11](/es/2026/06/how-to-persist-state-across-the-blazor-static-to-interactive-render-boundary-in-dotnet-11/) trata la clase relacionada de errores de "estado perdido a través de un límite".

## Fuentes

- [Protección antiforgery en ASP.NET Core](https://learn.microsoft.com/en-us/aspnet/core/security/anti-request-forgery?view=aspnetcore-11.0)
- [Configure ASP.NET Core Data Protection](https://learn.microsoft.com/en-us/aspnet/core/security/data-protection/configuration/overview?view=aspnetcore-11.0) - las APIs exactas `PersistKeysTo*`, `ProtectKeysWith*` y `SetApplicationName` y los nombres de paquetes.
- [Key storage providers in ASP.NET Core](https://learn.microsoft.com/en-us/aspnet/core/security/data-protection/implementation/key-storage-providers?view=aspnetcore-11.0) - proveedores de sistema de archivos, Azure Blob, Redis y EF Core.
- [Data Protection key management and lifetime](https://learn.microsoft.com/en-us/aspnet/core/security/data-protection/configuration/default-settings?view=aspnetcore-11.0) - vida útil predeterminada de 90 días y ubicaciones de almacenamiento predeterminadas.
- [dotnet/aspnetcore #47185: The antiforgery token could not be decrypted](https://github.com/dotnet/aspnetcore/issues/47185) - reportes del mundo real y orientación de los mantenedores.
