---
title: "Fix: Azurite returns 400 Bad Request from Testcontainers when the blob endpoint is host.docker.internal"
description: "Azure.Storage.Blobs only keeps /devstoreaccount1 in the URL when the host is an IPv4 address or the port is 10000-style. Resolve the Testcontainers hostname to an IPv4 address before building the connection string."
pubDate: 2026-12-11
template: error-page
tags:
  - "errors"
  - "azure"
  - "testing"
  - "testcontainers"
  - "dotnet-10"
---

If Azurite tests pass on your machine but every blob call fails with `400 Bad Request` in CI, check the request URL. When the connection string's `BlobEndpoint` is `http://host.docker.internal:49548/devstoreaccount1`, `new BlobContainerClient(connectionString, "photos")` sends `PUT /photos?restype=container`, with no `/devstoreaccount1`. Azure.Storage.Blobs (checked with 12.30.2) only treats an endpoint as path-style, with the account name in the path, when the host is a dotted IPv4 address or the port is one of 20 hard-coded emulator ports such as 10000. The fix is to resolve the Testcontainers hostname to an IPv4 address and build `BlobEndpoint` from that, for example `http://172.17.0.1:49548/devstoreaccount1`. Do not switch to `BlobServiceClient.GetBlobContainerClient(...)` as your only fix: it creates the container correctly, but blob uploads made through that client still go to the wrong path.

Everything below was checked with Azure.Storage.Blobs 12.30.2 (it brings in Azure.Core 1.60.0 and Azure.Storage.Common 12.29.1) on the .NET 10.0.302 SDK, on macOS 27.0.1. The repro captures the exact request line each client sends to a local TCP listener. It was **not** run against a live Azurite container, because no Docker daemon was available for this post. Where the post says how Azurite reads the path, that comes from the Azurite 3.38.0 source, and the links are in the sources section.

## The error in context

The [Stack Overflow report](https://stackoverflow.com/questions/80020686) is the common setup. The tests use `AzuriteBuilder` from Testcontainers and pass on a developer PC with Docker Desktop. Inside a CI runner that is itself a container, with `TESTCONTAINERS_HOST_OVERRIDE=host.docker.internal`, they fail:

```text
DefaultEndpointsProtocol=http;
AccountName=devstoreaccount1;
AccountKey=<redacted>;
BlobEndpoint=http://host.docker.internal:49548/devstoreaccount1;
...
Connection-string container URI:
http://host.docker.internal:49548/test341f078fa2414115876bd1bd1cbddf13
PUT /test341f078fa2414115876bd1bd1cbddf13?restype=container HTTP/1.1
400 Bad Request
```

The `Connection-string container URI` line is the important one. The connection string contains `/devstoreaccount1`, but the client's `Uri` does not. Azurite, Postgres and Event Hubs containers in the same run all work, so the network is fine. The SDK is building the wrong URL.

## Why Azure.Storage.Blobs drops /devstoreaccount1

Azure Storage has two URL shapes. In production the account name is in the hostname (`https://myaccount.blob.core.windows.net/photos`). With an emulator it goes in the path (`http://127.0.0.1:10000/devstoreaccount1/photos`). Every client parses its URI with `BlobUriBuilder`, and `BlobUriBuilder` decides which shape it has with one heuristic, `UriExtensions.IsHostIPEndPointStyle`:

```csharp
// Azure.Storage.Common, src/Shared/UriExtensions.cs (main branch)
public static bool IsHostIPEndPointStyle(this Uri uri) =>
    (!string.IsNullOrEmpty(uri.Host) &&
    uri.Host.IndexOf(".", StringComparison.InvariantCulture) >= 0 &&
    IPAddress.TryParse(uri.Host, out _)) ||
    Constants.Sas.PathStylePorts.Contains(uri.Port);

// Constants.cs
internal static readonly int[] PathStylePorts = { 10000, 10001, 10002, 10003, 10004,
    10100, 10101, 10102, 10103, 10104, 11000, 11001, 11002, 11003, 11004,
    11100, 11101, 11102, 11103, 11104 };
```

So the endpoint counts as path-style only if the host contains a dot and parses as an IP address, or the port is in that list. `host.docker.internal:49548` fails both checks. So do `localhost:49548`, a Compose service name like `azurite` on a remapped port, and `[::1]` on any port, because an IPv6 literal has no dot.

When the check fails, `BlobUriBuilder` reads the first path segment as the **container** name. `new BlobContainerClient(connectionString, "photos")` then builds `new BlobUriBuilder(blobEndpoint) { BlobContainerName = "photos" }`, which overwrites `devstoreaccount1` with `photos`. The account segment is gone before any request is sent.

On a developer PC the same tests pass because Testcontainers' `DockerContainer.Hostname` returns the literal `127.0.0.1` for a local `unix` or `npipe` Docker endpoint, and that passes the IP check. If `TESTCONTAINERS_HOST_OVERRIDE` is set, Testcontainers returns that value exactly as given. A DNS name such as `host.docker.internal` fails the check. Testcontainers maps Azurite to a random host port, so the port check fails too.

## What Azurite does with the truncated URL

Azurite parses path-style URLs as `/{account}/{container}/{blob}` (see `extractStoragePartsFromPath` in `blobStorageContext.middleware.ts`). Azurite treats `host.docker.internal` as a special name (`NO_ACCOUNT_HOST_NAMES` in `src/common/utils/constants.ts`), so it reads the account from the path for that host. For `PUT /photos?restype=container` the account is `photos` and there is no container segment. The request gets the service-level dispatch pattern `/`, and no service operation accepts a `PUT` with `restype=container`. The generated dispatch middleware then raises `UnsupportedRequestError`, which is a 400 with the message "Incoming URL doesn't match any of swagger defined request patterns." That is the 400 the test reports. The server is behaving correctly. The client sent it the wrong path.

## Minimal repro without Docker

You don't need Azurite to see the bug. Give the SDK a custom transport that sends every hostname to a local socket, and log the request line. This is a cut-down version of the program used for this post:

```csharp
// .NET 10, C# 14, Azure.Storage.Blobs 12.30.2
using System.Net;
using System.Net.Sockets;
using System.Text;
using Azure.Core.Pipeline;
using Azure.Storage.Blobs;

const string Key = "Eby8vdM02xNOcqFlqUwJPLlmEtlCDXJ1OUzFT50uSRZ6IFsuFq2UVErCz4I6tq/K1SZFPTOtr/KBHBeksoGMGw==";

var listener = new TcpListener(IPAddress.Loopback, 0);
listener.Start();
int port = ((IPEndPoint)listener.LocalEndpoint).Port;
_ = Task.Run(async () =>
{
    while (true)
    {
        using var c = await listener.AcceptTcpClientAsync();
        var s = c.GetStream();
        var buf = new byte[8192];
        int n = await s.ReadAsync(buf);
        Console.WriteLine("  wire: " + Encoding.ASCII.GetString(buf, 0, n).Split("\r\n")[0]);
        await s.WriteAsync("HTTP/1.1 201 Created\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"u8.ToArray());
    }
});

// Route host.docker.internal, localhost, etc. to the fake server.
var handler = new SocketsHttpHandler
{
    ConnectCallback = async (_, ct) =>
    {
        var sock = new Socket(SocketType.Stream, ProtocolType.Tcp);
        await sock.ConnectAsync(IPAddress.Loopback, port, ct);
        return new NetworkStream(sock, ownsSocket: true);
    }
};
var options = new BlobClientOptions { Transport = new HttpClientTransport(handler) };

foreach (var endpoint in new[] {
    "http://127.0.0.1:49548/devstoreaccount1",
    "http://host.docker.internal:49548/devstoreaccount1",
    "http://host.docker.internal:10000/devstoreaccount1" })
{
    var conn = $"DefaultEndpointsProtocol=http;AccountName=devstoreaccount1;AccountKey={Key};BlobEndpoint={endpoint};";
    var container = new BlobContainerClient(conn, "photos", options);
    Console.WriteLine($"{endpoint} -> {container.Uri}");
    await container.CreateIfNotExistsAsync();
}
```

The full program ran five client shapes against six endpoints. These are the request lines it captured:

| BlobEndpoint | `new BlobContainerClient(conn, "photos")` | `svc.GetBlobContainerClient("photos")` then `.GetBlobClient("cat.png")` upload |
| --- | --- | --- |
| `127.0.0.1:49548/devstoreaccount1` | `PUT /devstoreaccount1/photos?restype=container` | `PUT /devstoreaccount1/photos/cat.png` |
| `localhost:49548/devstoreaccount1` | `PUT /photos?restype=container` | `PUT /devstoreaccount1/cat.png` |
| `host.docker.internal:49548/devstoreaccount1` | `PUT /photos?restype=container` | `PUT /devstoreaccount1/cat.png` |
| `host.docker.internal:10000/devstoreaccount1` | `PUT /devstoreaccount1/photos?restype=container` | `PUT /devstoreaccount1/photos/cat.png` |
| `azurite:10000/devstoreaccount1` | `PUT /devstoreaccount1/photos?restype=container` | `PUT /devstoreaccount1/photos/cat.png` |
| `[::1]:49548/devstoreaccount1` | `FormatException`, nothing sent | `FormatException`, nothing sent |

The hostname is not what breaks things. `host.docker.internal` works on port 10000. What breaks them is a non-IPv4 host combined with a port outside the list.

## Fix: build the connection string from an IPv4 address

Resolve `container.Hostname` to an IPv4 address and build `BlobEndpoint` yourself. Every client shape then takes the path-style branch, and you keep Testcontainers' random ports, so parallel test runs still get their own Azurite:

```csharp
// .NET 10, C# 14, Azure.Storage.Blobs 12.30.2, Testcontainers.Azurite 4.17.0
using System.Net;
using System.Net.Sockets;
using Testcontainers.Azurite;

static string GetPathStyleConnectionString(AzuriteContainer azurite)
{
    var host = azurite.Hostname;
    var ip = IPAddress.TryParse(host, out var parsed) && parsed.AddressFamily == AddressFamily.InterNetwork
        ? parsed
        : Dns.GetHostAddresses(host).First(a => a.AddressFamily == AddressFamily.InterNetwork);

    var blobEndpoint = new UriBuilder("http", ip.ToString(),
        azurite.GetMappedPublicPort(AzuriteBuilder.BlobPort), AzuriteBuilder.AccountName).Uri;

    return "DefaultEndpointsProtocol=http;" +
           $"AccountName={AzuriteBuilder.AccountName};" +
           $"AccountKey={AzuriteBuilder.AccountKey};" +
           $"BlobEndpoint={blobEndpoint};";
}
```

With the same helper given `localhost`, the repro produced `BlobEndpoint=http://127.0.0.1:49548/devstoreaccount1`. All three client shapes then sent correct requests: `PUT /devstoreaccount1/photos?restype=container` for container creation and `PUT /devstoreaccount1/photos/cat.png` for the upload. Add `QueueEndpoint` the same way if your tests use queues. `QueueUriBuilder` uses the same heuristic.

The `AddressFamily.InterNetwork` filter matters. On the test Mac, `Dns.GetHostAddresses("localhost")` returned `::1, 127.0.0.1` in that order, so a plain `.First()` picks the IPv6 address, which fails as described below.

### Alternatives, in order of preference

1. **Set the override to an IP in CI.** If you control the runner, use `TESTCONTAINERS_HOST_OVERRIDE=172.17.0.1` (or whatever your `host-gateway` resolves to) instead of `host.docker.internal`. Testcontainers returns the override exactly as given, so the stock `GetConnectionString()` works and no test code changes. This is fragile when the gateway IP differs between runners, which is why the helper above is the default recommendation.
2. **Bind a port from the emulator list.** `.WithPortBinding(10000, AzuriteBuilder.BlobPort)` makes the port check pass for any hostname. The cost is that only one Azurite per host can run at a time, so parallel CI jobs on a shared Docker daemon will collide. If you must, pick a different port from `PathStylePorts` per job.
3. **Use Docker networking instead of the host.** When the tests run in a container on the same user-defined network as Azurite (a Compose file, or a Testcontainers network), connect to `azurite:10000` directly. Port 10000 passes the check, as the table shows.

## Gotchas and lookalikes

**`BlobServiceClient.GetBlobContainerClient` is only a partial workaround.** It appends the container name to the service URI instead of re-parsing it, so container operations go to the right path. The resulting client still reports `Name == "devstoreaccount1"`, though. Its `GetBlobClient("cat.png")` re-parses the URI, reads `devstoreaccount1` as the container and `photos` as the blob, then replaces the blob name. The upload goes to `PUT /devstoreaccount1/cat.png`, where Azurite reads `cat.png` as a container name. `new BlobContainerClient(containerUri, credential)` with an explicit full URI has the same problem. The tests get past `CreateIfNotExistsAsync` and then fail on the first blob operation, which is harder to diagnose than the original failure. [Azure/azure-sdk-for-net#62533](https://github.com/Azure/azure-sdk-for-net/issues/62533) tracks this inconsistency and is still open.

**IPv6 loopback fails differently.** A `BlobEndpoint` of `http://[::1]:49548/devstoreaccount1` never reaches the network. Every operation throws `System.FormatException: The input string ':1]:49548' was not in a correct format.` from `Azure.Core.RawRequestUriBuilder.AppendRaw`, and the generated REST client splits the bracketed host at the wrong colon. Always pass an IPv4 address.

**`--disableProductStyleUrl` and `--skipApiVersionCheck` don't fix this.** Both are Azurite server flags. `--disableProductStyleUrl` stops Azurite from reading the account name from a hostname with a dot in it ([Azure/Azurite#1583](https://github.com/Azure/Azurite/issues/1583)). `--skipApiVersionCheck` silences the "API version not supported" 400 you get when the SDK is newer than Azurite. Neither affects the URL that the .NET client builds. If the 400 body says "The API version ... is not supported by Azurite", you have the API-version problem: update the Azurite image or add `--skipApiVersionCheck`.

**This is not new.** The same heuristic was reported against custom hostnames in [Azure/azure-sdk-for-net#9404](https://github.com/Azure/azure-sdk-for-net/issues/9404) in 2020, and for non-standard ports in [#15693](https://github.com/Azure/azure-sdk-for-net/issues/15693). The port list is commented as "Copied from Microsoft.Azure.Storage.Core.Util", so it comes from the pre-12.x SDK. Don't expect a version bump to fix it.

## Related

- [Integration tests against a real SQL Server with Testcontainers](/2026/05/how-to-write-integration-tests-against-real-sql-server-with-testcontainers/) covers fixture lifetime and parallelism, which also applies to the Azurite container.
- [WebApplicationFactory vs Testcontainers](/2026/08/webapplicationfactory-vs-testcontainers-for-aspnetcore-integration-tests/) helps decide when a real emulator is worth the CI cost.
- [Keeping a database write and a Blob Storage upload consistent](/2026/09/how-to-keep-a-database-write-and-an-azure-blob-upload-consistent-in-one-request/) is the kind of code these Azurite tests usually cover.
- [Aspire vs Docker Compose for local development](/2026/08/aspire-vs-docker-compose-for-local-multi-service-development/) covers running Azurite on a shared network with service-name addressing.
- [Fix: The command 'dotnet' could not be found on CI](/2026/05/fix-the-command-dotnet-could-not-be-found-on-ci/) helps if your containerized runner fails before the tests even start.

## Sources

- [Stack Overflow: Azurite BlobStorage throws BadRequest 400 when running from docker](https://stackoverflow.com/questions/80020686)
- [`UriExtensions.IsHostIPEndPointStyle`](https://github.com/Azure/azure-sdk-for-net/blob/main/sdk/storage/Azure.Storage.Common/src/Shared/UriExtensions.cs) and [`Constants.Sas.PathStylePorts`](https://github.com/Azure/azure-sdk-for-net/blob/main/sdk/storage/Azure.Storage.Common/src/Shared/Constants.cs) in Azure.Storage.Common
- [`BlobUriBuilder`](https://github.com/Azure/azure-sdk-for-net/blob/main/sdk/storage/Azure.Storage.Blobs/src/BlobUriBuilder.cs) path parsing
- [Azure/azure-sdk-for-net#62533](https://github.com/Azure/azure-sdk-for-net/issues/62533), [#9404](https://github.com/Azure/azure-sdk-for-net/issues/9404), [#15693](https://github.com/Azure/azure-sdk-for-net/issues/15693)
- Azurite 3.38.0: [`blobStorageContext.middleware.ts`](https://github.com/Azure/Azurite/blob/v3.38.0/src/blob/middlewares/blobStorageContext.middleware.ts), [`constants.ts`](https://github.com/Azure/Azurite/blob/v3.38.0/src/common/utils/constants.ts), [`UnsupportedRequestError.ts`](https://github.com/Azure/Azurite/blob/v3.38.0/src/blob/generated/errors/UnsupportedRequestError.ts), [Azure/Azurite#2459](https://github.com/Azure/Azurite/issues/2459)
- Testcontainers for .NET 4.17.0: [`AzuriteContainer.cs`](https://github.com/testcontainers/testcontainers-dotnet/blob/4.17.0/src/Testcontainers.Azurite/AzuriteContainer.cs) and [`DockerContainer.Hostname`](https://github.com/testcontainers/testcontainers-dotnet/blob/4.17.0/src/Testcontainers/Containers/DockerContainer.cs)
