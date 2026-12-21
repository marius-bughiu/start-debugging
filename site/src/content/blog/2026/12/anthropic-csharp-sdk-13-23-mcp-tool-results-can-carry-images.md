---
title: "Anthropic C# SDK 13.23: MCP tool results can now carry images, and your text-only loop stops compiling"
description: "Anthropic 13.23.0 adds image blocks to mcp_tool_result behind the mcp-client-2026-11-21 beta. The item type changed from BetaTextBlock to a union, so code that read .Text fails with CS1061."
pubDate: 2026-12-21
tags:
  - "anthropic"
  - "claude"
  - "mcp"
  - "csharp"
  - "dotnet"
---

The `Anthropic` NuGet package 13.23.0 went out on 2026-12-18 ([release notes](https://github.com/anthropics/anthropic-sdk-csharp/releases/tag/Anthropic-v13.23.0)). The change that matters most for .NET code is about the MCP connector. The Messages API can now return **images** inside an `mcp_tool_result`, behind a new beta header, `mcp-client-2026-11-21`. A remote MCP server that renders a chart, a screenshot, or a diagram can hand the picture straight back through Claude, instead of a URL or a base64 string squeezed into text.

## The item type changed under you

Up to 13.22.0, the list form of `BetaMcpToolResultBlock.Content` was `IReadOnlyList<BetaTextBlock>`. In 13.23.0 it is `IReadOnlyList<BetaMcpToolResultContent>`, a union of `BetaTextBlock` and the new `BetaMcpToolResultImageBlock`. Code written against the old shape looks like this:

```csharp
if (result.Content.TryPickBetaMcpToolResultBlock(out var items))
    foreach (var item in items)
        Console.WriteLine(item.Text);
```

It builds on 13.22.0. On 13.23.0 it fails with `error CS1061: 'BetaMcpToolResultContent' does not contain a definition for 'Text'`. We checked both versions with a file-based app on SDK 10.0.302. The release notes describe it as a beta type change, but in practice it is a compile break, so plan for it before bumping the package.

## Reading text and images from a tool result

The fix is to switch over each item. Here is a full call with the new header, a remote MCP server, and a loop that prints text and saves images to disk. It compiles against `Anthropic` 13.23.0. It was not run against a live MCP server:

```csharp
using Anthropic;
using Anthropic.Models.Beta;
using Anthropic.Models.Beta.Messages;
using Messages = Anthropic.Models.Messages;

var client = new AnthropicClient();

BetaMessage message = await client.Beta.Messages.Create(new MessageCreateParams
{
    Model = Messages::Model.ClaudeSonnet5_5,
    MaxTokens = 1024,
    Betas = [AnthropicBeta.McpClient2026_11_21],
    McpServers =
    [
        new BetaRequestMcpServerUrlDefinition
        {
            Name = "charts",
            Url = "https://charts.example.com/mcp",
            AuthorizationToken = Environment.GetEnvironmentVariable("CHARTS_TOKEN"),
        },
    ],
    Tools = [new BetaMcpToolset { McpServerName = "charts" }],
    Messages = [new BetaUserMessageParam { Content = "Render last week's error rate and describe the spike." }],
});

foreach (var block in message.Content)
{
    if (!block.TryPickMcpToolResult(out var result))
        continue;

    if (result.Content.TryPickString(out var text))
    {
        Console.WriteLine(text);
    }
    else if (result.Content.TryPickBetaMcpToolResultBlock(out var items))
    {
        foreach (var item in items)
        {
            item.Switch(
                textBlock => Console.WriteLine(textBlock.Text),
                imageBlock =>
                {
                    if (imageBlock.Source.TryPickBetaBase64Image(out var image))
                        File.WriteAllBytes($"{result.ToolUseID}.png", Convert.FromBase64String(image.Data));
                });
        }
    }
}
```

The image source is a union too, and `BetaBase64ImageSource` is its only variant for now. It carries `Data` and `MediaType`, so check `MediaType` before you hard-code `.png` in real code.

## What the SDK does with the header for you

Two details in the 13.23.0 source are worth knowing:

- In the `IChatClient` adapter, a `HostedMcpServerTool` still adds `mcp-client-2025-11-20` by default. It only skips that header when you have already added `mcp-client-2026-11-21` yourself. So Microsoft.Extensions.AI callers opt in by putting the new value in their beta list.
- When the SDK replays server-tool history, `ServerToolHistory.GetRequiredBeta` picks `mcp-client-2026-11-21` for any `mcp_tool_result` that contains an `image` item. A conversation that already holds an image result keeps working on the next turn.

The same release also removes old beta header values from the enum, including `prompt-caching-2024-07-31`, `token-counting-2024-11-01`, and `extended-cache-ttl-2025-04-11`. Any code that still references those `AnthropicBeta` members also stops compiling, so delete them in the same upgrade.

If you are deciding between the raw SDK and `IChatClient` for this kind of work, the trade-offs are in our [Anthropic SDK vs Microsoft.Extensions.AI comparison](/2026/06/anthropic-sdk-vs-microsoft-extensions-ai-for-calling-claude-from-dotnet/).
