---
title: "How to add a Docker HEALTHCHECK to a .NET 10 chiseled container without curl or wget"
description: "Chiseled and distroless .NET images have no shell, no curl and no package manager, so HEALTHCHECK CMD curl cannot work. Build a --healthcheck mode into the app itself, keep it from loading ASP.NET Core, avoid the Uri file:/// trap, and know when you need no HEALTHCHECK at all."
pubDate: 2026-12-13
template: how-to
tags:
  - "dotnet-10"
  - "docker"
  - "containers"
  - "aspnetcore"
  - "health-checks"
---

**Short answer:** in a chiseled image (`mcr.microsoft.com/dotnet/aspnet:10.0-noble-chiseled`) there is no shell, no `curl`, no `wget` and no `apt` to install them, so the usual `HEALTHCHECK CMD curl -f http://localhost:8080/healthz || exit 1` cannot run. Ship the probe inside your own app instead: when it starts with `--healthcheck`, it sends one `HttpClient` request to its own `/healthz` endpoint and exits with 0 or 1, and the Dockerfile uses the exec form `HEALTHCHECK CMD ["dotnet", "/app/WebApp.dll", "--healthcheck"]`. Branch on the flag before anything references ASP.NET Core types, and don't let `Uri.TryCreate` turn `/healthz` into `file:///healthz`. If you only run on Kubernetes, you need none of this, because kubelet probes come from outside the container. Everything below targets .NET 10 (ASP.NET Core runtime 10.0.10, SDK 10.0.302).

## Why curl is missing and why that is the point

The [dotnet-docker chiseled documentation](https://github.com/dotnet/dotnet-docker/blob/main/documentation/ubuntu-chiseled.md) describes these images as distroless: the minimal set of packages to run .NET, a non-root user by default, no package manager, no shell. That last point breaks two common patterns at once. `HEALTHCHECK CMD curl ... || exit 1` in shell form needs `/bin/sh` to interpret the `||`, and even the exec form `["curl", ...]` needs a `curl` binary that isn't in the image. You can't `RUN apt-get install curl` on top either, because there is no `apt` and no shell for `RUN` to use.

Installing curl into a non-chiseled image works, but it undoes what you picked chiseled for: one more binary with a network stack and a CVE history, plus its shared library chain, all to make one HTTP GET every 30 seconds. Switching to `aspnet:10.0-alpine` for BusyBox `wget` swaps your base image to get a health check.

This gap is a known one. [dotnet/dotnet-docker#4300](https://github.com/dotnet/dotnet-docker/issues/4300), "Consider defining a helper 'health check' utility for distroless scenarios", has been open since January 2023. It was pulled into .NET 10 planning, but no official tool ships today, and the thread is full of people writing their own small probe. The approach in this post is the one that needs no extra binary at all: the app already contains .NET, `HttpClient` and a health endpoint, so let it probe itself.

## Do you need a HEALTHCHECK at all?

Check which orchestrator reads it before writing any code:

- **Kubernetes ignores Dockerfile `HEALTHCHECK`.** Liveness, readiness and startup probes are declared in the Pod spec, and an `httpGet` probe is sent by the kubelet from outside the container. Nothing needs to exist inside the image. Rich Lander says so in the #4300 thread: not needed for Kubernetes, this is a Docker Compose need.
- **Docker, Docker Compose, Swarm and AWS ECS** do run a command inside the container. Compose's `depends_on: condition: service_healthy` and ECS container health checks are the usual reasons people hit this question.
- **OCI-format images drop `HEALTHCHECK`.** The instruction is a Docker image-format field. The [Buildah docs](https://github.com/containers/buildah/blob/main/docs/buildah-config.1.md) state that health check settings are not present in the OCIv1 image format and are discarded when writing OCI images. The .NET SDK container tooling (`dotnet publish /t:PublishContainer`) has no health check property at all; in the #4300 thread, Chet Husk explains this was a deliberate choice because OCI images don't use it.

So if your image is built by the SDK tooling, or you deploy to Kubernetes only, put the health check in the Compose file or the Pod spec, not in the image. The self-probe below still helps the Compose case, because Compose's `healthcheck.test` runs inside the container just like `HEALTHCHECK` does.

## How Docker runs the probe command

A few facts from the [Dockerfile reference](https://docs.docker.com/reference/dockerfile/#healthcheck) and the Moby source decide how the probe must behave:

1. Exit code 0 means healthy, 1 means unhealthy, and 2 is reserved and should not be used. In [`daemon/health.go`](https://github.com/moby/moby/blob/master/daemon/health.go) Moby only compares against 0, so any non-zero code counts as a failure, but returning exactly 1 keeps you inside the documented contract.
2. Defaults are `--interval=30s`, `--timeout=30s`, `--start-period=0s`, `--retries=3`. `--start-interval` (default 5s) needs Docker Engine 25.0 or later.
3. The command runs as an exec in the container with the container's `User`, `WorkingDir` and environment (`execConfig.User = cntr.Config.User`, `execConfig.WorkingDir = cntr.Config.WorkingDir` in `health.go`). So the probe sees `ASPNETCORE_HTTP_PORTS` and runs as the non-root `app` user (UID 1654), which is fine because it only opens an outgoing connection.
4. Only the first 4096 bytes of the probe's output are kept for `docker inspect`. One short line is enough.
5. Only the last `HEALTHCHECK` in a Dockerfile counts.

## Building the self-probe

### Step 1: put the probe in its own class

```csharp
// .NET 10, C# 14. HealthProbe.cs
static class HealthProbe
{
    public static async Task<int> RunAsync(string[] args)
    {
        // args: --healthcheck [path or absolute URL]
        var target = args.Length > 1 ? args[1] : "/healthz";

        // On Linux and macOS "/healthz" parses as an absolute file:///healthz URI,
        // so check the scheme instead of trusting UriKind.Absolute.
        var uri = Uri.TryCreate(target, UriKind.Absolute, out var abs) && abs.Scheme is "http" or "https"
            ? abs
            : new Uri($"http://127.0.0.1:{FirstHttpPort()}{target}");

        using var http = new HttpClient { Timeout = TimeSpan.FromSeconds(3) };
        try
        {
            using var response = await http.GetAsync(uri, HttpCompletionOption.ResponseHeadersRead);
            Console.WriteLine($"{(int)response.StatusCode} {uri}");
            return response.IsSuccessStatusCode ? 0 : 1;
        }
        catch (Exception ex)
        {
            Console.WriteLine($"unreachable {uri}: {ex.GetType().Name}: {ex.Message}");
            return 1; // never 2: Docker reserves it
        }
    }

    static string FirstHttpPort()
    {
        // The .NET images set ASPNETCORE_HTTP_PORTS=8080; it may hold "8080;8081".
        var ports = Environment.GetEnvironmentVariable("ASPNETCORE_HTTP_PORTS");
        if (string.IsNullOrWhiteSpace(ports)) return "8080";
        return ports.Split([';', ','], StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)[0];
    }
}
```

The port comes from `ASPNETCORE_HTTP_PORTS`, which the [runtime-deps chiseled Dockerfile](https://github.com/dotnet/dotnet-docker/blob/main/src/runtime-deps/10.0/noble-chiseled/amd64/Dockerfile) sets to `8080` along with `APP_UID=1654` and `DOTNET_SYSTEM_GLOBALIZATION_INVARIANT=true`. Reading it means the probe follows the app if you change the port. If you bind with `ASPNETCORE_URLS` instead, pass a full URL as the second argument.

The `HttpClient.Timeout` of 3 seconds must stay below Docker's `--timeout`. If Docker's timeout fires first, the exec is killed and the reason in `docker inspect` is a generic timeout instead of your one-line message.

### Step 2: branch before the web host exists

```csharp
// .NET 10, C# 14. Program.cs
using Microsoft.Extensions.Diagnostics.HealthChecks;

if (args is ["--healthcheck", ..])
    return await HealthProbe.RunAsync(args);

return RunWeb(args);

static int RunWeb(string[] args)
{
    var builder = WebApplication.CreateBuilder(args);
    builder.Services.AddHealthChecks()
        .AddCheck("self", () => HealthCheckResult.Healthy());

    var app = builder.Build();
    app.MapHealthChecks("/healthz");
    app.MapGet("/", () => "Hello");
    app.Run();
    return 0;
}
```

The separate `RunWeb` method matters more than it looks. With top-level statements everything you write ends up in one compiler-generated `Main` (for an `await`, its async state machine). If the web host code sits in that same method body, the JIT compiles it before the `if` runs and loads every assembly the method references, even though the probe path returns before touching any of it. Moving the host into its own method means the probe path never compiles it.

Measured on the same app published both ways (runtime 10.0.10, macOS 27 arm64, framework-dependent Release build, `HC_DEBUG` printing `AppDomain.CurrentDomain.GetAssemblies()` from inside the probe):

| Variant | Assemblies loaded in probe mode | Max RSS |
| --- | --- | --- |
| Web host inline in top-level statements | 35 | ~60.5 MB |
| Web host in a separate `RunWeb` method | 22 | ~56.7 MB |

Of the 13 extra assemblies in the inline variant, 12 were ASP.NET Core and Microsoft.Extensions ones (`Microsoft.AspNetCore`, `Microsoft.AspNetCore.Routing`, `Microsoft.AspNetCore.Http.Abstractions`, `Microsoft.AspNetCore.Diagnostics.HealthChecks`, `Microsoft.Extensions.Diagnostics.HealthChecks`, the `Microsoft.Extensions.*.Abstractions` set and `Microsoft.Extensions.Features`) and the last was `System.ComponentModel`. Wall time barely moved on this machine (about 45 ms per probe in both cases), so this is about not doing pointless work every 30 seconds for the life of the container, not a dramatic speedup. It also keeps the probe independent of host configuration: nothing reads `appsettings.json`, nothing starts logging providers, nothing tries to bind a port.

### Step 3: wire it into the Dockerfile

```dockerfile
# .NET 10, Docker Engine 25.0+ (for --start-interval)
FROM mcr.microsoft.com/dotnet/sdk:10.0 AS build
WORKDIR /src
COPY . .
RUN dotnet publish WebApp/WebApp.csproj -c Release -o /app

FROM mcr.microsoft.com/dotnet/aspnet:10.0-noble-chiseled
WORKDIR /app
COPY --from=build /app .
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --start-interval=2s --retries=3 \
    CMD ["dotnet", "/app/WebApp.dll", "--healthcheck"]
ENTRYPOINT ["dotnet", "/app/WebApp.dll"]
```

Use the exec form (JSON array). The shell form wraps the command in `/bin/sh -c`, and there is no `/bin/sh`. `dotnet` resolves because the [runtime image Dockerfile](https://github.com/dotnet/dotnet-docker/blob/main/src/runtime/10.0/noble-chiseled/amd64/Dockerfile) installs the runtime to `/usr/share/dotnet` and copies a `dotnet` symlink into `/usr/bin`. Use an absolute path to the DLL so the probe doesn't depend on `WORKDIR` (it does inherit it, but absolute paths survive a later `WORKDIR` change).

For Docker Compose, the same command goes into the service, which also works for images built by `dotnet publish /t:PublishContainer` that carry no `HEALTHCHECK`:

```yaml
# Docker Compose, image built with the .NET 10 SDK container tooling
services:
  api:
    image: webapp:latest
    healthcheck:
      test: ["CMD", "dotnet", "/app/WebApp.dll", "--healthcheck"]
      interval: 30s
      timeout: 5s
      start_period: 20s
      retries: 3
  worker:
    image: worker:latest
    depends_on:
      api:
        condition: service_healthy
```

## Verifying the exit codes

Docker was not available on the machine used for this post, so the image itself was not built or run. What was run is the exact probe logic as processes against a running copy of the app: the server with `ASPNETCORE_HTTP_PORTS=8080 dotnet WebApp.dll`, then the probe with `dotnet WebApp.dll --healthcheck` from a second shell with the same environment. The test app added a `/toggle` endpoint that flips the health check to `Unhealthy` and a `/slow` endpoint that waits 10 seconds:

```text
$ dotnet out/WebApp.dll --healthcheck
200 http://127.0.0.1:8080/healthz
exit=0

$ curl -X POST http://127.0.0.1:8080/toggle   # check now returns Unhealthy
$ dotnet out/WebApp.dll --healthcheck
503 http://127.0.0.1:8080/healthz
exit=1

$ dotnet out/WebApp.dll --healthcheck /slow
unreachable http://127.0.0.1:8080/slow: TaskCanceledException: The request was canceled due to the configured HttpClient.Timeout of 3 seconds elapsing.
exit=1                                         # after 3.04 s

$ ASPNETCORE_HTTP_PORTS=9999 dotnet out/WebApp.dll --healthcheck
unreachable http://127.0.0.1:9999/healthz: HttpRequestException: Connection refused (127.0.0.1:9999)
exit=1

$ ASPNETCORE_HTTP_PORTS="8080;8081" dotnet out/WebApp.dll --healthcheck
200 http://127.0.0.1:8080/healthz
exit=0
```

`MapHealthChecks` maps `Unhealthy` to HTTP 503 by default and `Healthy` and `Degraded` to 200, so a `Degraded` app reports healthy to Docker. That's usually what you want for a restart decision. If not, remap the status codes through `HealthCheckOptions.ResultStatusCodes`.

## The Uri gotcha that crashed the first version

The first version of the probe used plain `Uri.TryCreate(target, UriKind.Absolute, out var abs) ? abs : new Uri(...)`, on the assumption that `"/healthz"` is relative. On Linux and macOS it isn't:

```csharp
// .NET 10, run with `dotnet run uri.cs` on macOS arm64
Console.WriteLine(Uri.TryCreate("/healthz", UriKind.Absolute, out var u) + " " + u?.Scheme + " " + u);
// True file file:///healthz
```

On Unix, `System.Uri` treats a leading `/` as an absolute file path, so the probe called `HttpClient.GetAsync(file:///healthz)` and died with an unhandled `NotSupportedException: The 'file' scheme is not supported.` The process exited with 134 (SIGABRT). Docker would still count that as unhealthy, since anything non-zero is a failure, but the container would be marked unhealthy forever while the app is fine, and the output would be a stack trace. The fix is the scheme check in Step 1, plus a catch-all so an unexpected exception still returns 1 with a readable line. Because the behaviour is tied to Unix path rules, test the probe on Linux or macOS, not only on a Windows dev box.

## Startup cost compared with curl and a native AOT probe

A health check runs for the whole life of the container, so the per-run cost is worth knowing. Average wall time over 20 sequential runs against the same local endpoint (macOS 27 arm64, runtime 10.0.10; expect different absolute numbers on Linux x64 in a container):

| Probe | ms per run | Max RSS |
| --- | --- | --- |
| `dotnet WebApp.dll --healthcheck` (JIT, framework-dependent) | 44.6 | ~56.7 MB |
| Separate native AOT probe (`PublishAot=true`, `InvariantGlobalization=true`) | 7.2 | ~12.3 MB |
| `curl -fsS` (macOS system curl) | 5.4 | n/a |

At the default 30-second interval, 45 ms of mostly CPU is about 0.15% of one core, and the 57 MB only exists for those 45 ms. For most services the self-probe is good enough, and it adds zero bytes to the image: the published app grew by one small class.

If you want curl-like cost, publish a separate tiny console probe with native AOT and copy it into the image. The test probe, the same `HttpClient` logic taking a URL argument, came out at 5.1 MB stripped for osx-arm64; a linux-x64 build has to be compiled on Linux or in the SDK image, so that size was not measured here. The tradeoff is a second project and a second build stage per architecture, which is the route the community image `alexaka1/distroless-dotnet-healthchecks` mentioned in #4300 packages for you. If you choose an AOT probe, `runtime-deps:10.0-noble-chiseled` is enough as a base, and that probe also works for native AOT apps that have no `dotnet` host to call.

## Edge cases and variants

- **Native AOT apps.** There is no `dotnet` executable in a `runtime-deps` image, so the command is `["/app/WebApp", "--healthcheck"]`. The probe code in Step 1 is trimming and AOT safe; `HttpClient` is fully supported under AOT.
- **HTTPS only inside the container.** Prefer probing a plain HTTP port bound to the container. If you must probe HTTPS against a dev certificate, the probe needs a `SocketsHttpHandler` with a custom certificate callback; scope it to the probe's handler only, never the app's.
- **`-extra` images.** `aspnet:10.0-noble-chiseled-extra` adds ICU and tzdata, per the [image variants doc](https://github.com/dotnet/dotnet-docker/blob/main/documentation/image-variants.md). It still has no curl, wget or shell, so the same approach applies.
- **Probe checks the process, not the network path.** The self-probe confirms Kestrel answers on loopback. It doesn't confirm the port is published or that a reverse proxy can reach it. That's the orchestrator's or load balancer's job.
- **Don't put expensive checks behind `/healthz`.** Docker calls it every interval forever. Split liveness from readiness with tags, as shown in the [health check endpoint guide](/2026/07/how-to-add-a-health-check-endpoint-to-a-minimal-api-in-aspnetcore-11/), and point the container probe at the cheap liveness endpoint.

## Related reading

- The [complete guide to health check endpoints in an ASP.NET Core minimal API](/2026/07/how-to-add-a-health-check-endpoint-to-a-minimal-api-in-aspnetcore-11/) covers the `/healthz` side: custom `IHealthCheck` classes, liveness vs readiness tags and response writers.
- If your image comes from the SDK rather than a Dockerfile, see [publishing a .NET 11 app as a container image with PublishContainer](/2026/07/how-to-publish-a-dotnet-11-app-as-a-container-image-with-publishcontainer/), then put the probe in Compose as shown above.
- Choosing between [framework-dependent, self-contained and native AOT container images](/2026/09/framework-dependent-vs-self-contained-vs-native-aot-for-a-dotnet-11-container-image/) decides whether the `HEALTHCHECK` command starts with `dotnet` or with your binary.
- For `depends_on: condition: service_healthy` in a multi-service setup, compare [Aspire with Docker Compose for local development](/2026/08/aspire-vs-docker-compose-for-local-multi-service-development/).
- Chiseled images skip ICU by default; if a culture lookup fails after switching, read [fixing "Couldn't find a valid ICU package"](/2026/07/fix-couldnt-find-a-valid-icu-package-installed-on-the-system/).

## Sources

- [Dockerfile reference: HEALTHCHECK](https://docs.docker.com/reference/dockerfile/#healthcheck)
- [Moby `daemon/health.go`](https://github.com/moby/moby/blob/master/daemon/health.go): exit code handling, user, working directory and environment of the probe exec
- [dotnet-docker: Ubuntu Chiseled images](https://github.com/dotnet/dotnet-docker/blob/main/documentation/ubuntu-chiseled.md) and [image variants](https://github.com/dotnet/dotnet-docker/blob/main/documentation/image-variants.md)
- [runtime-deps 10.0 noble-chiseled Dockerfile](https://github.com/dotnet/dotnet-docker/blob/main/src/runtime-deps/10.0/noble-chiseled/amd64/Dockerfile) and [runtime 10.0 noble-chiseled Dockerfile](https://github.com/dotnet/dotnet-docker/blob/main/src/runtime/10.0/noble-chiseled/amd64/Dockerfile)
- [dotnet/dotnet-docker#4300: helper health check utility for distroless scenarios](https://github.com/dotnet/dotnet-docker/issues/4300)
- [Buildah `config` docs: health check settings are discarded in OCIv1 images](https://github.com/containers/buildah/blob/main/docs/buildah-config.1.md)
- [Containerize a .NET app reference (SDK container publishing properties)](https://learn.microsoft.com/en-us/dotnet/core/containers/publish-configuration)
- [Kubernetes: configure liveness, readiness and startup probes](https://kubernetes.io/docs/tasks/configure-pod-container/configure-liveness-readiness-startup-probes/)
- [Stack Overflow: best approach for Docker health checks in .NET containers without curl/wget](https://stackoverflow.com/questions/79951754)
