---
title: "Fix: Claude Code \"was read as a value of --allowedTools, not as a prompt\""
description: "Since Claude Code 2.1.333, a prompt or split rule after --allowedTools or --tools stops the launch. Quote the list as one value and put -- before the prompt."
pubDate: 2026-12-25
template: "error-page"
tags:
  - "claude-code"
  - "ai-agents"
  - "errors"
  - "headless"
  - "ci"
  - "permissions"
---

**Short answer:** `--allowedTools` and `--tools` accept several values, so they swallow everything up to the next flag, including your prompt. Since [Claude Code 2.1.333](/2026/12/claude-code-2-1-333-local-code-review-follows-review-md/) (published 2026-11-30) the launch stops when that happens. Put the whole list in one quoted value and separate the prompt with `--`: `claude -p --allowedTools "Read,Edit,Bash(git log *)" -- "your prompt"`. If the prompt arrives on stdin, quoting the list as one value is enough. On 2.1.333 to 2.1.336, some correct lists were refused too, so update to 2.1.337 or later.

Everything marked "tested" below ran on Claude Code 2.1.337 on macOS, against a local mock of the Messages API that recorded the prompt and tools each launch sent.

## The error in context

On 2.1.337 the message goes to stderr, the exit code is 1, and no request is sent:

```text
"summarize the README" was read as a value of --allowedTools, not as a prompt · put a prompt before --allowedTools or after --
Claude Code stopped before granting tools · for a tool list, use one value, such as --allowedTools "Read,Grep"
```

With `--tools`, the text is the same with the flag name swapped. The strings are also present in the 2.1.358 binary, the latest version at the time of writing.

If your second line ends with `for a tool list, repeat --allowedTools before it`, you are on the earlier wording from 2.1.333. The [changelog](https://code.claude.com/docs/en/changelog) for that version already recommends the one-value form, and that is the form to use.

## Why Claude Code reads the prompt as a tool name

`claude --help` declares the options as `--allowedTools <tools...>` and `--tools <tools...>`. The three dots mean *variadic*: the option takes every following argument until it meets one that starts with `-`. Nothing marks where the tool list ends and the prompt begins.

That was a silent problem for a long time. [Issue #25978](https://github.com/anthropics/claude-code/issues/25978) reported it in February 2026, and [issue #108029](https://github.com/anthropics/claude-code/issues/108029) describes the same behaviour for `--disallowedTools` and `--mcp-config`. The CLI then changed in three steps:

| Version | Behaviour |
| --- | --- |
| 2.1.326 | A prompt dropped this way now produces a message |
| 2.1.333 | `--allowedTools` and `--tools` stop the launch on some multi-value lists |
| 2.1.337 | Fixes launches stopped by an old tool name or a bare `*` in the list |

Stopping makes sense for these two flags in particular. If `Read "fix the Bash tests"` is parsed as a list, the words of your sentence become permission entries, and one of them is `Bash`.

## Minimal repro

```bash
# Claude Code 2.1.337 - stops, exit code 1
claude -p --allowedTools Read Edit "summarize the README"
```

The shell passes three values to `--allowedTools`: `Read`, `Edit` and `summarize the README`. There is no positional argument left to be the prompt.

You can hit it with no prompt on the command line at all. This version pipes the prompt in, and an unquoted variable breaks the rule apart:

```bash
# Claude Code 2.1.337, bash - stops, exit code 1
TOOLS="Read Bash(git log *)"
echo "summarize recent changes" | claude -p --allowedTools $TOOLS
```

```text
"Bash(git log *)" was read as a value of --allowedTools, not as a prompt · put a prompt before --allowedTools or after --
```

The quoted text looks like a perfectly valid rule, which makes this variant confusing. Bash split it into `Bash(git`, `log` and `*)`, and the message glues the leftover pieces back together with spaces.

## Which multi-value lists still work

The changelog says "some lists given as several values", without listing them. A multi-value list is not an error by itself. These are the results I got on 2.1.337:

| Arguments after `claude -p` | Prompt source | Result |
| --- | --- | --- |
| `--allowedTools Read Edit Write` | stdin | Runs |
| `--allowedTools Read "Bash(npm run build:*)" mcp__github__get_issue` | stdin | Runs |
| `--allowedTools Read, Edit, Write` | stdin | Runs |
| `--tools Read "*"` | stdin | Runs |
| `--allowedTools Read "Edit, Write and Bash"` | stdin | Stops |
| `--allowedTools read edit write` | stdin | Stops |
| `--allowedTools Read "summarize the README"` | stdin | Stops |
| `"real prompt" --allowedTools Read "summarize the README"` | argument | Runs |

The check in the 2.1.337 bundle explains the pattern:

- It only runs when there is **no positional prompt**. That is why the last row passes: a prompt before the flag switches the check off, even with a nonsense list.
- It skips the first value and inspects the later ones.
- Known tool names, `mcp__` names and values shaped like `Name` or `Name(...)` pass. Values that read like a sentence, or rules with an unclosed parenthesis, stop the launch.

So the check is a heuristic. Don't build scripts around the shapes it happens to accept, because a single value avoids the question entirely.

## Fix 1: pass the list as one value and end it with `--`

This is the form to standardise on:

```bash
# Claude Code 2.1.337
claude -p \
  --allowedTools "Read,Edit,Bash(npm test *),Bash(git diff *)" \
  -- "Run the tests and fix what fails"
```

The quotes keep each `Bash(...)` rule whole, since the shell never sees the spaces inside it. The `--` ends option parsing, so the prompt can't be absorbed no matter which flag comes last.

You need both parts. Quoting the list alone does not protect a prompt that follows it: `--allowedTools "Read" "summarize the README"` still stops, because the prompt is just a second value.

If your list lives in a bash array, join it with commas:

```bash
# bash, Claude Code 2.1.337
tools=("Read" "Edit" "Bash(npm test *)" "Bash(git diff *)")
list=$(IFS=,; echo "${tools[*]}")
claude -p --allowedTools "$list" -- "$PROMPT"
```

`$list` becomes `Read,Edit,Bash(npm test *),Bash(git diff *)`. The array form `"${tools[@]}"` would expand to several values again.

## Fix 2: move the prompt, or attach the value with `=`

If you can't add `--`, for example because a wrapper assembles the arguments, any of these work too:

```bash
# Claude Code 2.1.337 - all four deliver the prompt correctly
claude -p "summarize the README" --allowedTools "Read,Edit"
claude -p --allowedTools=Read,Edit "summarize the README"
claude -p --allowedTools "Read,Edit" --output-format text "summarize the README"
echo "summarize the README" | claude -p --allowedTools "Read,Edit"
```

The first is the order the [headless docs](https://code.claude.com/docs/en/headless) use. The second binds exactly one value to the flag. The third works because another flag ends the list, but it is fragile: reorder the flags and the bug returns.

## Fix 3: move complicated rules into settings

Command-line quoting gets harder when a rule contains its own parentheses or commas. Claude Code's own warning for a badly split rule says to "move the whole rule to permissions.allow in settings this session reads". A settings file has no shell in the way:

```json
{
  "permissions": {
    "allow": [
      "Read",
      "Edit",
      "Bash(npm test *)",
      "Bash(git diff *)"
    ]
  }
}
```

Save it as `ci-settings.json` and pass it to the run:

```bash
# Claude Code 2.1.337
claude -p --settings ./ci-settings.json -- "Run the tests and fix what fails"
```

This replaces `--allowedTools` only. `--tools` decides which built-in tools exist in the session, while allow rules decide which calls skip the permission prompt. The [CLI reference](https://code.claude.com/docs/en/cli-reference#cli-flags) keeps the two separate, and so should your script.

## Fix 4: update if a correct list was refused

If the list contains only real tools and still stops, check `claude --version`. The 2.1.337 changelog entry describes a regression in 2.1.333: launches stopped when the list "held an old tool name or a bare `*`". It also fixes the resume command that Claude Code prints at exit, which was refused for some lists. Run `claude update`, or bump the version your CI image pins.

## Variants that don't stop the launch

**`Input must be provided either through stdin or as a prompt argument when using --print`.** Same cause, shorter prompt. With `claude -p --allowedTools Read go`, the single word `go` could be a tool name, so the check lets it through and the run then has no prompt. Add `--`.

**The run succeeds but ignores your prompt.** This is the dangerous one, and it needs piped input. With `echo "$LOG" | claude -p --disallowedTools Bash "summarize this log"`, my test exited 0. The model received only the piped text. Stderr did carry the `was read as a value of --disallowedTools` line, but nothing stopped. The hard stop covers `--allowedTools` and `--tools` only, so use `--` after `--disallowedTools` as well.

**`Permission deny rule "summarize" matches no known tool`.** The same `--disallowedTools` problem: each word of the prompt became a deny rule. A prompt containing the word `Edit` would remove the Edit tool for that run.

**`MCP config file not found: <cwd>/summarize the README`.** `--mcp-config` is variadic too, so it treats the prompt as a second file path.

**`doesn't look like a complete rule, so this list may allow more or less than you meant`.** This is a warning, not a stop. It appears when a rule was split but a prompt was found, as in `claude -p "go" --allowedTools Read Bash(git log *)` with the rule left unquoted by a wrapper. The run continues without the permission you intended, so treat it as an error in CI.

**A rule parses but never matches.** That is a rule syntax problem. See [why a `Write(src/**)` rule is not matched by file permission checks](/2026/08/fix-write-rule-is-not-matched-by-file-permission-checks/).

## Find the pattern in your scripts before CI does

This search lists the places where one of the variadic flags is followed by an unquoted value or a second quoted value:

```bash
# grep -E, run from the repository root
grep -rnE -- '--(allowed-?[tT]ools|disallowed-?[tT]ools|tools|mcp-config)[ =]+([^"'"'"' ]|"[^"]*" +["A-Za-z])' \
  .github scripts Makefile package.json 2>/dev/null
```

It will show some harmless lines, such as `--allowedTools Read` with nothing after it. It won't follow flags split across lines with a backslash, so check those by eye. For each hit, quote the list and add `--` before the prompt.

Also make sure the wrapper checks the exit code. When the launch stops, stdout is empty, so `claude ... > summary.txt` leaves an empty file and a pipeline without `set -o pipefail` can carry on as if the summary were blank.

## Related

- [Keep unattended Claude Code runs from stalling on permission prompts](/2026/11/how-to-keep-headless-claude-code-runs-from-stalling-on-permission-prompts/)
- [Fix `claude -p` refusing to resume another account's session](/2026/12/fix-claude-p-this-session-was-started-with-another-account-or-api-key/)
- [Cut the input tokens that claude.ai connectors add to each headless call](/2026/11/how-to-cut-claude-p-input-tokens-from-claude-ai-connectors/), including what `--tools ""` does to tool search
- [Move to Manual permission mode without breaking headless runs](/2026/08/migrate-to-manual-permission-mode-without-breaking-headless-runs/)

## Sources

- [Claude Code changelog, 2.1.326, 2.1.333 and 2.1.337](https://code.claude.com/docs/en/changelog)
- [Claude Code CLI reference: `--allowedTools`, `--disallowedTools`, `--tools`](https://code.claude.com/docs/en/cli-reference#cli-flags)
- [Run Claude Code programmatically](https://code.claude.com/docs/en/headless)
- [Issue #25978: variadic `--allowedTools` consumes the positional prompt](https://github.com/anthropics/claude-code/issues/25978)
- [Issue #108029: `--disallowedTools` and `--mcp-config` swallow the prompt](https://github.com/anthropics/claude-code/issues/108029)
