---
title: "Aspire 17.0.2: your Compose and Kubernetes dashboard finally leaves the nightly image"
description: "Aspire 17.0.2 shipped on December 16, 2026. Docker Compose and Kubernetes publishers now emit mcr.microsoft.com/aspire/dashboard:17.0 instead of the nightly repository, and Windows AppHost restarts stop tripping over MSB4166. What changed, why artifacts from 17.0.0 and 17.0.1 still point at nightly, and how to fix them without regenerating."
pubDate: 2026-12-20
tags:
  - "aspire"
  - "docker-compose"
  - "kubernetes"
  - "dotnet-10"
---

[Aspire 17.0.2](https://github.com/microsoft/aspire/releases/tag/v17.0.2) went out on December 16, 2026, twelve days after [17.0.1](/2026/12/aspire-17-0-1-dotnet-test-runs-mtp-apphost-tests-again/). It is a two-fix patch, but one of those fixes touches every deployment artifact you generated with the Docker Compose or Kubernetes publisher since 17.0 shipped.

## The dashboard image came from the wrong repository

When the Compose or Kubernetes publisher writes out your app, it injects an Aspire Dashboard container next to your services. The image name comes from a single shared constant, `DashboardImage.Name`. On the `release/17.0` branch, which produced the 17.0.0 and 17.0.1 packages, that constant pointed at the nightly repository. So a published `docker-compose.yaml` looked like this:

```yaml
services:
  env-dashboard:
    image: "mcr.microsoft.com/aspire/nightly/dashboard:17.0"
    environment:
      ASPIRE_DASHBOARD_TELEMETRY_OPTOUT: "true"
```

The tag is correct: the publisher pins the image to your Aspire `major.minor`, so you get `17.0` rather than a mutable `:latest`. The repository is not. According to the [fix commit](https://github.com/microsoft/aspire/commit/70962b4e91), the nightly `17.0` tag was last pushed on November 7, 2026, from a `main` build dated November 4. That build predates 17.0.1, so deployed dashboards were running without the dashboard servicing fixes that shipped in the 17.0.x patches. Nothing errors and nothing warns; the dashboard simply runs older code than the packages you referenced.

17.0.2 changes the constant to `mcr.microsoft.com/aspire/dashboard`. Tag resolution is unchanged, and in the stable repository `17.0` moves forward to the latest released 17.0 patch, so a regenerated manifest now picks up dashboard fixes as they ship.

## Artifacts you already generated are not fixed

This is the part that is easy to miss. The fix lives in the publisher, not in the image. Compose files and Kubernetes manifests written by 17.0.0 or 17.0.1 keep the nightly reference until you run the publisher again with 17.0.2. If you commit generated artifacts to a repository or hand them to a deployment pipeline, search for the old string:

```bash
grep -rn "aspire/nightly/dashboard" ./aspire-output ./deploy
```

You have two options. Bump `Aspire.Hosting.*` packages and the AppHost SDK to 17.0.2 and regenerate, or edit the existing files by hand and replace the image with `mcr.microsoft.com/aspire/dashboard:17.0`, which is what the release notes recommend.

If you cannot move to 17.0.2 yet, you can override the image from the AppHost instead of patching output. The Compose dashboard is a regular `ContainerResource`, and `WithDashboard` hands you its builder:

```csharp
var builder = DistributedApplication.CreateBuilder(args);

builder.AddDockerComposeEnvironment("env")
    .WithDashboard(dashboard => dashboard
        .WithImage("mcr.microsoft.com/aspire/dashboard", "17.0"));
```

`WithImage` replaces the image annotation the publisher set when it created the dashboard resource, so the generated file carries the stable repository. Remove the override once you are on 17.0.2, since the default then matches it. This snippet is based on the 17.0.2 source of `DockerComposeEnvironmentExtensions` and was not run for this post.

## Windows AppHost restarts stop hitting MSB4166

The second fix, [#22840](https://github.com/microsoft/aspire/pull/22840), is Windows-only. With MSBuild node reuse on, restarting an AppHost could fail with `MSB4166` because a new DCP run tried to talk to worker nodes left behind by the previous one. Each DCP run now gets its own MSBuild worker nodes for coordinated builds and project rebuilds. Workers are still shared within a run, but not across runs, so a warm restart can be slightly slower. Linux and macOS behave as before.

## Worth doing this week

If you only run Aspire locally, 17.0.2 is a quiet upgrade. If you publish with `aspire publish` to Compose or Kubernetes, grep your generated output for `aspire/nightly` today: that string is the only sign your dashboard is not running the build you think it is.
