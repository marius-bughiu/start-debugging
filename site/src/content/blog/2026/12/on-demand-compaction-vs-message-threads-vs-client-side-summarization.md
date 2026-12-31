---
title: "On-Demand Compaction vs Message Threads vs Client-Side Summarization for Long Claude Conversations"
description: "Use on-demand compaction to shrink a long Claude conversation. Message threads only shrink the upload, not the context, and the two cannot be combined. Write your own summary when you need threads and a smaller context at once."
pubDate: 2026-12-30
template: vs
tags:
  - "comparison"
  - "llm"
  - "ai-agents"
  - "anthropic-sdk"
  - "compaction"
  - "message-threads"
---

**Pick on-demand compaction** (beta `compact-2026-09-04`) if your Claude agent is running out of context. Message threads (beta `message-threads-2026-08-12`) do not solve that problem: they stop you from uploading the history again, but the model still reads all of it and you still pay for all of it. The two betas also cannot be used on the same request. Write your own summary when you want the low latency of a thread *and* a smaller context, or when you need a prompt and a format that you fully own. Everything here was checked against the docs on 2026-12-30, `claude-opus-5-6` and the Python `anthropic` 2.25.0 SDK.

## Three features, two different problems

A long agent conversation gets expensive in two separate ways, and most confusion about these features comes from mixing them up.

The first is **transport**. The Messages API is stateless, so turn 40 uploads turns 1 to 39 again, and the API validates and tokenizes them again. That costs bandwidth and time to first token.

The second is **context**. Turn 40 puts turns 1 to 39 in front of the model again. That costs input tokens, eats the [context window](/2026/10/what-is-a-context-window-and-how-do-agents-stretch-it-in-2026/), and degrades answers as the window fills.

Threads fix the first. Compaction and summaries fix the second, and shrink the upload as a side effect.

| | On-demand compaction | Message threads | Your own summary |
| --- | --- | --- | --- |
| Shrinks what the model reads | Yes | **No** | Yes |
| Shrinks what you upload | Yes, after each swap | Yes, on every turn | Yes, after each swap |
| Beta header | `compact-2026-09-04` | `message-threads-2026-08-12` | None |
| Who writes the summary | Claude, on the server | Nobody | Any model, your prompt |
| Recent turns kept word for word | Yes | Everything is kept | Yes |
| Thinking in kept turns stays valid (models with preserved thinking) | Yes, under conditions | Yes, nothing is rewritten | No, remove it |
| Works on a message thread | **No, 400 error** | n/a | Yes |
| State held by the API | None, you resend the block | In memory, plan for 5 minutes | None |
| Amazon Bedrock, Google-managed Google Cloud | Yes | No | Yes |
| Price change | One extra request per compaction | None | One extra request per summary |

*Sources: the [compaction overview](https://platform.claude.com/docs/en/build-with-claude/compaction), [compaction on demand](https://platform.claude.com/docs/en/build-with-claude/compaction-on-demand) and [message threads](https://platform.claude.com/docs/en/build-with-claude/message-threads) docs, read on 2026-12-30.*

## When to pick on-demand compaction

- **The conversation will outgrow the window, or already gets worse as it grows.** This is the default case for coding agents, and Anthropic's own guidance is to use on-demand compaction wherever it is available.
- **You want recent turns to survive exactly.** You choose the cut, summarize the older part, and keep the tail. On models with preserved thinking, such as `claude-opus-5-6` and `claude-sonnet-5-6`, the thinking blocks in that tail stay valid because the API wrote and signed the summary.
- **The agent cannot pause.** The compaction request is separate from your turns, so it can [run in the background](https://platform.claude.com/docs/en/build-with-claude/compaction-background) while work continues.
- **You run on Amazon Bedrock or on Google Cloud's own Claude offering.** Threads are not available there. Check the model list per platform first: it is not the same everywhere.

The request is an ordinary call with one more field:

```python
# Python 3.14, anthropic 2.25.0, beta compact-2026-09-04
def compact(client, history, last_sent, system, tools):
    """Summarize the messages of the last request; keep everything since."""
    summary = client.beta.messages.create(
        model="claude-opus-5-6",
        max_tokens=16_000,  # the docs' minimum for Opus 5.6 summaries
        system=system,      # same system and tools as the conversation
        tools=tools,
        cache_control={"type": "ephemeral"},
        betas=["compact-2026-09-04"],
        messages=history[:last_sent],
        compaction={"type": "summarize"},
    )
    if summary.stop_reason != "compaction":
        return history  # no summary came back: keep going, try again later
    return [summary.to_param(), *history[last_sent:]]
```

Where to cut, what to put in `instructions`, and the errors to expect have their own post: [keeping a long Claude agent loop under the context limit with on-demand compaction](/2026/11/how-to-keep-a-long-claude-agent-loop-under-the-context-limit-with-on-demand-compaction/).

## When to pick message threads

- **The loop has many quick turns and time to first token matters.** The API skips most of the validation and tokenization of old turns, so the wait stays steadier as the conversation grows.
- **The upload itself hurts**: a slow uplink, a gateway with a body size limit, or an agent that sends megabytes per step.
- **The whole task fits in the window.** If it never needs a summary, a thread is close to free to adopt.

With the SDK helper, the change is small:

```python
# Python 3.14, anthropic 2.25.0; the helper adds the message-threads-2026-08-12 header
thread = client.beta.messages.thread(
    model="claude-opus-5-6",
    max_tokens=16_000,
    system=SYSTEM,
    tools=TOOLS,
    cache_control={"type": "ephemeral"},  # a thread does not cache for you
)
reply = thread.send({"role": "user", "content": "Refactor the cart module."})
```

Do not treat the thread as storage. The docs say to plan for expiry 5 minutes after the last stored response, and a thread can end sooner. After that, a continue request returns a 404 with the code `thread_not_found`, and somebody has to send the full conversation again. The helper does that replay once for you, from a copy it keeps in memory. If your process can die, you still need [your own copy of the chat history](/2026/09/where-to-store-agent-chat-history-cost-privacy-portability/).

Threads are also not eligible for zero data retention, and organizations with HIPAA readiness enabled cannot use them.

## When to write the summary yourself

- **You want a thread and a smaller context.** A thread is append-only, so the way to shrink it is to start a new one from a summary. The docs name your own summary as the approach that needs no extra beta and works on every model and platform that supports threads.
- **You need a portable result.** A `compaction` block is only useful to the Claude API. Plain text can go to another provider, a database, or a human.
- **You need structure.** A summary with fixed fields (goal, files touched, open errors, next step) can be validated before you trust it.

The price is that you own the prompt, the failure handling and the history rewrite. You also lose something you cannot rebuild: if you keep recent turns after your own summary on a model with preserved thinking, their `thinking` blocks fail the prefix check, because the messages they followed are gone. Remove those blocks, or replace the whole history as this example does:

```python
# Python 3.14, anthropic 2.25.0, beta message-threads-2026-08-12 (added by the helper)
import anthropic
from anthropic.types.beta import BetaMessageParam

MODEL = "claude-opus-5-6"
SUMMARY_MODEL = "claude-haiku-5-5"
COMPACT_AT_TOKENS = 150_000
SUMMARY_PROMPT = (
    "Summarize this coding-agent session so another agent can continue it. "
    "Keep the goal, file paths touched, decisions and reasons, exact open "
    "error messages, and the next step. Output the summary text only."
)


def new_thread(client: anthropic.Anthropic, system: str, tools: list, messages: list):
    return client.beta.messages.thread(
        model=MODEL,
        max_tokens=16_000,
        system=system,
        tools=tools,
        cache_control={"type": "ephemeral"},
        messages=messages,
    )


def summarize(client: anthropic.Anthropic, history: list[BetaMessageParam]) -> str:
    # The history is data here, not a conversation to continue, so send it as text.
    transcript = "\n\n".join(f"{m['role']}: {m['content']}" for m in history)
    reply = client.beta.messages.create(
        model=SUMMARY_MODEL,
        max_tokens=16_000,
        system=SUMMARY_PROMPT,
        messages=[{"role": "user", "content": transcript}],
    )
    text = "".join(b.text for b in reply.content if b.type == "text")
    if reply.stop_reason != "end_turn" or not text:
        raise RuntimeError(f"no usable summary: {reply.stop_reason}")
    return text


def run(client, system, tools, task, run_tools, max_steps=200):
    thread = new_thread(client, system, tools, [])
    message: BetaMessageParam = {"role": "user", "content": task}
    for _ in range(max_steps):
        reply = thread.send(message)
        if reply.stop_reason != "tool_use":
            return reply
        message = {"role": "user", "content": run_tools(reply)}

        u = reply.usage
        size = (
            u.input_tokens
            + (u.cache_read_input_tokens or 0)
            + (u.cache_creation_input_tokens or 0)
            + u.output_tokens
        )
        if size > COMPACT_AT_TOKENS:
            # Include the tool results, so no tool call is left unanswered.
            summary = summarize(client, [*thread.messages, message])
            thread = new_thread(client, system, tools, [])
            message = {
                "role": "user",
                "content": f"Task: {task}\n\nProgress so far:\n{summary}\n\nContinue.",
            }
    raise RuntimeError("step budget exhausted")
```

Two details matter. The history goes to the summarizer as text in a single `user` message, so the summarizing model does not try to continue the agent's work or call its tools. And the pending tool results are included before the old thread is dropped, so nothing the agent just learned is lost. The simple `str()` conversion of content blocks is fine for text and tool calls, but filter out images and thinking blocks first if your agent produces them.

If you still use the SDK's old `compaction_control` option for this, plan to move: it is deprecated in the TypeScript and Ruby SDKs, and the Python SDK removed it in v1.0.

## What each one sends, measured

To see the difference in requests, the same 40-step loop was run through the real Python SDK with its HTTP transport replaced by a fake Messages endpoint. Each step returned one tool result of about 40 KB, and both summarizing variants used a 150,000-token limit and a 12,000-character summary.

| 40 steps, `anthropic` 2.25.0 | Requests | Total uploaded | Largest context |
| --- | --- | --- | --- |
| Resend everything | 40 | 33.6 MB | 421k tokens |
| Message thread | 40 | 1.7 MB | 421k tokens |
| On-demand compaction | 42 | 13.4 MB | 154k tokens |
| Own summary on a thread | 42 | 3.0 MB | 154k tokens |

The thread cut the upload by 95% and left the context exactly where it was. When the fake server was made to forget the thread at step 20, the helper got one 404, sent all 41 messages in a new create request, and went back to single-message requests.

**Limits of this test:** it ran on Python 3.14 on macOS with no real API calls. Bytes and request counts are what the SDK really sent. Token counts are estimated at 4 characters per token. It says nothing about latency or summary quality, and it is not a time-to-first-token measurement.

## What it costs with caching on

Threads do not change pricing, so the thread row above costs the same as the resend row. What changes the bill is [prompt caching](/2026/04/how-to-add-prompt-caching-to-an-anthropic-sdk-app-and-measure-the-hit-rate/), and a thread does not turn it on for you.

On `claude-opus-5-6`, input is $4 per million tokens, a cache hit is $0.20, and output is $20, per the [pricing page](https://platform.claude.com/docs/en/about-claude/pricing). Here is one summary of a 150k-token history that writes 3k tokens:

| Summary request | Input | Output | Total |
| --- | --- | --- | --- |
| Opus 5.6, history read from cache | $0.03 | $0.06 | $0.09 |
| Opus 5.6, nothing cached | $0.60 | $0.06 | $0.66 |
| Haiku 5.5, nothing cached | $0.075 | $0.0075 | $0.08 |

The common argument for client-side summarization is that a cheap model can do it. That holds when your cache is cold. When it is warm, a cheap model saves about a cent, because it cannot read the cache the main model built. (Haiku 5.5 charges $0.50 per million input tokens and $2.50 per million output once a prompt passes 100,000 tokens, which is why it is not cheaper still.) The compaction docs do not spell out cache behavior for the compaction request, so confirm it on your own traffic: read `cache_read_input_tokens` in the `compaction` entry of `usage.iterations`, since the top-level counts are zero for that call.

## The conflict that picks for you

You cannot start with threads and add on-demand compaction later. A request that has `thread` and either the `compaction` parameter or a signed `compaction` block returns a 400 with the code `thread_unsupported_request`.

This is easy to miss with the SDK tool runner, because **the runner uses a thread by default**. Calling `compact_before_next_turn()` in the middle of a run against the fake endpoint, which enforced that rule, gave this sequence:

1. The runner sent the full history as a new thread with `compaction` set, and got the 400.
2. It sent the full history again without `thread`, and got the summary.
3. Every later request in the run went out without a thread, with an upload that grew each turn.

The compaction worked, but the run lost its thread for good. The SDK logs this at `INFO` level only, so with default logging you see nothing. If you plan to compact on demand, create the runner with `thread=False` and skip the rejected upload.

There is one server-side option that does work on a thread: [threshold compaction](https://platform.claude.com/docs/en/build-with-claude/compaction-threshold#message-threads), meaning the `compact_20260112` edit with `pause_after_compaction` set to `true` and no `instructions`. The API writes the summary when the input reaches your trigger, and you start a new thread from the returned block. It is available on the Claude API, Claude Platform on AWS and Microsoft Foundry. Choose it over your own summary if you want a thread, do not need a custom prompt, and accept that the API decides the moment.

## The recommendation

Start from the question "does this conversation need to get smaller?"

- **Yes:** use on-demand compaction, without threads. It has the least code to get wrong, keeps recent reasoning intact, and runs on more platforms than threads do.
- **No, it just needs to be faster:** use a message thread with `cache_control`, and keep your own copy of the history.
- **Both:** use a thread, and restart it from a summary, written by you or by threshold compaction with a pause.

If you are unsure, choose compaction. A slow request is an annoyance, but a conversation that hits the context limit stops.

## Related

- [How to keep a long Claude agent loop under the context limit with on-demand compaction](/2026/11/how-to-keep-a-long-claude-agent-loop-under-the-context-limit-with-on-demand-compaction/), the full loop with stop reasons and errors.
- [What a context window is and how agents stretch it](/2026/10/what-is-a-context-window-and-how-do-agents-stretch-it-in-2026/), for tool-result clearing, deferred tools and memory files.
- [Where to store agent chat history](/2026/09/where-to-store-agent-chat-history-cost-privacy-portability/), since none of these three is a database.
- [How to find out why a Claude prompt cache missed](/2026/11/how-to-find-out-why-a-claude-prompt-cache-missed-with-diagnostics/), useful after every swap.
- [Returning a long-running tool result with async tools](/2026/12/how-to-return-a-long-running-tool-result-from-the-claude-messages-api-with-async-tools/), which has its own limits with threads and compaction.

## Sources

- [Compaction overview](https://platform.claude.com/docs/en/build-with-claude/compaction), Claude Platform Docs, including the comparison with your own summarizer.
- [Compaction on demand](https://platform.claude.com/docs/en/build-with-claude/compaction-on-demand) and [Compaction and preserved thinking](https://platform.claude.com/docs/en/build-with-claude/compaction-thinking-blocks).
- [Compaction at a token threshold](https://platform.claude.com/docs/en/build-with-claude/compaction-threshold), for the one form that threads accept.
- [Message threads](https://platform.claude.com/docs/en/build-with-claude/message-threads), for lifetime, fixed fields, errors and unsupported features.
- [Context editing](https://platform.claude.com/docs/en/build-with-claude/context-editing#client-side-compaction-sdk), for the deprecation of `compaction_control`.
- [Pricing](https://platform.claude.com/docs/en/about-claude/pricing), for Opus 5.6 and Haiku 5.5 rates.
- [`anthropic` 2.25.0 on PyPI](https://pypi.org/project/anthropic/2.25.0/), released 2026-12-22, the SDK version the examples ran on.
