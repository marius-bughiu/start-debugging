---
title: "Microsoft.Extensions.AI 11.1 Adds IDecisionClient: Classification That Returns Probabilities, Not Text"
description: "Microsoft.Extensions.AI 11.1.0 ships an experimental Decisions API: IDecisionClient, typed DecisionDefinition<TResult> binding, DI and logging middleware, and an OpenAI adapter. Closed-form questions come back as probability distributions instead of parsed chat output."
pubDate: 2026-12-12
tags:
  - "dotnet"
  - "microsoft-extensions-ai"
  - "ai"
  - "csharp"
---

[Microsoft.Extensions.AI 11.1.0](https://github.com/dotnet/extensions/releases/tag/v11.1.0) shipped on December 9, 2026, and its headline is a new client type next to `IChatClient`: `IDecisionClient`. Everything in it is experimental under diagnostic `MEAI001`, so you need `#pragma warning disable MEAI001` (or a `NoWarn`) to use it.

## Why a separate client for classification

Most .NET code that asks a model "is this a refund request?" or "which category is this ticket?" does it through chat: write a prompt, request structured output, parse a string or an enum, hope the model did not invent a fourth category. You get one answer and no idea how sure the model was.

`IDecisionClient` is for models that answer a batch of closed-form questions about one input and return a probability for every allowed outcome. There are three question kinds:

- `BinaryDecisionQuestion`: yes or no, answered with `TrueProbability`.
- `ChoiceDecisionQuestion`: one of a fixed set of `DecisionCandidate`s, answered with `SelectedCandidateId` and a distribution.
- `ScoreDecisionQuestion`: ordered `DecisionScoreLevel`s, answered with a distribution and `GetExpectedScore(question)`.

The [abstractions PR #7795](https://github.com/dotnet/extensions/pull/7795) is explicit that the contract does not threshold, calibrate, or renormalize. Probabilities arrive as the provider reported them, and deciding what 0.62 means for your business stays in your code.

## Typed definitions bind answers to a record

The typed layer in `Microsoft.Extensions.AI` ([PR #7796](https://github.com/dotnet/extensions/pull/7796)) declares one question per property of a result type and binds the answers back:

```csharp
#pragma warning disable MEAI001
using System.ComponentModel;
using Microsoft.Extensions.AI;

DecisionDefinition<TicketDecision> definition = DecisionDefinition<TicketDecision>.Create(b =>
{
    b.Choice(r => r.Category);
    b.BinaryProbability(r => r.RefundProbability, "Is the customer asking for a refund?");
    b.ExpectedScore(r => r.Urgency,
    [
        new("low", "Can wait."),
        new("medium", "Handle today."),
        new("high", "Needs immediate attention."),
    ]);
}, TicketJsonContext.Default.Options);

DecisionResponse<TicketDecision> response = await client.GetDecisionAsync(
    new SupportTicket("T-1001", "I was charged twice this month."),
    definition,
    contents: [new DataContent(screenshotBytes, "image/png")]);

TicketDecision decision = response.Result;
IReadOnlyDictionary<TicketCategory, double> categories =
    response.GetChoiceDistribution(r => r.Category);

public sealed record TicketDecision(TicketCategory Category, double RefundProbability, double Urgency);

public enum TicketCategory
{
    [Description("Payment, invoice, or charge concerns.")] Billing,
    [Description("Product defects, errors, or outages.")] Technical,
}
```

`Choice` turns enum members into candidates, using serialized names as IDs and `[Description]` as the text the model sees. The definition takes `JsonSerializerOptions`, so a source-generated context keeps it Native AOT friendly, as long as the state type lives in the same context.

Binding is all-or-nothing. If the provider refuses a question that `TResult` binds, the call throws `DecisionUnansweredException` with `QuestionIds` and the raw `Response`. When partial answers are useful, call the untyped `GetDecisionAsync` with a list of questions and pattern match on each `DecisionAnswer`; a refusal shows up as `UnansweredDecisionAnswer` instead of a fake `false`.

`definition.AsAIFunction<TState>()` also exposes the same definition as a tool named `EvaluateDecision`, so a chat agent can call a decision model through function calling.

## Pipeline, DI, and the OpenAI adapter

[PR #7999](https://github.com/dotnet/extensions/pull/7999) gives decisions the usual M.E.AI plumbing: `DelegatingDecisionClient`, `DecisionClientBuilder` with `UseLogging()` and `ConfigureOptions()`, and `AddDecisionClient` / `AddKeyedDecisionClient` for DI. `LoggingDecisionClient` logs request and response JSON only at `Trace`, since that payload contains whatever you sent the model. OpenTelemetry and caching middleware are deferred to later PRs.

The first real provider is `Microsoft.Extensions.AI.OpenAI` 11.1.0 ([PR #7957](https://github.com/dotnet/extensions/pull/7957)), which wraps the experimental `OpenAI.Decisions.DecisionsClient` from the OpenAI .NET SDK 2.15.0:

```csharp
using IDecisionClient client = new DecisionsClient(apiKey).AsIDecisionClient("gpt-6-luna");
```

The adapter maps binary questions to OpenAI `predicate`, choices to `choice`, scores to `score`, and per-answer `confidence` into `AdditionalProperties["confidence"]`. Unsupported content throws `NotSupportedException` rather than being silently dropped, which is stricter than the chat adapters, on purpose: a dropped image changes the decision.

## Should you adopt it now

Two experimental layers are stacked here: `MEAI001` on the abstraction and the OpenAI SDK's own Decisions surface. Expect renames before this goes stable. The release notes for 11.1.0 also add experimental Bottom-K log sampling in `Microsoft.Extensions.Telemetry` and move Polly to 8.7.0. If you are still on the 10.x line, see the earlier [10.10.1 TypeLoadException fix for OpenAI 2.14](/2026/09/microsoft-extensions-ai-10-10-1-fixes-openai-2-14-typeloadexception/).
