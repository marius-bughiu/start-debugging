---
title: "Fix: Claude Code Aborts API Requests After 5 Minutes With Slow or Local Models (\"Request timed out\")"
description: "Claude Code kills a model request that sends no bytes for 5 minutes when ANTHROPIC_BASE_URL points at Ollama or a gateway. Set API_FORCE_IDLE_TIMEOUT=0 and raise CLAUDE_STREAM_IDLE_TIMEOUT_MS (2.1.328+). Where BUN_CONFIG_HTTP_IDLE_TIMEOUT fits in."
pubDate: 2026-12-11
template: "error-page"
tags:
  - "claude-code"
  - "llm"
  - "ai-agents"
  - "ollama"
  - "local-models"
  - "timeouts"
---

**Short answer:** when `ANTHROPIC_BASE_URL` points at anything other than the direct Anthropic API (Ollama, LM Studio, vLLM, LiteLLM, a corporate gateway), Claude Code runs a **5-minute body idle timeout**: if no bytes arrive for 5 minutes, it aborts the request and retries it. A local model that spends more than 5 minutes processing a large prompt before it sends its first token trips that timer every time. The fix is two environment variables: `API_FORCE_IDLE_TIMEOUT=0` turns the body idle timeout off, and `CLAUDE_STREAM_IDLE_TIMEOUT_MS=1800000` raises the stream watchdogs to their 30-minute maximum. The second variable only lengthens the 5-minute limit on gateways and custom base URLs from Claude Code v2.1.328 on, so upgrade first. `BUN_CONFIG_HTTP_IDLE_TIMEOUT`, the variable most forum threads suggest, is a setting of the Bun runtime, not of Claude Code. It is not the documented fix. This post was checked against the Claude Code docs and the v2.1.341 binary, the current npm release on 2026-12-11.

## What the error looks like

The setup is usually some variant of this:

```bash
# Claude Code 2.1.317 to 2.1.341, Ollama with its Anthropic-compatible endpoint
export ANTHROPIC_BASE_URL=http://localhost:11434
export ANTHROPIC_AUTH_TOKEN=ollama
claude --model gemma4:31b
```

Small prompts work. Then the session grows, or you open a large repository, and every turn ends like this in the terminal:

```text
Request timed out. · Retrying
Request timed out. · Retrying
Request timed out. · Retrying
```

With `claude --debug`, the log shows the same thing with a counter:

```text
[WARN] Slow first byte: no stream chunk 30.0s after request sent (attempt 1)
[ERROR] API error (attempt 1/11): undefined Request timed out.
```

The model server log is the giveaway. Ollama reports each attempt as a request that lasted exactly five minutes:

```text
[GIN] ... | 500 |          5m0s |       127.0.0.1 | POST     "/v1/messages?beta=true"
```

That `500` is not Ollama failing. It is Ollama logging a request whose client hung up mid-flight. The `5m0s` duration on every line is the clue: something on the Claude Code side has a 300-second fuse. These exact lines come from [anthropics/claude-code#107232](https://github.com/anthropics/claude-code/issues/107232), where a `gemma4:31b` run on a 134k-token prompt hit the wall on every attempt.

## Why Claude Code gives up at exactly 5 minutes

Claude Code does not have one timeout. It has four timers, and they cover different parts of the request. The [network configuration docs](https://code.claude.com/docs/en/network-config) list them:

| Timer | What it watches | Default for a custom `ANTHROPIC_BASE_URL` |
|---|---|---|
| Body idle timeout | No bytes arrive, including the wait for response headers | 5 minutes (on by default for every provider except the direct Anthropic API, Claude Platform on AWS, and Bedrock with the byte watchdog) |
| Event-level watchdog | No stream events | 300 seconds (all providers) |
| Byte-level watchdog | No bytes on the stream | 300 seconds (180 seconds on the direct Anthropic API) |
| First-byte deadline | No first byte after the request is sent | Falls back to the byte-level watchdog's timeout |

On top of those sits `API_TIMEOUT_MS`, which limits how long each attempt waits for **response headers**. Its default is 600000 (10 minutes), so it is not the thing that fires at 5 minutes.

So with a local model, three separate 5-minute timers are counting while the model processes the prompt. The docs put it bluntly: by default, the request ends after 5 to 6 minutes, when the body idle timeout fires.

Why does a local model go silent for that long? Prompt processing ("prefill") happens before the first output token, and an Anthropic-compatible server cannot stream anything useful until it has a token. Claude Code sends a big request: the system prompt, every tool definition, `CLAUDE.md`, and the whole conversation so far. On a consumer GPU, or on CPU with a 30B-class model, prefilling 100k+ tokens can easily take longer than 5 minutes. The hosted Anthropic API prefills the same request in seconds, which is why these defaults never bother anyone on first-party endpoints.

Then the retry logic makes it worse. `CLAUDE_CODE_MAX_RETRIES` defaults to 10, so you get 11 attempts (the `attempt 1/11` in the log). Each attempt sends the full prompt again, and the local server starts prefilling from scratch, so a turn can burn close to an hour of GPU time and still fail.

## The fix: turn off the body idle timer, then raise the watchdogs

### Step 1: upgrade to Claude Code 2.1.328 or later

```bash
# Claude Code 2.1.341 is current on 2026-12-11
claude update
claude --version
```

Before 2.1.328, raising `CLAUDE_STREAM_IDLE_TIMEOUT_MS` did not lengthen the 5-minute limit on gateways, custom base URLs and cloud providers. That is why the reporter of #107232 set `CLAUDE_STREAM_IDLE_TIMEOUT_MS`, `API_TIMEOUT_MS` and `CLAUDE_BYTE_STREAM_IDLE_TIMEOUT_MS` all to 1800000, confirmed the variables reached the process, and still timed out at 5 minutes on 2.1.317 and 2.1.318. A maintainer closed the issue as fixed in 2.1.328, and the network-config page now says that setting more than 5 minutes "also lengthens the body idle timeout, up to 30 minutes, on v2.1.328 or later". On an older build, none of the steps below will be enough.

### Step 2: set the timer variables in `settings.json`

Put them in the `env` block of `~/.claude/settings.json` (or the project's `.claude/settings.json` if only one repo talks to the local model). That way they apply in the terminal, the IDE extensions and headless `claude -p` runs, not just in the shell where you exported them.

```json
{
  "env": {
    "ANTHROPIC_BASE_URL": "http://localhost:11434",
    "ANTHROPIC_AUTH_TOKEN": "ollama",
    "API_FORCE_IDLE_TIMEOUT": "0",
    "CLAUDE_STREAM_IDLE_TIMEOUT_MS": "1800000",
    "API_TIMEOUT_MS": "1800000",
    "CLAUDE_CODE_MAX_RETRIES": "2"
  }
}
```

What each line does:

- **`API_FORCE_IDLE_TIMEOUT=0`** turns the 5-minute body idle timeout off. The [environment variable reference](https://code.claude.com/docs/en/env-vars) names this exact case: a slow gateway or local model that pauses longer than 5 minutes between chunks. `1` does the opposite and forces the timer on for every provider, including the direct API.
- **`CLAUDE_STREAM_IDLE_TIMEOUT_MS=1800000`** sets both stream watchdogs to 30 minutes. This matters because the docs state that the watchdogs "run independently" of `API_FORCE_IDLE_TIMEOUT` and still abort a long silent pause when it is `0`. Values below 5 minutes are raised to 5 minutes, and the byte-level watchdog is capped at 30 minutes, so 1800000 is the useful maximum.
- **`API_TIMEOUT_MS=1800000`** stretches the response-header deadline past the 10-minute default. Ollama and most proxies send headers as soon as they accept a streaming request, so this rarely fires, but a gateway that buffers until the first token will hit it at 10 minutes. `0` removes the limit on v2.1.305 and later.
- **`CLAUDE_CODE_MAX_RETRIES=2`** is optional. It limits the damage when a turn really does run past 30 minutes: three attempts instead of eleven full re-prefills.

If you only want to change the byte-level watchdog and leave the event-level one alone, `CLAUDE_BYTE_STREAM_IDLE_TIMEOUT_MS` (v2.1.210+) overrides it on its own, clamped to between 10 seconds and 30 minutes. For a local model you want both raised, so the single `CLAUDE_STREAM_IDLE_TIMEOUT_MS` is simpler.

### Step 3: confirm which timer is firing

Start a session with `claude --debug` and reproduce. The v2.1.341 binary contains distinct log strings for each timer, so the log tells you which one fired:

- `[byte-watchdog] firing: idle=...` means the byte-level watchdog. Raise `CLAUDE_STREAM_IDLE_TIMEOUT_MS` or `CLAUDE_BYTE_STREAM_IDLE_TIMEOUT_MS`.
- `stream idle: no bytes for ...` means the stream idle path. Same variables.
- `[first-byte] no response headers ...` means the request never got headers. That is `API_TIMEOUT_MS` or the first-byte deadline.
- A user-facing message that starts `No data arrived for more than` and mentions `API_FORCE_IDLE_TIMEOUT=0` means the body idle timeout. Set `API_FORCE_IDLE_TIMEOUT=0`.

If you see only the plain `Request timed out.` line and none of the entries above, apply all of Step 2 rather than guessing at a single variable.

## Where `BUN_CONFIG_HTTP_IDLE_TIMEOUT` fits in

The variable in this post's search query comes from forum threads and from #107232's opening line, which guessed the cause was "possibly related to BUN_CONFIG_HTTP_IDLE_TIMEOUT". The guess is understandable. Claude Code ships as a compiled Bun executable, and [Bun's runtime environment variables](https://bun.com/docs/runtime/env) include `BUN_CONFIG_HTTP_IDLE_TIMEOUT`. It is measured in **seconds**, defaults to `300`, applies to requests made with `fetch` (TLS handshake, headers and body all count), and `0` disables it. 300 seconds is 5 minutes, so the numbers line up.

The facts so far:

- The string `BUN_CONFIG_HTTP_IDLE_TIMEOUT` is in the v2.1.341 binary, next to the native HTTP client thread code. So the bundled runtime still reads it.
- It does not appear on Claude Code's env-vars or network-config pages. The documented controls for the 5-minute abort are `API_FORCE_IDLE_TIMEOUT` and `CLAUDE_STREAM_IDLE_TIMEOUT_MS`.
- Claude Code's own timers fire at 5 minutes whatever Bun does, so changing only the Bun variable cannot fix the problem on its own.

One documented case still points at a lower-level timer. The `API_TIMEOUT_MS` entry says that with `0`, "a non-streaming attempt still times out after 300 seconds in a local session". If your `--debug` log shows a non-streaming request still dying at 300 seconds after you have applied Step 2, adding `BUN_CONFIG_HTTP_IDLE_TIMEOUT=0` to the `env` block is a reasonable last resort. Remember that the value is in seconds, not milliseconds. This post has not verified that the variable changes Claude Code's behaviour. Treat it as an experiment, not a guaranteed fix, and remove it if it makes no difference.

```json
{
  "env": {
    "API_FORCE_IDLE_TIMEOUT": "0",
    "CLAUDE_STREAM_IDLE_TIMEOUT_MS": "1800000",
    "BUN_CONFIG_HTTP_IDLE_TIMEOUT": "0"
  }
}
```

## When 30 minutes is still not enough

The stream watchdogs cannot be turned off, only stretched to 30 minutes. If a single prefill takes longer than that, no environment variable will save the turn. Shrink the work instead:

- **Measure the prefill speed.** Ollama's server log (or `ollama run --verbose` on a test prompt) reports prompt eval tokens per second. Divide the prompt size by that rate. If 120k tokens at your measured rate comes to more than about 25 minutes, the setup cannot work with Claude Code's full context.
- **Cut the prompt.** Every MCP server adds tool definitions to every request. Disabling the ones you do not need for local work makes a big difference; see [how to reduce the number of MCP tools Claude loads](/2026/05/how-to-reduce-the-number-of-mcp-tools-claude-loads/). Run `/compact` earlier, and keep `CLAUDE.md` short.
- **Keep the model loaded.** If Ollama unloads the model between turns, each request pays the load time before prefill even starts. Set `OLLAMA_KEEP_ALIVE` to a longer duration for the session.
- **Check the context window.** If the server's context size is smaller than the prompt, you get truncation or errors rather than a timeout. The usual workaround is to raise `num_ctx`, but raising it costs memory and prefill time, as the [OpenCode with Ollama on a 12-16 GB GPU](/2026/11/how-to-run-opencode-with-ollama-on-a-12-16-gb-gpu/) guide shows.
- **Use a model that fits in GPU memory.** Agent turns have huge prompts and short outputs, so prefill speed matters more than output speed. A model that spills to CPU prefills far more slowly than a smaller quantized model that fits entirely in VRAM.

## Lookalikes that land on this page

- **A long MCP tool call, not the model, stalls at 5 minutes.** `CLAUDE_CODE_MCP_TOOL_IDLE_TIMEOUT` defaults to 300000 ms for network MCP servers and 1800000 ms for stdio servers. It controls tool calls, not the model stream. The related "moved to the background" behaviour is covered in [the fix for long MCP tool calls auto-backgrounded after two minutes](/2026/07/fix-long-mcp-tool-call-auto-backgrounded-after-two-minutes/).
- **`529 overloaded_error`, not a timeout.** That is the hosted API shedding load, and it has its own retry settings. See [repeated 529 overloaded errors in a headless run](/2026/10/fix-claude-code-repeated-529-overloaded-errors-in-a-headless-run/).
- **Headless `claude -p` behind a gateway exits 1 before any timeout.** That is the auto mode classifier failing to reach its server, covered in [the `claude -p` auto mode gateway fix](/2026/12/fix-claude-p-exits-1-auto-mode-could-not-check-actions-behind-a-gateway/).
- **The same 5-minute wall in a different client.** GitHub Copilot's bring-your-own-model path has its own limits; the trade-offs are compared in [local Ollama models vs cloud models in GitHub Copilot](/2026/09/local-ollama-models-vs-cloud-models-in-github-copilot/).

## Why the defaults are this way

The watchdogs exist because a stalled TCP connection to a hosted API is far more common than a model that legitimately thinks for 5 minutes before saying anything. On the direct Anthropic API, a stream with no bytes for 3 minutes is almost always a dead connection, and aborting it to retry on a fresh one is the right call. A custom base URL gets longer defaults (300 seconds) and the extra body idle timer because Claude Code cannot tell whether a quiet gateway is slow or broken. Local models break that assumption, which is why `API_FORCE_IDLE_TIMEOUT=0` exists. Set it, raise the watchdogs, run 2.1.328 or later, and the 5-minute wall becomes a 30-minute one. That is enough for any local setup that is fast enough to be usable as a coding agent.

## Sources

- [Claude Code environment variables](https://code.claude.com/docs/en/env-vars): `API_FORCE_IDLE_TIMEOUT`, `API_TIMEOUT_MS`, `CLAUDE_BYTE_STREAM_IDLE_TIMEOUT_MS`, `CLAUDE_CODE_MAX_RETRIES`, `CLAUDE_CODE_MCP_TOOL_IDLE_TIMEOUT`.
- [Claude Code network configuration](https://code.claude.com/docs/en/network-config): the timer table and the v2.1.328 note on `CLAUDE_STREAM_IDLE_TIMEOUT_MS`.
- [anthropics/claude-code#107232](https://github.com/anthropics/claude-code/issues/107232): "Claude Code Cannot Handle API Requests >5 Minutes Long", closed as fixed in 2.1.328.
- [Bun runtime environment variables](https://bun.com/docs/runtime/env): `BUN_CONFIG_HTTP_IDLE_TIMEOUT` units, default and `0` behaviour.
- [Claude Code changelog](https://code.claude.com/docs/en/changelog).
