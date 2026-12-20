---
title: "ASP.NET Core 11 cheat sheet"
description: "ASP.NET Core 11 in one place: minimal APIs, OpenAPI, authentication, rate limiting, OpenTelemetry, Native AOT, and the Kestrel/HTTP-3 wins."
tagline: "The ASP.NET Core 11 bits worth bookmarking."
pubDate: 2026-05-03
updatedDate: 2026-12-20
indexTags:
  - "aspnetcore"
  - "aspnet-core"
  - "aspnet"
---

Every post on the site about **ASP.NET Core 11** - minimal APIs, OpenAPI, authentication, rate limiting, observability, Native AOT, and the Blazor rendering changes in the .NET 11 cycle.

## What to read first

Settle the forks: [minimal APIs vs controllers](/2026/05/minimal-apis-vs-controllers-in-aspnetcore-11/) leads, [Blazor Server vs WebAssembly vs United in .NET 11](/2026/05/blazor-server-vs-webassembly-vs-united-in-dotnet-11/) settles the UI hosting model, and [gRPC vs REST vs SignalR](/2026/08/grpc-vs-rest-vs-signalr-for-service-to-service-calls-in-dotnet-11/) picks the transport. To secure it, [JWT vs cookie authentication](/2026/06/jwt-vs-cookie-authentication-in-aspnetcore-11/) leads, then [validating issuer, audience, and lifetime](/2026/06/how-to-validate-a-jwts-issuer-audience-and-lifetime-in-aspnetcore-11/) is the config people get wrong, and [endpoints that 401 instead of redirecting to login](/2026/09/fix-aspnetcore-api-endpoints-return-401-instead-of-redirecting-to-login-dotnet-10/) is the upgrade surprise. [Per-endpoint rate limiting](/2026/04/how-to-add-per-endpoint-rate-limiting-in-aspnetcore-11/) and [OpenAPI auth flows](/2026/04/how-to-add-openapi-authentication-flows-to-swagger-ui-dotnet-11/) come first; [a nullable controller response](/2026/10/how-to-mark-a-controller-action-response-as-nullable-in-aspnetcore-openapi/) needs an explicit hint, and [nullable enums](/2026/11/nullable-enums-in-dotnet-10-built-in-openapi-vs-swashbuckle/) need a schema transformer. On MVC, [`CreatedAtAction` finds no route](/2026/12/fix-createdataction-no-route-matches-the-supplied-values-in-aspnetcore/) when you pass the action name with its `Async` suffix. On Blazor WebAssembly, [the ignored Blazor-Environment header](/2026/11/fix-blazor-webassembly-dotnet-10-ignores-blazor-environment-header/) is the deploy surprise, and [a `TypeLoadException` for `IApiEndpointMetadata`](/2026/12/fix-typeloadexception-could-not-load-type-iapiendpointmetadata-dotnet-10/) means a preview-built Scalar package.

In the pipeline, [endpoint filters vs middleware](/2026/07/endpoint-filters-vs-middleware-in-aspnetcore-11/) settles that fork, and for caching, [output vs response caching](/2026/07/output-caching-vs-response-caching-in-aspnetcore-11/) is the call; for startup, [interdependent async singletons](/2026/11/how-to-initialize-interdependent-async-singletons-at-startup-in-aspnetcore/) belong in `IHostedLifecycleService.StartingAsync`, and behind nginx, [h2c in Kestrel](/2026/11/how-to-accept-http2-cleartext-h2c-in-kestrel-behind-nginx-on-dotnet-10/) needs an HTTP/2-only endpoint. For observability, [OpenTelemetry](/2026/05/how-to-use-opentelemetry-with-dotnet-11-and-a-free-backend/) and [Serilog and Seq](/2026/05/how-to-set-up-structured-logging-with-serilog-and-seq-in-dotnet-11/) are the starting points.

Coming from ASP.NET Framework? Start with [migrating `System.Web.HttpContext` to ASP.NET Core](/2026/06/migrate-from-system-web-httpcontext-to-aspnetcore-httpcontext/).

## What's on this page

The list below auto-collects posts tagged `aspnetcore` or `aspnet`, newest first.

The companion [`.NET 11 tracker`](/pillars/dotnet-11-tracker/) collects the broader release; many posts overlap.
