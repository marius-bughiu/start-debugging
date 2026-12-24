---
title: "Anthropic C# SDK 13.25 Finishes Truncated Claude Responses, and Breaks Libraries That Read StopDetails"
description: "Anthropic 13.25.0 adds BetaAutoResumeHandler, which continues a response cut off at max_tokens as one stream. It also turns the beta StopDetails into a union, so old binaries throw MissingMethodException."
pubDate: 2026-12-24
tags:
  - "anthropic"
  - "claude"
  - "csharp"
  - "dotnet"
  - "llm"
---

The `Anthropic` NuGet package [13.25.0](https://github.com/anthropics/anthropic-sdk-csharp/releases/tag/Anthropic-v13.25.0) shipped on December 22, 2026. It adds a handler that continues a Claude response cut off at `max_tokens`, with no "please continue" prompt. It also changes a property type in a way that compiles fine in your app and then fails at runtime inside a library you did not rebuild.

## One handler, one uninterrupted stream

The API side is [Resumable Messages](https://platform.claude.com/docs/en/build-with-claude/resumption), a beta. When a turn stops at `max_tokens`, the server timeout, or `pause_turn`, the response can carry a token. Sending that token back makes Claude continue from where it stopped, even mid-sentence. `BetaAutoResumeHandler` does this for you:

```csharp
using Anthropic;
using Anthropic.Helpers;
using Anthropic.Models.Beta.Messages;
using Model = Anthropic.Models.Messages.Model;

AnthropicClient client = new() { Handlers = [new BetaAutoResumeHandler(maxResumes: 3)] };

BetaMessageContentAggregator aggregator = new();
var stream = client.Beta.Messages.CreateStreaming(new MessageCreateParams
{
    Model = Model.ClaudeOpus5_6,
    MaxTokens = 32768,
    Messages = [new BetaUserMessageParam { Content = "Write a long guide to SQL indexes." }],
});

await foreach (var e in stream.CollectAsync(aggregator))
{
    if (e.TryPickContentBlockDelta(out var delta) && delta.Delta.TryPickText(out var text))
        Console.Write(text.Text);
}

Console.WriteLine(aggregator.Message().StopReason?.Raw());
```

We ran this client code on .NET 10 against a local mock server, not the live API. The mock cut the first response at `An ind`. The handler sent a second request with the token, skipped the replayed text, and the caller saw `An ind` followed by `ex speeds up reads.` with a final `end_turn`.

Only `client.Beta.Messages` is covered. The handler adds the `resumption-2026-10-08` beta header itself.

## Old binaries throw MissingMethodException

On beta messages, `StopDetails` used to be `BetaRefusalStopDetails`. It is now `BetaStopDetails`, a union. We compiled this helper against 13.24.0 and loaded it in an app on 13.25.0:

```csharp
public static string? Category(BetaMessage m) => m.StopDetails?.Category?.Raw();
```

```text
MissingMethodException: Method not found: 'Anthropic.Models.Beta.Messages.BetaRefusalStopDetails
Anthropic.Models.Beta.Messages.BetaMessage.get_StopDetails()'.
```

Rebuilding from source gives `error CS1061` instead, which is easier to find. The new form is:

```csharp
public static string? Category(BetaMessage m) =>
    m.StopDetails?.TryPickRefusal(out var refusal) == true ? refusal.Category?.Raw() : null;
```

If the call sits in a NuGet package you consume, hold `Anthropic` at 13.24.0 until that package is rebuilt. `StopDetails` on the non-beta `Message` keeps its old type.

## What to check before turning it on

- **`MaxTokens` is per request, not per turn.** Each resume is billed, and earlier output the model sees counts as input. `maxResumes: 3` with `MaxTokens = 32768` allows up to 131,072 output tokens.
- **A turn that is still cut off can look empty.** When the limit is reached mid-block, the partial text moves to `IncompleteContent`. In our mock run, a turn we declined to resume had no text in `Content`, while the same cut without the handler did.
- **Some turns get no token.** With strict tools or structured outputs, a turn can pause [only directly after a server tool call or result](https://platform.claude.com/docs/en/build-with-claude/resumption-requests#stops-with-no-token).
- **It cannot be combined with `BetaRefusalFallbackHandler`.** Use the `Fallbacks` request parameter where it is available.

For finer control, pass `shouldResume` and return `false` to stop, for example once `ctx.Message.Usage.OutputTokens` passes your budget.

This is the second type change in the beta namespace within a week, after [13.23 turned MCP tool results into a union](/2026/12/anthropic-csharp-sdk-13-23-mcp-tool-results-can-carry-images/). If you ship a library on `client.Beta`, pin the SDK version tightly.
