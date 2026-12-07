---
title: "Fix: Self-Paced Claude Code /loop Stops After One Turn Instead of Rescheduling (CLAUDE_CODE_LOOP_KEEPALIVE)"
description: "Since Claude Code 2.1.319 a /loop with no interval ends as soon as an iteration finishes without a ScheduleWakeup call. Why that happens, how CLAUDE_CODE_LOOP_KEEPALIVE=1 restores the 20-minute fallback wakeup, why the fallback fires only once in a row, and the prompt changes that make the loop reschedule on its own."
pubDate: 2026-12-07
template: "error-page"
tags:
  - "claude-code"
  - "ai-agents"
  - "loop"
  - "scheduled-tasks"
  - "automation"
---

**Short answer:** a self-paced `/loop` (one started without an interval, like `/loop check the deploy`) only continues if Claude calls the `ScheduleWakeup` tool before its turn ends. Since Claude Code v2.1.319, a turn that ends without that call ends the loop: there is no longer a safety-net wakeup. To get the old behaviour back, start Claude Code with `CLAUDE_CODE_LOOP_KEEPALIVE=1` (in the shell or in the `env` block of `settings.json`). Claude Code then arms one fallback wakeup 1200 seconds (20 minutes) out when an iteration ends with nothing scheduled. The fallback fires at most once in a row, so the durable fix is a loop prompt that tells Claude to reschedule every iteration and to call `ScheduleWakeup` with `stop: true` only when the work is actually done. Everything below was checked against Claude Code 2.1.337, the current release on 2026-12-07.

## What the symptom looks like

You start a loop and let Claude pick the pacing:

```text
# Claude Code 2.1.319 or later, interactive session
/loop watch PR 4182 until CI is green, then summarise the failures
```

The first iteration runs. Claude checks the PR, prints something like "CI is still running, nothing to do yet", and the prompt goes idle. No "next check in N minutes" line, no pending wakeup in `/tasks`, and nothing happens for the rest of the afternoon. There is no error. Before 2.1.319 the same loop would have woken itself up again about 20 minutes later.

The [Claude Code changelog](https://code.claude.com/docs/en/changelog) entry for 2.1.319 is the whole story in one line: self-paced `/loop` was changed "to end when a turn finishes without rescheduling, instead of scheduling a fallback wakeup", and `CLAUDE_CODE_LOOP_KEEPALIVE=1` keeps the old behaviour. If you upgraded across that version and loops that used to run all day now stop after one or two iterations, this is why.

## How a self-paced loop actually stays alive

The [scheduled tasks docs](https://code.claude.com/docs/en/scheduled-tasks) describe two kinds of `/loop`:

- **Fixed interval** (`/loop 10m check the deploy`): Claude Code turns the interval into a cron expression and fires the prompt on that schedule. It does not depend on anything the model does, and `Esc` does not stop it.
- **Self-paced** (`/loop check the deploy`, or bare `/loop`): after each iteration Claude picks a delay between one minute and one hour based on what it saw, prints it, and schedules the next run.

"Schedules the next run" means a tool call. The model has to call `ScheduleWakeup` with a `delaySeconds`, the prompt to run again, and a short reason. The scheduler then stores a one-shot task of kind `loop` and fires it when the time comes. From the 2.1.337 binary, the delay is clamped to the range 60 to 3600 seconds (`Uxn=60`, `NTe=3600`), and the wakeup is rounded up to a whole minute. A wakeup near the one-hour maximum is pulled earlier so it fires before the prompt cache expires (the bug fixed in 2.1.304).

The decision about what happens after a turn sits in the interactive scheduler hook (`useScheduledTasks`). Reconstructed from the minified 2.1.337 source, it does this when a loop iteration's turn finishes:

```js
// Claude Code 2.1.337, useScheduledTasks (de-minified, names are descriptive)
const tick = currentLoopTick();          // the loop prompt this turn was running
if (tick !== null) {
  clearCurrentLoopTick();
  const endedOnApiError = lastMessage()?.isApiErrorMessage === true;

  if ((loopKeepaliveEnabled() || endedOnApiError) && !hasPendingLoopWakeup()) {
    armKeepaliveWakeup(tick);            // 1200 s fallback, budget of 1
  }
  if (!hasPendingLoopWakeup()) {
    endLoop("model_stopped");            // the loop is over
  }
}
```

So there are exactly three ways the loop survives a turn:

1. Claude called `ScheduleWakeup` during the turn (the normal path).
2. The keepalive is enabled and its budget is not used up.
3. The turn ended on an API error. This path is armed even with keepalive off, so a transient 529 or a dropped connection does not kill your loop.

Everything else ends it. That includes a turn where Claude answered, decided there was nothing to do, and simply stopped talking.

## Fix 1: turn the keepalive back on

The flag is read through a tri-state parser: unset means "use the server-side default", `1` forces it on, `0` forces it off. The server default (feature flag `tengu_kairos_loop_keepalive`) is `false` in 2.1.337.

```bash
# Claude Code 2.1.319+ - one session
CLAUDE_CODE_LOOP_KEEPALIVE=1 claude
```

To make it stick for every session, put it in the `env` block of your user settings rather than your shell profile, so it also applies to sessions started from the desktop app or an IDE:

```json
// ~/.claude/settings.json - Claude Code 2.1.319+
{
  "env": {
    "CLAUDE_CODE_LOOP_KEEPALIVE": "1"
  }
}
```

With it on, an iteration that ends with nothing scheduled logs `[loop] keepalive armed (model did not reschedule): 1200s fallback` in the debug log (`claude --debug`), and the loop runs again roughly 20 minutes later. The scheduled tasks page describes the same thing as "one extra iteration about 20 minutes later".

### Why the loop still stops after the keepalive fires

The keepalive is a budget, not an infinite retry. In 2.1.337 the budget constant is `D=1`:

```js
// Claude Code 2.1.337, loop scheduler (minified names kept)
var x = 1200, D = 1;
function lQl(prompt, owner) {
  if (keepaliveCount() >= D) {
    log("[loop] keepalive budget exhausted (model declined to reschedule twice) - ending loop");
    endLoop("model_stopped", { via_keepalive: true });
    return null;
  }
  return scheduleWakeup(x, prompt, { viaKeepalive: true, owner: { rearmedFor: owner } });
}
```

The counter goes up by one every time the keepalive arms a wakeup, and it is reset to zero every time Claude schedules a wakeup itself. In practice:

- Iteration ends without a reschedule: keepalive arms the 20-minute fallback (count 1).
- The fallback iteration also ends without a reschedule: budget exhausted, the loop ends.
- If the fallback iteration *does* call `ScheduleWakeup`, the count goes back to 0 and you get another free fallback later.

So the keepalive covers the occasional lapse. It does not cover a prompt where Claude consistently decides not to reschedule. If you see "keepalive budget exhausted" in the debug log, fix the prompt (below), because the env var cannot help you.

## Fix 2: write a loop prompt that always reschedules

The model decides whether to call `ScheduleWakeup`. Most "stops after one turn" reports come from prompts where ending the turn is a perfectly reasonable reading of the instructions: "check if CI passed" with CI still running gives Claude nothing to do, so it reports and stops. Tell it what to do in the waiting case:

```text
# Claude Code 2.1.319+
/loop Watch PR 4182. Each iteration: run `gh pr checks 4182`.
- If any check is still pending, schedule the next wakeup (3 to 5 minutes while
  checks are running) and end the turn. Do not end the turn without scheduling.
- If a check failed, summarise the failure from the job log, then schedule the
  next wakeup in 10 minutes in case someone pushes a fix.
- When every check is green, post a one-line summary and stop the loop.
```

Three things make this reliable:

1. **An explicit waiting branch.** "If nothing changed, schedule the next wakeup" removes the "nothing to report, so I'm done" exit.
2. **An explicit stop condition.** Claude ends a self-paced loop on purpose by calling `ScheduleWakeup` with `stop: true`, which cancels any pending wakeup immediately (the docs call this ending "the loop on its own once the task is complete"). Giving it a concrete condition stops it from treating a quiet iteration as completion.
3. **Delay hints.** Claude picks the delay anyway, but anchoring it ("3 to 5 minutes while checks are running") makes the printed "next check in" line predictable.

For a loop you start often, put this in a skill or a `loop.md` (bare `/loop` runs `loop.md` if one exists) so you are not retyping the waiting branch every time.

## Other reasons a self-paced loop ends that the keepalive will not fix

The changelog for the 2.1.29x to 2.1.33x range is full of loop fixes, and several of them look exactly like "stops after one turn". Check these before reaching for the env var:

- **Claude tried to reschedule and the call failed.** Before 2.1.317, a `ScheduleWakeup` call with a field left out could be silently dropped ("Fixed self-paced `/loop` wakeups sometimes not being scheduled when Claude left a field out"). Upgrade first.
- **Auto mode or a permission rule refused the tool call.** If `ScheduleWakeup` is denied, nothing is scheduled. With [`permissions.denyInsteadOfPrompting`](/2026/11/how-to-keep-headless-claude-code-runs-from-stalling-on-permission-prompts/) on, the denial is instant and the turn just ends. 2.1.331 fixed the reverse case, auto mode refusing a *stop* call and leaving the next wakeup to fire.
- **The session was not running when the wakeup came due.** Wakeups only fire while Claude Code is running and idle. The docs are explicit that a self-paced loop stops if its next wakeup comes due while the process is not running, for example after a crash, and that after resuming you have to rerun the `/loop` command. Background the session instead of closing the terminal if you want the loop to survive.
- **You cancelled it without meaning to.** `Esc` on an empty prompt while a self-paced loop is waiting stops it (a "Pending wakeup cancelled" notice confirms it). `Ctrl+C` at an idle prompt does too, except in an attached background session since 2.1.295. Before 2.1.326, `Esc` over typed text also cancelled a pending loop.
- **`/rewind` or a fork took the loop with it.** Rewinding past the turn that scheduled the wakeup ends the loop. The VS Code extension warns about this since 2.1.332. Forks used to run the original's loop a second time, fixed in 2.1.330 and 2.1.337.
- **The VS Code window restarted the session.** 2.1.333 fixed a loop with no interval ending silently when its session stopped or restarted while the window was open.
- **The loop aged out.** Recurring tasks and loops expire 30 days after they start since 2.1.330 (7 days before that, and tasks created on older versions keep the 7-day limit). The scheduler logs `tengu_loop_dynamic_wakeup_aged_out` and ends the chain.
- **A skill in the loop prompt needs approval.** Since 2.1.325, scheduled tasks and `/loop` ask before running a skill that declares `allowed-tools` or hooks. In an unattended session that prompt can sit there until you come back, and the iteration never reaches the reschedule.

## Should you switch to a fixed interval instead?

If you do not care about adaptive pacing, a fixed interval (`/loop 15m ...`) avoids the whole question because the cron schedule does not depend on the model calling a tool. You lose the short waits while a build is finishing and long waits when nothing is happening, and you have to ask Claude to cancel it by name, because `Esc` and `Ctrl+C` do not stop fixed-interval loops.

For anything that must run unattended for days, neither form of `/loop` is the right tool: they die with the session. A [cloud scheduled task or a GitHub Actions cron job](/2026/04/how-to-schedule-a-recurring-claude-code-task-that-triages-github-issues/) runs without a local process, and a [background agent](/2026/08/subtask-vs-fork-vs-background-agent-in-claude-code/) is a better fit for one long job than a loop polling it.

## A quick checklist

1. Run `claude --version`. On 2.1.319 or later, a self-paced loop without a `ScheduleWakeup` call ends by design.
2. Start with `claude --debug` and look for `[loop] dynamic wakeup scheduled`, `keepalive armed` or `keepalive budget exhausted` lines after each iteration.
3. No "scheduled" line at all: rewrite the prompt with a waiting branch and a stop condition.
4. Occasional misses only: set `CLAUDE_CODE_LOOP_KEEPALIVE=1` in `settings.json` `env`.
5. Loop gone after closing the terminal, crashing or resuming: rerun the `/loop` command, and background the session next time.

### Read next

- [How to keep unattended Claude Code runs from stalling on permission prompts](/2026/11/how-to-keep-headless-claude-code-runs-from-stalling-on-permission-prompts/), the other half of leaving a loop running overnight.
- [How to schedule a recurring Claude Code task that triages GitHub issues](/2026/04/how-to-schedule-a-recurring-claude-code-task-that-triages-github-issues/), comparing cloud schedules, GitHub Actions and `/loop`.
- [Subtask vs fork vs background agent in Claude Code](/2026/08/subtask-vs-fork-vs-background-agent-in-claude-code/) for long jobs that should not be a polling loop.
- [How to let sandboxed Bash run without permission prompts in Claude Code](/2026/11/how-to-let-sandboxed-bash-run-without-permission-prompts-in-claude-code/), so loop iterations that shell out do not stop on a prompt.

### Sources

- [Claude Code scheduled tasks documentation](https://code.claude.com/docs/en/scheduled-tasks): self-paced vs fixed-interval loops, stopping, expiry and the session requirement.
- [Claude Code changelog](https://code.claude.com/docs/en/changelog): 2.1.295, 2.1.299, 2.1.304, 2.1.317, 2.1.319, 2.1.325, 2.1.326, 2.1.330 to 2.1.333 and 2.1.337 entries quoted above.
- [Claude Code environment variables reference](https://code.claude.com/docs/en/env-vars) for `CLAUDE_CODE_LOOP_KEEPALIVE`.
- The scheduler code quoted here was read from the `@anthropic-ai/claude-code-darwin-arm64@2.1.337` npm package (constants, log strings and the turn-end hook). It was inspected, not executed, so treat the 1200-second fallback and the budget of 1 as true for 2.1.337 and check `claude --debug` output on your own version.
