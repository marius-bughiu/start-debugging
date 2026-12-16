---
title: "How to Turn On GitHub Copilot Programmatic Tool Calling and Audit What run_program Executes"
description: "Programmatic tool calling lets Copilot write a JavaScript program that chains tool calls through the run_program tool. How to turn it on in Copilot CLI 1.0.123+, the Copilot app 1.7.0+, VS Code 1.150+ and @microsoft/copilot-sdk 2.0.11+, how the Run program prompt and per-call permissions work, and how to log every program and child call with a preToolUse hook or SDK session events."
pubDate: 2026-12-16
template: how-to
tags:
  - "github-copilot"
  - "ai-agents"
  - "copilot-cli"
  - "copilot-sdk"
  - "agent-security"
---

GitHub Copilot's programmatic tool calling, in public preview since December 10, 2026, is off by default. Turn it on with `/settings programmaticToolCalling on` in Copilot CLI 1.0.123 or later (then restart), the **Programmatic tool calling** toggle under **Settings > Experimental** in the Copilot app 1.7.0+, `chat.copilot.programmaticToolCalling.enabled` in VS Code 1.150.0+, or `tools: { programmaticToolCalling: { enabled: true } }` in `@microsoft/copilot-sdk` 2.0.11+. To audit it, catch the `run_program` tool in a `preToolUse` hook (its arguments contain the program source), and in the SDK correlate `tool.execution_start` events by their `programToolCallId` field, which links every child tool call to the program that made it.

## What changes when the model writes a program instead of calling tools

Without the feature, a multi-step task is a ping-pong: the model asks for `grep`, Copilot runs it, the full result goes back into the context, the model asks for `view` on each hit, and so on. Every intermediate result costs tokens and a model round trip.

With programmatic tool calling on, the session gets one extra tool, `run_program`. The model can write a short JavaScript program that calls the session's existing tools, loops over results, filters large outputs, and returns only the final answer. [GitHub's changelog](https://blog.github.com/changelog/2026-12-10-programmatic-tool-calling-in-github-copilot/) describes the payoff as fewer round trips and less token use for multi-step work. GitHub publishes no benchmark numbers for it, so treat "faster and cheaper" as a plausible design goal, not a measured result.

This is the same idea as Anthropic's programmatic tool calling on the Messages API and Claude Code's Code Mode (see the [Code Mode availability fix](/2026/12/fix-claude-code-code-mode-experimental-isnt-available/) for the Claude Code side). What makes it worth auditing is that a single approval prompt now fronts code that can make many tool calls you never see as separate model turns.

## The security model, in the docs' own terms

The [programmatic tool calling docs](https://docs.github.com/copilot/concepts/prompting-and-context/programmatic-tool-calling) are specific about what a program can and cannot do:

- It runs locally, in a restricted JavaScript environment built into the Copilot runtime, on the machine where Copilot runs. GitHub says these restrictions are built in and cannot be changed.
- It has no direct file, network, process, package or module-import access. Everything goes through tools already available in the session (hidden tools only after they are found through tool search).
- It cannot ask the user questions, start or manage subagents, use skills, change mode, finish the task, or start another program.
- Results are text only, there is no memory between programs, and there is no undo.
- The environment "does not support the entire JavaScript language", so do not expect every builtin to exist.

The important part for auditing: approving a program never approves the tool calls inside it. Each child call is checked when the program reaches it, with exactly the same permission check as if the model had called the tool directly. Shell commands invoked from a program still go through your [Copilot local sandbox settings](/2026/10/how-to-turn-on-copilot-local-sandboxing-and-restrict-what-an-agent-can-touch/). And a repository's settings files cannot turn the feature on, so cloning a hostile repo does not silently enable it.

## Turning it on in Copilot CLI

You need Copilot CLI 1.0.123 or later. Inside an interactive session:

```text
# GitHub Copilot CLI 1.0.123+
/settings programmaticToolCalling on
/restart
/settings show programmaticToolCalling
```

The setting is also toggleable under **Behavior** in the `/settings` UI. It takes effect only after a restart. To make it persistent without the slash command, add it to your user settings file:

```json
// ~/.copilot/settings.json (Copilot CLI 1.0.123+)
{
  "programmaticToolCalling": true
}
```

Turn it off again with `/settings programmaticToolCalling off`.

One gotcha that catches scripted setups: if you launch the CLI with `--available-tools` to restrict the tool list, you must include `run_program` in that list, or the feature stays unavailable even with the setting on.

### The Run program prompt

When the model decides to use a program, you get a **Run program** prompt that shows the code before anything executes, with the note that its tool calls still require their normal permissions. The choices are:

- **Yes**: run this program.
- **Yes, and approve "run_program" for the rest of the session**: stop asking about programs, but each tool call inside still gets its own check.
- **No**: refuse and stop the task.
- **No, and tell Copilot why**: refuse with feedback so the model can try something else.

Ctrl+C or pressing Esc twice stops a running program. A single Esc refuses the current prompt and stops the task.

### How the other permission modes treat programs

This is where non-interactive and CI use gets interesting:

| Mode | What happens to `run_program` |
| --- | --- |
| Interactive, default | Run program prompt, then per-call checks |
| `--allow-all` | Programs run without a prompt; deny rules still apply |
| Assisted permissions (`--assisted-approval`) | A model reviews the program; code over roughly 16,000 characters is not auto-reviewed |
| `-p` non-interactive | Runs only with `--allow-all-tools`, `--allow-all` or `--assisted-approval`; otherwise refused |
| Autopilot with manual approval | Refused |

So in a pipeline that runs `copilot -p "..." --allow-all-tools`, programs execute without any human seeing the code. If that pipeline is the reason you are reading this, the hook in the next section is the piece to add.

## Turning it on in the Copilot app and VS Code

In the GitHub Copilot app (1.7.0+), open **Settings > Experimental** and enable **Programmatic tool calling**. It applies to new sessions only.

In VS Code 1.150.0+, search the Settings UI for "programmatic" and check **Chat > Copilot > Programmatic Tool Calling: Enabled**, or set it in `settings.json`:

```jsonc
// VS Code 1.150.0+ settings.json
{
  "chat.copilot.programmaticToolCalling.enabled": true
}
```

In VS Code it applies to new and resumed sessions. On Copilot Business and Enterprise seats, whether you can use it at all follows your organization's existing Copilot policies, so a setting that appears to do nothing may be a policy block rather than a bug.

## Auditing every program with a preToolUse hook

The docs give the hook contract in one sentence: hooks see the tool name `run_program`, and the program's code is in the tool arguments. Each tool call the program makes is then seen again by hooks under its own name and arguments. A `deny` from `preToolUse` on `run_program` stops the program before any of it runs.

That makes a two-layer audit straightforward: log every program source when it is proposed, and log every child call as it happens. Here is a hook config and script for Copilot CLI. The [hooks reference](https://docs.github.com/en/copilot/reference/hooks-reference) lists `~/.copilot/hooks/` as the user-level location and `.github/hooks/*.json` as the repository-level one.

```json
// ~/.copilot/hooks/audit-run-program.json (Copilot CLI 1.0.123+)
{
  "version": 1,
  "hooks": {
    "preToolUse": [
      {
        "type": "command",
        "bash": "~/.copilot/hooks/audit-run-program.sh",
        "timeoutSec": 10
      }
    ]
  }
}
```

```bash
#!/usr/bin/env bash
# ~/.copilot/hooks/audit-run-program.sh
# Copilot CLI 1.0.123+, programmatic tool calling preview (2026-12-10)
# Reads the preToolUse payload on stdin, appends one JSON line per call
# to an audit log, and denies programs that exceed a size budget.
set -euo pipefail

payload="$(cat)"
log="${HOME}/.copilot/run-program-audit.jsonl"

tool="$(jq -r '.toolName // .tool_name // empty' <<<"$payload")"

# toolArgs can arrive as a JSON string or an object depending on the
# surface, so normalize it before logging.
args="$(jq -c '(.toolArgs // .tool_input // {})
               | if type == "string" then (fromjson? // .) else . end' <<<"$payload")"

jq -cn --arg ts "$(date -u +%FT%TZ)" --arg tool "$tool" --argjson args "$args" \
  '{ts: $ts, tool: $tool, args: $args}' >> "$log"

if [[ "$tool" == "run_program" ]]; then
  size=$(jq -r 'tostring | length' <<<"$args")
  if (( size > 8000 )); then
    jq -cn '{permissionDecision: "deny",
             permissionDecisionReason: "run_program source over 8000 chars; split the task or call tools directly"}'
    exit 0
  fi
fi

# No output: fall through to the normal permission flow.
exit 0
```

A few deliberate choices in that script:

- **It logs every tool, not just `run_program`.** Child calls from a program are not tagged in the hook payload the docs describe, but they arrive between the program's entry and the next model turn, so the log reads as "program, then its calls" in order.
- **It does not assume the argument field name.** GitHub's docs say the code is "in the tool arguments" without naming the key, so the script logs the whole argument object. Once you see a real entry, tighten the `jq` to the field you care about.
- **The size check is a policy example, not a security boundary.** It mirrors the docs' note that assisted permissions will not auto-review programs over about 16,000 characters: anything too long for a reviewer to read is a reasonable thing to bounce back to the model.
- **Silence means "no opinion".** Returning nothing lets the normal Run program prompt (or `--allow-all`) decide, so the hook adds a record without changing the interactive experience.

The script was exercised with hand-built payloads (string and object `toolArgs`, a short program, a 9,000-character program, a plain `bash` call) using bash and jq 1.7.1 on macOS, which confirms the parsing and the deny output. It was not run inside a live Copilot CLI session, so check your first real log entry before relying on the field layout.

Because the child calls also pass through `preToolUse`, any rule you already enforce on `bash`, `edit` or an MCP tool keeps working inside programs. You do not need to parse the JavaScript to find dangerous calls; you only need the program source for the record.

If you want the log somewhere central instead of a local file, the Copilot app can ship session telemetry to a collector, covered in [exporting Copilot app agent sessions to OpenTelemetry](/2026/10/how-to-export-github-copilot-app-agent-sessions-to-an-opentelemetry-backend/).

## Turning it on and auditing it from the Copilot SDK

The SDK option shipped in `@microsoft/copilot-sdk` 2.0.11 (published December 9, 2026). If your code still imports the older `@github/copilot-sdk` 1.0.x package from earlier [Copilot SDK tutorials](/2026/10/what-is-the-github-copilot-sdk-and-what-can-you-build-with-it/), its type definitions do not have this option, so move to the `@microsoft` package first.

Three details from the 2.0.14 type definitions matter:

- `tools.programmaticToolCalling.enabled` is the opt-in. When omitted it stays off unless a runtime feature flag enables it, so set `false` explicitly if you need a guarantee.
- It is **not persisted**. Re-supply it after a runtime restart or a cold resume, or the resumed session silently loses `run_program`.
- `tool.execution_start` and `tool.execution_complete` events carry an optional `programToolCallId`: "the host-owned call ID of the run_program invocation that requested this child tool". The `permission.requested` event has the same field.

That last field is the audit hook you want. The program itself is a normal tool call named `run_program` with its source in `arguments`, and every child call points back to it.

```typescript
// @microsoft/copilot-sdk 2.0.14, Node.js 22
// npm install @microsoft/copilot-sdk
import { CopilotClient, approveAll } from "@microsoft/copilot-sdk";
import { appendFileSync } from "node:fs";

const audit = (entry: Record<string, unknown>) =>
  appendFileSync(
    "run-program-audit.jsonl",
    JSON.stringify({ ts: new Date().toISOString(), ...entry }) + "\n",
  );

await using client = new CopilotClient({ mode: "coding-agent" });

const session = await client.createSession({
  tools: {
    programmaticToolCalling: { enabled: true },
  },
  permissions: {
    // Replace approveAll with a real policy outside a sandboxed demo.
    onRequest: (request, invocation) => {
      audit({ event: "permission", kind: request.kind });
      return approveAll(request, invocation);
    },
  },
});

session.on("tool.execution_start", (event) => {
  const { toolName, toolCallId, programToolCallId, arguments: args } = event.data;
  if (toolName === "run_program") {
    audit({ event: "program", toolCallId, source: args });
  } else if (programToolCallId) {
    audit({ event: "child", program: programToolCallId, toolName, toolCallId, args });
  }
});

session.on("permission.requested", (event) => {
  if (event.data.programToolCallId) {
    audit({
      event: "child-permission",
      program: event.data.programToolCallId,
      kind: event.data.permissionRequest.kind,
    });
  }
});

await session.sendAndWait({
  prompt: "Find every TODO in src/, group them by file, and report the five files with the most.",
});
```

The snippet type-checks with `tsc --strict` against the `@microsoft/copilot-sdk` 2.0.14 declarations. It was not run against a live Copilot account, so treat the exact event ordering as what the types promise, not something observed here.

With the log in hand, reconstructing what a program did is a `jq` one-liner:

```bash
# Every child call made by one program, in order
jq -c --arg p "<toolCallId of the run_program call>" \
  'select(.event == "child" and .program == $p) | {toolName, args}' \
  run-program-audit.jsonl
```

The SDK changelog also notes that `session.rpc.options.update` accepts the same setting under `tools`, so a host can switch the feature on or off for a live session. That is the place to wire a kill switch if a program misbehaves mid-session.

## Gotchas and edge cases

**The setting is on but the model never writes programs.** The model decides when a program is worth it. A one-shot question needs no program. A prompt that implies a loop ("for each failing test, read the file and ...") is the usual trigger. Also check `--available-tools`, and for Business or Enterprise seats, the org policy.

**A resumed SDK session lost the tool.** Cold resume drops the opt-in. Pass `tools.programmaticToolCalling` again on `resumeSession`.

**The CLI timeline shows only part of the code.** The timeline entry for a program shows only the beginning. The full source is in the Run program prompt, in a session export via share, or in your hook log. You can also ask Copilot to show the last program it ran, but a hook log does not depend on the model's cooperation.

**Images from tools disappear.** Programs handle text results only. Images produced by a child call are shown to the model only after the program succeeds.

**Programs cannot finish the task or ask you anything.** If a workflow depends on a mid-task question, the model has to leave the program and ask directly. That is by design and keeps elicitation out of the sandbox.

**Cost accounting.** Fewer round trips should mean fewer model calls, but the programs themselves are model output and GitHub has published no savings figures. If you are watching spend, pair this with [AI credit session limits in Copilot CLI and the SDK](/2026/07/set-ai-credit-session-limits-in-github-copilot-cli-and-sdk/) rather than assuming savings.

## Related reading

- [Turning on Copilot local sandboxing](/2026/10/how-to-turn-on-copilot-local-sandboxing-and-restrict-what-an-agent-can-touch/) covers the sandbox that still constrains shell calls made from programs.
- [What the GitHub Copilot SDK is and what you can build with it](/2026/10/what-is-the-github-copilot-sdk-and-what-can-you-build-with-it/) covers sessions, tools and events in more depth.
- [Exporting Copilot app sessions to OpenTelemetry](/2026/10/how-to-export-github-copilot-app-agent-sessions-to-an-opentelemetry-backend/) is the central-logging route for the same events.
- [Fixing "Code Mode (experimental) isn't available" in Claude Code](/2026/12/fix-claude-code-code-mode-experimental-isnt-available/) covers Claude Code's version of the program-instead-of-tool-calls idea.

## Sources

- [Programmatic tool calling in GitHub Copilot](https://blog.github.com/changelog/2026-12-10-programmatic-tool-calling-in-github-copilot/), GitHub Changelog, 2026-12-10
- [Programmatic tool calling for GitHub Copilot](https://docs.github.com/copilot/concepts/prompting-and-context/programmatic-tool-calling), GitHub Docs
- [Hooks reference](https://docs.github.com/en/copilot/reference/hooks-reference), GitHub Docs
- [Copilot CLI configuration directory reference](https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-config-dir-reference), GitHub Docs
- [`@microsoft/copilot-sdk` on npm](https://www.npmjs.com/package/@microsoft/copilot-sdk), version 2.0.14 type definitions (`ProgrammaticToolCallingConfig`, `ToolExecutionStartData.programToolCallId`)
