---
title: "MCP C# SDK 2.5.0 Drops .NET 8 and .NET 9 in a Minor Release"
description: "ModelContextProtocol 2.5.0 removes the net8.0 and net9.0 targets, adds net11.0, raises dependency floors to Microsoft.Extensions.AI 11.1.0, changes what ToContentBlock writes for function results, and adds an experimental McpClientTool.WithResultMarshaling hook."
pubDate: 2026-12-18
tags:
  - "mcp"
  - "dotnet"
  - "dotnet-11"
  - "csharp"
  - "ai-agents"
---

The official MCP C# SDK shipped [v2.5.0](https://github.com/modelcontextprotocol/csharp-sdk/releases/tag/v2.5.0) on December 18, 2026. The version number says minor, but the first item in the release notes is a breaking change: every package drops `net8.0` and `net9.0` and adds `net11.0`. If you are still on the [2.4.1 patch](/2026/12/mcp-csharp-sdk-2-4-1-writes-null-properties-in-structured-content/), check your target framework before letting Dependabot bump this one.

## Why a minor release can drop two runtimes

.NET 8 and .NET 9 both reached end of support on November 10, 2026. [PR #2099](https://github.com/modelcontextprotocol/csharp-sdk/pull/2099) adds a narrow exception to the SDK's [versioning policy](https://csharp.sdk.modelcontextprotocol.io/v2/versioning.html): target frameworks for out-of-support .NET versions may be removed in a MINOR release. The new target sets are:

| Packages | 2.4.x | 2.5.0 |
|---|---|---|
| Core, ModelContextProtocol, Extensions.Apps/Skills/Tasks | net10.0; net9.0; net8.0; netstandard2.0 | net11.0; net10.0; netstandard2.0 |
| ModelContextProtocol.AspNetCore | net10.0; net9.0; net8.0 | net11.0; net10.0 |

What happens on upgrade depends on which package you reference:

- **.NET 8/9 apps using `ModelContextProtocol.AspNetCore`** fail restore with `NU1202`. There is no `netstandard2.0` build to fall back to.
- **.NET 8/9 apps using `ModelContextProtocol` or `.Core`** silently resolve the `netstandard2.0` assets. They pull in `System.Text.Json` 11.0.1, which warns that it does not support `net8.0`, and that warning breaks builds with `TreatWarningsAsErrors`.
- **.NET 10 apps** build, but the dependency floors moved: `Microsoft.Extensions.AI.Abstractions` 11.1.0 and the 11.0.1 versions of the `Microsoft.Extensions.*` and `System.*` packages. A direct reference to an older version now fails with `NU1605` (package downgrade).

The PR's own guidance for apps that must stay on .NET 8 or 9 is to pin 2.4.x and reference a patched `System.Text.Json` directly, because older 10.0.x versions are covered by two published security advisories:

```xml
<ItemGroup>
  <PackageReference Include="ModelContextProtocol.AspNetCore" Version="2.4.1" />
  <PackageReference Include="System.Text.Json" Version="10.0.16" />
</ItemGroup>
```

One smaller side effect from `System.Diagnostics.DiagnosticSource` 11: the W3C `traceparent` header the SDK emits now ends in `-03` instead of `-01`, because the random-trace-ID flag is set. Tests that assert on the literal header need updating.

## ToContentBlock stops wrapping function results

[PR #1945](https://github.com/modelcontextprotocol/csharp-sdk/pull/1945) and [PR #2098](https://github.com/modelcontextprotocol/csharp-sdk/pull/2098) change what `ToContentBlock` produces for a `FunctionResultContent` whose result is not `AIContent`. In 2.4.1 a `"Sunny, 72F"` result became `{"$type":"functionResult","result":"Sunny, 72F","callId":"call_1",...}`, and that wrapper is what a model saw through `AsSamplingChatClient()` with function invocation. In 2.5.0 the text block is just `Sunny, 72F`. Strings are emitted as is, other values as JSON. If you parsed the wrapper to dig out `result`, read the text directly now.

## Hosts can decide what a tool call returns

The new API is `McpClientTool.WithResultMarshaling` ([PR #1803](https://github.com/modelcontextprotocol/csharp-sdk/pull/1803)), marked `[Experimental]` under `MCPEXP002`. By default, a `CallToolResult` with application `_meta`, `isError`, or `structuredContent` gets serialized whole into a `JsonElement`, so the model sees protocol JSON. The delegate replaces that conversion entirely:

```csharp
#pragma warning disable MCPEXP002
IList<McpClientTool> tools = await client.ListToolsAsync();

var textOnly = tools.Select(t => t.WithResultMarshaling((result, ct) =>
{
    if (result.IsError is true)
        throw new InvalidOperationException("Tool reported an error.");

    var text = string.Join("\n",
        result.Content.OfType<TextContentBlock>().Select(b => b.Text));
    return ValueTask.FromResult<object?>(text);
})).ToList();
```

Note that a delegate exception surfaces after the tool has already run, so for tools with side effects it is safer to return a value than to throw. The default behavior is unchanged when no delegate is set.

The full migration notes are in the [v2.5.0 release](https://github.com/modelcontextprotocol/csharp-sdk/releases/tag/v2.5.0). For .NET 10 and 11 servers the upgrade is mostly a dependency bump; for anything still on .NET 8 or 9, 2.4.x is the end of the line.
