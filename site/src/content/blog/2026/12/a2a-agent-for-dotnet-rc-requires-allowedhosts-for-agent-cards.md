---
title: "A2A Agent for .NET Hits RC, and Every Agent Card Now Needs an allowedHosts List"
description: "Microsoft.Agents.AI.A2A 1.29.0-rc1 promotes the .NET A2A client to release candidate. GetAIAgentAsync and AsAIAgent now require allowedHosts, HTTP card hosts need an explicit opt-in, and the extensions return A2AAgent. Here is what to change."
pubDate: 2026-12-11
tags:
  - "agent-framework"
  - "dotnet"
  - "ai-agents"
  - "a2a"
---

The client half of the A2A (Agent2Agent) integration in Microsoft Agent Framework for .NET is now a release candidate. [Microsoft.Agents.AI.A2A 1.29.0-rc1](https://www.nuget.org/packages/Microsoft.Agents.AI.A2A) shipped on December 8, 2026 with the [dotnet-1.29.0 release](https://github.com/microsoft/agent-framework/releases/tag/dotnet-1.29.0), and the [announcement](https://devblogs.microsoft.com/agent-framework/a2a-agent-for-net-reaches-release-candidate/) calls the API feature-complete: from here to GA the team expects only targeted fixes. The hosting packages, `Microsoft.Agents.AI.Hosting.A2A` and `Microsoft.Agents.AI.Hosting.A2A.AspNetCore`, stay in preview.

An RC usually means "nothing new to learn", but this one ships a breaking change that will stop existing code from compiling.

## Agent cards are now resolved against an allowlist

An A2A agent card at `/.well-known/agent-card.json` tells the client where the agent lives. Before 1.29, the client went to whatever URL the card said. A card served from one host could send your prompts, and whatever data they carry, to a different one. [PR #10477](https://github.com/microsoft/agent-framework/pull/10477) closes that gap: `GetAIAgentAsync` and `AsAIAgent` now take an `allowedHosts` parameter, and the client checks the card's destination against it.

```csharp
using A2A;
using Microsoft.Agents.AI;
using Microsoft.Agents.AI.A2A;

A2ACardResolver resolver = new(new Uri("https://contract-review.contoso.com"));
string[] allowedHosts = ["contract-review.contoso.com"];

A2AAgent agent = await resolver.GetAIAgentAsync(allowedHosts);

AgentResponse response = await agent.RunAsync("What needs legal approval?");
Console.WriteLine(response.Text);
```

The release notes spell out the rules:

- List specific hosts. You can add a port where you need one.
- `null` allows any host. That is the old behavior, and passing it means turning the check off on purpose.
- An empty collection allows no host at all.
- HTTPS is required. To call a trusted plain-HTTP endpoint (a local dev container, say), set `AllowAgentCardHostsInsecureHttp`.
- If you pass your own `HttpClient`, configure it not to follow redirects or store cookies, and to check certificate revocation.

## The other changes in the RC

The extension class is now `AgentCardExtensions`, renamed from `A2AAgentCardExtensions`. This only matters if you call the extension methods statically. `AsAIAgent` returns `A2AAgent` and `GetAIAgentAsync` returns `Task<A2AAgent>`, so you no longer need to cast. A delegate typed as `Func<Task<AIAgent>>` will need updating, because `Task<T>` is not covariant.

Non-streamed replies from the remote agent now always use `ChatRole.Assistant`. If your code relied on the role the remote agent reported, read it from `RawRepresentation`.

Since the 1.28 preview the client also gained gRPC transport. You opt in with `PreferredBindings` and add the optional `A2A.Grpc` package. Task status messages from the remote agent now show up in the `AgentResponse`. The move from separate id, name and description overloads to a single `A2AAgentOptions` object happened in 1.28, covered in [the 1.28 A2A breakdown](/2026/11/agent-framework-1-28-a2a-hosting-returns-messages-only/).

## Upgrading to 1.29

The rest of dotnet-1.29.0 also has wide reach. It adds `net11.0` and drops the `net8.0` and `net9.0` assets, which matches .NET 8 and 9 leaving support on November 10. It also moves to `Microsoft.Extensions.AI` 11.0.1 and `Azure.AI.Projects` 3.0.0. A project still targeting `net9.0` will fail to restore, regardless of the A2A changes.

```bash
dotnet add package Microsoft.Agents.AI.A2A --version 1.29.0-rc1
```

Once you upgrade, every `GetAIAgentAsync` and `AsAIAgent` call without an `allowedHosts` argument becomes a compile error. Pass a real host list rather than `null`. The check exists because agent cards are untrusted input, and the samples in [dotnet/samples/02-agents/A2A](https://github.com/microsoft/agent-framework/tree/main/dotnet/samples/02-agents/A2A) show the intended shape.
