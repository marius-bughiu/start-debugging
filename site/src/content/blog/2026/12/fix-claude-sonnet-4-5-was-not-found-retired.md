---
title: "Fix: model: claude-sonnet-4-5 was not found. It was retired on 2026-11-30"
description: "Anthropic retired claude-sonnet-4-5 on November 30, 2026, so requests return 404. Switch to claude-sonnet-5-6 and remove the parameters it rejects with a 400."
pubDate: 2026-12-27
template: "error-page"
tags:
  - "llm"
  - "ai-agents"
  - "errors"
  - "anthropic-sdk"
  - "claude-code"
  - "migration"
---

**Short answer:** Anthropic retired Claude Sonnet 4.5 on November 30, 2026. Both `claude-sonnet-4-5` and `claude-sonnet-4-5-20250929` now return a 404 `not_found_error`, and retrying won't help. Change the model to `claude-sonnet-5-6`, then remove `temperature`, `top_p`, `top_k`, `budget_tokens`, forced `tool_choice` and assistant prefill, because the new model answers each of those with a 400. If you need production back before you can do that work, `claude-sonnet-4-6` accepts more of your old request, with two exceptions covered below.

How this was checked: the retirement facts and request rules come from Anthropic's documentation, and the error text comes from public bug reports. The TypeScript for the new model was type-checked against `@anthropic-ai/sdk` 1.25.0. The SDK and Claude Code 2.1.337 behaviour was observed against a local mock server that returns the same 404. No request was sent to the live Claude API.

## The error in context

The body looks like this, as [reported on December 3 in the DICOMassist repository](https://github.com/erketellal/DICOMassist/issues/2):

```json
{
  "type": "error",
  "error": {
    "type": "not_found_error",
    "message": "model: claude-sonnet-4-5-20250929 was not found. It was retired on 2026-11-30. See https://platform.claude.com/docs/en/about-claude/model-deprecations"
  },
  "request_id": "req_..."
}
```

Some tools shorten it. [One report](https://github.com/can1357/oh-my-pi/issues/22981) shows only `"message": "model: claude-sonnet-4-5"`, which reads more like a typo than a retirement. Claude Code replaces the message with its own:

```text
There's an issue with the selected model (claude-sonnet-4-5). It may not exist or you may not have access to it. Run --model to pick a different model.
```

In `claude -p`, the useful line goes to stderr, so a CI job that keeps only stdout never shows it:

```text
⚠ Claude Sonnet 4.5 was retired on November 30, 2026. Consider switching to a newer model.
```

## Why a working integration started returning 404

Anthropic announced the deprecation on September 30 and removed the model 61 days later. The [deprecations page](https://platform.claude.com/docs/en/about-claude/model-deprecations) says requests to a retired model fail, and that the undated `claude-sonnet-4-5` is part of the same retirement. The undated ID was only ever a pointer to the `20250929` snapshot. It never moved forward to a newer Sonnet.

Your API key, endpoint path and SDK version are not the cause. What does vary is the platform:

| Platform | Sonnet 4.5 today |
| --- | --- |
| Claude API | Retired |
| Claude Platform on AWS | Retired |
| Google Cloud | Retired |
| Microsoft Foundry | Retired |
| Amazon Bedrock (`bedrock-runtime`) | Deprecated, still available |

This is why the same prompt can fail in one environment and work in another. If you're on Bedrock, treat that as extra time and not as an exemption: AWS sets its own date.

## Minimal repro

```ts
// @anthropic-ai/sdk 1.25.0, Node 26
import Anthropic, { NotFoundError } from "@anthropic-ai/sdk";

const client = new Anthropic();

try {
  await client.messages.create({
    model: "claude-sonnet-4-5",
    max_tokens: 1024,
    messages: [{ role: "user", content: "Summarize this ticket." }],
  });
} catch (e) {
  if (e instanceof NotFoundError) {
    console.error(e.status, e.type, e.message); // 404 not_found_error ...
  }
}
```

Two details make this easy to miss before it reaches production:

- **The compiler doesn't object.** SDK 1.25.0 has dropped `claude-sonnet-4-5` from its `Model` type, but the type also accepts any string, so the code still builds under `strict`.
- **The SDK doesn't warn.** It prints a console warning for models in its deprecation table. In 1.25.0 that table lists only Opus 4.5, so a retired Sonnet 4.5 call gives you the 404 and nothing else.

Against the mock, the client threw `NotFoundError` after a single request, even with `maxRetries: 2`. If your logs show repeated attempts, they come from your own retry loop. Exclude 404 from it.

## Fix 1: move to claude-sonnet-5-6

This is Anthropic's recommended replacement. The November 30 release note names Sonnet 5.5, because Sonnet 5.6 came out later. The deprecations page now lists `claude-sonnet-5-6`.

First find every place the old ID lives. It's rarely only in source code:

```bash
# Searches tracked files, including config and CI
git grep -nE 'claude-sonnet-4-5|sonnet-4-5@20250929'
```

Then check environment variables, secrets stores, database rows holding per-tenant model settings, and gateway routing tables. To see which API key is still sending it, open Usage in the Claude Console, click **Export**, and look at the per-key, per-model breakdown.

Next, fix the request. Sonnet 5.6 rejects several things Sonnet 4.5 accepted:

| Your Sonnet 4.5 request | On Sonnet 5.6 | Replace with |
| --- | --- | --- |
| `temperature`, `top_p`, `top_k` | 400 | Remove, steer in the prompt |
| `thinking: {type: "enabled", budget_tokens}` | 400 | `output_config.effort` |
| `thinking: {type: "disabled"}` | 400 | Omit it, use `low` effort |
| No `thinking` field | Runs **with** thinking | `low` effort, higher `max_tokens` |
| `tool_choice` of `any` or `tool` | 400 | `auto` plus a strict tool |
| Final `assistant` message (prefill) | 400 | Structured outputs or instructions |

A typical extraction call, before and after:

```ts
// Before: Sonnet 4.5 on an older SDK, now a 404
await client.messages.create({
  model: "claude-sonnet-4-5",
  max_tokens: 1024,
  temperature: 0,
  tools: [ticketTool],
  tool_choice: { type: "tool", name: "save_ticket" },
  messages,
});
```

```ts
// After: claude-sonnet-5-6, @anthropic-ai/sdk 1.25.0
const response = await client.messages.create({
  model: "claude-sonnet-5-6",
  max_tokens: 4096,
  output_config: { effort: "low" },
  // strict needs additionalProperties: false on every object in the schema
  tools: [{ ...ticketTool, strict: true }],
  tool_choice: { type: "auto" },
  system: "Always record the ticket by calling save_ticket.",
  messages,
});

const call = response.content.find((b) => b.type === "tool_use");
if (response.stop_reason !== "tool_use" || !call) {
  throw new Error(`No tool call, stop_reason=${response.stop_reason}`);
}
```

Upgrading the SDK helps you find some of this work. In 1.25.0, `temperature` is gone from the request type, so the "before" version fails to compile with `TS2769`. The retired model ID and the forced `tool_choice` still compile.

The check at the end matters. With `auto`, the model can answer in text and skip the tool, which forced tool use never allowed.

## Fix 2: use claude-sonnet-4-6 as a stopgap

If you need an answer in minutes, `claude-sonnet-4-6` is closer to what you had. It's active, with retirement not sooner than February 17, 2027. It runs without thinking by default, still accepts `budget_tokens` (deprecated), and accepts forced tool use when manual extended thinking is off. The price is the same as Sonnet 4.5, at $3 per million input tokens and $15 per million output tokens.

Two things can still turn your 404 into a 400:

- **Prefill.** Every model from the 4.6 generation onwards rejects a final assistant message.
- **Sampling parameters on a new SDK.** API version `2026-10-21` removed `temperature`, `top_p` and `top_k` for all models, including Sonnet 4.6. TypeScript SDK 1.25.0 sends that version by default. Version `2023-06-01` still accepts `temperature` on Sonnet 4.6, so don't upgrade the SDK in the same emergency deploy if you depend on it.

Treat this as a bridge. It could be up for retirement within months, and you'd repeat the exercise.

## Fix 3: clear the old ID out of Claude Code

If the error comes from Claude Code, an old ID is pinned somewhere. Check these in turn:

- The `--model` flag in scripts and CI jobs
- `ANTHROPIC_MODEL` and `ANTHROPIC_DEFAULT_SONNET_MODEL`
- `model`, `fallbackModel` and `availableModels` in any `settings.json`

On the Anthropic API, prefer the alias:

```bash
# Claude Code 2.1.354 or later resolves this to Sonnet 5.6
claude -p --model sonnet "Summarize the failing tests"
```

On other platforms the alias can be the problem. Before 2.1.332, `sonnet` resolved to Sonnet 4.5 on Google Cloud's Agent Platform and Microsoft Foundry. Update Claude Code, or set `ANTHROPIC_DEFAULT_SONNET_MODEL` to a current ID or your Foundry deployment name.

## Failures that arrive after the 404 is gone

A 200 response doesn't mean the migration is finished. These problems return no error:

- **`content[0].text` is undefined.** Sonnet 5.6 responses can start with a `thinking` block. Select blocks by `type`.
- **Truncated replies.** Thinking counts toward `max_tokens`. For code that ran without thinking, Anthropic suggests adding about 1,024 tokens for classifiers and chat, and about 16,000 for coding, agents and documents, at `low` effort.
- **Different token counts.** The same text produces about 30 percent more tokens. At $2 and $10 per million, against $3 and $15, identical text still costs roughly 13 percent less (1.3 x 2/3), before you add any thinking tokens.
- **Edited history.** If you send thinking blocks back and change an earlier message, the system prompt or the tools, the next request returns a 400. Keep conversations append-only.

```ts
// @anthropic-ai/sdk 1.25.0: safe with or without thinking blocks
const text = response.content
  .filter((b) => b.type === "text")
  .map((b) => b.text)
  .join("");
```

## Catch the next retirement in CI

The Models API now reports a `lifecycle` of `active`, `deprecated` or `retired`, plus a `retires_at` date. That's enough for a scheduled check:

```ts
// check-models.ts, @anthropic-ai/sdk 1.25.0
import Anthropic, { NotFoundError } from "@anthropic-ai/sdk";

const client = new Anthropic();

for (const id of process.argv.slice(2)) {
  try {
    const m = await client.models.retrieve(id);
    if (m.lifecycle !== "active") {
      console.error(`${id}: ${m.lifecycle}, retires_at=${m.retires_at}`);
      process.exitCode = 1;
    }
  } catch (e) {
    if (!(e instanceof NotFoundError)) throw e;
    console.error(`${id}: not found`);
    process.exitCode = 1;
  }
}
```

Run it daily with the IDs you deploy. Use `lifecycle` as the signal and not the date: the docs say a past `retires_at` on a `deprecated` model means retirement is overdue, not that it has happened. The next one is close: `claude-opus-4-5` retires on January 22, 2027.

## Lookalikes with a different cause

- **404 for a current model ID.** Compare the ID character by character. `claude-4.5-sonnet` and `claude-sonnet-4.5` aren't Claude API IDs. A 404 can also mean your organization has no access to that model.
- **400 when creating a Claude Managed Agents session.** An agent version pinned to a retired model fails with a 400, not a 404. Update the agent, then move any pinned versions and scheduled deployments to the new version.
- **429 or 529.** Those are temporary, and backoff is the right response. See [retry and backoff for long agent loops](/2026/11/retry-and-backoff-for-long-agent-loops-under-overloaded-and-rate-limit-errors/).
- **The model vanished from Copilot.** GitHub retires models on its own schedule, as in the [December 2026 Copilot deprecations](/2026/11/github-december-2026-copilot-model-deprecations-and-arm32-actions-retirement/).

## Related

- [Migrate a coding agent from Sonnet 4.6 and Opus 4.7 to the 5.5 family](/2026/10/migrate-a-coding-agent-from-claude-sonnet-4-6-and-opus-4-7-to-the-5-5-model-family/), for the thinking and effort changes in depth
- [Haiku 5.5 vs Sonnet 5.5 vs Opus 5.5 for coding agent subagents](/2026/10/claude-haiku-5-5-vs-sonnet-5-5-vs-opus-5-5-for-coding-agent-subagents/)
- [Restrict which models Claude Code can use](/2026/06/claude-code-enforce-available-models-allowlist/)
- [Find out why a Claude prompt cache missed](/2026/11/how-to-find-out-why-a-claude-prompt-cache-missed-with-diagnostics/)

## Sources

- [Model deprecations](https://platform.claude.com/docs/en/about-claude/model-deprecations) and [the retirement notice](https://claude.com/changelog/claude-sonnet-4-5-retired), Anthropic
- [Claude Sonnet 5.6 migration guide](https://platform.claude.com/docs/en/models/sonnet-5-6/migration-guide)
- [Thinking configuration reference](https://platform.claude.com/docs/en/build-with-claude/thinking/reference/configuration), including sampling parameters by API version
- [Models API: get a model](https://platform.claude.com/docs/en/api/models/retrieve) and [pricing](https://platform.claude.com/docs/en/about-claude/pricing)
- [Claude Code model configuration](https://code.claude.com/docs/en/model-config) and [error reference](https://code.claude.com/docs/en/errors)
- Bug reports: [DICOMassist issue 2](https://github.com/erketellal/DICOMassist/issues/2), [oh-my-pi issue 22981](https://github.com/can1357/oh-my-pi/issues/22981)
