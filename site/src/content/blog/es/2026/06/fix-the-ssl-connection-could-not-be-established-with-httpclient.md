---
title: "Solución: The SSL connection could not be established con HttpClient"
description: "Diagnostica los errores de TLS en HttpClient. Revisa la URL, el certificado y la configuración del servidor sin desactivar las comprobaciones HTTPS de la plataforma."
pubDate: 2026-06-13
updatedDate: 2026-12-27
template: error-page
tags:
  - "errors"
  - "dotnet"
  - "httpclient"
lang: "es"
translationOf: "2026/06/fix-the-ssl-connection-could-not-be-established-with-httpclient"
translatedBy: "claude"
translationDate: 2026-06-13
---

**Mantén activa la validación HTTPS de la plataforma.** Así el cliente comprueba la identidad del servidor. Compara primero la URL con la dirección HTTPS que figura en la documentación del servicio. Si coincide, los detalles del error pueden ayudar al responsable del servicio a determinar si debe corregir el certificado, la cadena o la configuración del servidor.

## El error en contexto

`HttpRequestException: The SSL connection could not be established, see inner exception.`

A partir de .NET 8, `HttpRequestException.HttpRequestError` permite identificar en qué fase se produjo el fallo. `SecureConnectionError` indica que falló la negociación de TLS. La causa aún está por determinar.

Examina `InnerException` en el depurador local. Puede que encuentres una `AuthenticationException` con más detalles. El texto varía según la plataforma y puede que no incluya los errores de certificado. Evita basar la lógica de la aplicación en ese texto.

## Por qué ocurre

Si el diagnóstico incluye `SslPolicyErrors`, ten en cuenta **todos los indicadores activos**. Por ejemplo, el certificado puede corresponder a otro host y, a la vez, puede haber caducado un certificado intermedio de la cadena.

- `RemoteCertificateNameMismatch` indica que el certificado no corresponde al host solicitado. La cadena también puede tener errores.
- `RemoteCertificateChainErrors` indica que la validación de la cadena detectó uno o más problemas. Entre las causas posibles están la caducidad de un certificado, la falta de un certificado intermedio o la presencia de una raíz en la que el sistema no confía.
- `RemoteCertificateNotAvailable` indica que no había un certificado remoto disponible para validarlo. Por sí solo, este dato no demuestra que el puerto sea incorrecto.

## Reproducción mínima

Este ejemplo de consola para .NET 8 o posterior simula la excepción en memoria. Imprime `True` incluso sin una excepción interna. Si sustituyes `SecureConnectionError` por `NameResolutionError` en el constructor, imprime `False`. Así puedes probar la clasificación del error sin abrir una conexión.

```csharp
using System;
using System.Net.Http;

var error = new HttpRequestException(
    HttpRequestError.SecureConnectionError);

Console.WriteLine(IsTlsFailure(error));

static bool IsTlsFailure(
    HttpRequestException ex) =>
    ex.HttpRequestError ==
    HttpRequestError.SecureConnectionError;
```

## La solución, en detalle

### Comprueba la dirección del servicio y el certificado

Compara el esquema, el host y el puerto con los que indica la documentación del servicio. Corrige los errores de escritura o los alias que hayas usado por equivocación en la URL. No redirijas la solicitud a otro host solo porque su nombre aparezca en el certificado.

Si la dirección es correcta, pide al responsable del servicio que compruebe qué certificado selecciona el servidor o el proxy inverso para ese host. Si hace falta, solicita un nuevo certificado que incluya el nombre DNS previsto entre los nombres alternativos del sujeto (SAN). Si el servicio se identifica por su dirección IP, incluye esa dirección en una entrada SAN de tipo IP.

### Revisa la cadena y la configuración de HTTPS

Si hay errores en la cadena, comprueba el reloj del sistema. Pide al responsable del servidor que revise las fechas de validez, renueve el certificado del servidor si ha caducado y configure el envío de los certificados intermedios que falten. Si se usa una entidad de certificación privada o un contenedor administrado, consulta con el administrador la política de confianza aprobada para ese entorno.

Si no había certificado disponible, pide que comprueben si el puerto previsto ofrece HTTPS y tiene un certificado asignado. Si no aparecen indicadores, facilita al responsable la hora del fallo para que consulte los registros del servidor. Una incompatibilidad de versiones de TLS o de conjuntos de cifrado es solo una posibilidad. Deja que la plataforma se encargue de la negociación.

### Comprueba el entorno local de ASP.NET Core

Para tu aplicación local, `dotnet dev-certs https --check` comprueba si el usuario actual dispone de un certificado de desarrollo válido sin crear uno ni cambiar la configuración de confianza. Aunque la comprobación sea satisfactoria, queda por confirmar si el cliente confía en ese certificado y si la aplicación lo presenta. Revisa la configuración HTTPS de la aplicación. Si el certificado falta o no es válido, sigue las instrucciones de configuración de tu equipo.

### Protege los datos de las solicitudes

Reutiliza `IsTlsFailure` con tu `HttpClient` actual. Este método usa las importaciones predeterminadas de un proyecto de consola, registra solo una categoría de error fija y vuelve a lanzar la excepción original. El código que llama al método se encarga de liberar la respuesta.

```csharp
static async Task<HttpResponseMessage> SendAsync(
    HttpClient client,
    HttpRequestMessage request,
    CancellationToken token)
{
    try
    {
        return await client.SendAsync(
            request, token);
    }
    catch (HttpRequestException ex)
        when (IsTlsFailure(ex))
    {
        Console.Error.WriteLine(
            "SecureConnectionError");
        throw;
    }
}
```

Revisa también qué registra el código que llama al método. Evita incluir excepciones completas, URL, parámetros de consulta, cabeceras, credenciales o cuerpos de solicitudes en registros o incidencias de soporte. Para empezar, comunica al administrador la hora del fallo, la versión del entorno de ejecución, el sistema operativo y la categoría del error.

## Trampas y variantes

- **¿Funciona en el navegador y falla en un contenedor?** La configuración o los certificados intermedios disponibles pueden variar. El éxito en un entorno no garantiza que el otro confíe en el certificado.
- **¿Aparece una `OperationCanceledException`?** Comprueba por separado si el código que hizo la solicitud la canceló o si se agotó el tiempo de espera. Ninguno de los dos casos demuestra un problema con el certificado.

## Lecturas relacionadas

- [Tiempos de espera y cancelaciones en HttpClient](/es/2026/05/fix-taskcanceledexception-a-task-was-canceled-httpclient/)
- [Comparación de HttpClient, HttpClientFactory y Refit](/es/2026/05/httpclient-vs-httpclientfactory-vs-refit/)
- [Pruebas unitarias de HttpClient con un controlador simulado](/es/2026/04/how-to-unit-test-code-that-uses-httpclient/)
- [Gestión global de excepciones en ASP.NET Core 11](/es/2026/04/how-to-add-a-global-exception-filter-in-aspnetcore-11/)

## Fuentes

Microsoft Learn

- [`SslPolicyErrors`](https://learn.microsoft.com/en-us/dotnet/api/system.net.security.sslpolicyerrors) · [`X509ChainStatusFlags`](https://learn.microsoft.com/en-us/dotnet/api/system.security.cryptography.x509certificates.x509chainstatusflags)
- [CA5359 sobre la validación de certificados](https://learn.microsoft.com/en-us/dotnet/fundamentals/code-analysis/quality-rules/ca5359) · [Prácticas recomendadas para TLS](https://learn.microsoft.com/en-us/dotnet/core/extensions/sslstream-best-practices)
- [`HttpRequestError`](https://learn.microsoft.com/en-us/dotnet/api/system.net.http.httprequesterror) · [Constructores de `HttpRequestException`](https://learn.microsoft.com/en-us/dotnet/api/system.net.http.httprequestexception.-ctor) · [`HttpClient.SendAsync`](https://learn.microsoft.com/en-us/dotnet/api/system.net.http.httpclient.sendasync)
- [Problemas de autenticación en `SslStream`](https://learn.microsoft.com/en-us/dotnet/core/extensions/sslstream-troubleshooting) · [Nombres de certificado para direcciones IP](https://learn.microsoft.com/en-us/dotnet/standard/security/cross-platform-cryptography)
- [Opciones de `dotnet dev-certs`](https://learn.microsoft.com/en-us/dotnet/core/tools/dotnet-dev-certs) · [Datos confidenciales en registros](https://learn.microsoft.com/en-us/dotnet/core/extensions/data-redaction)
