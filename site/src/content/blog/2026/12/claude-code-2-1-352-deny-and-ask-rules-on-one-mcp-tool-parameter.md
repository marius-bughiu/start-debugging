---
title: "Claude Code 2.1.352: deny and ask rules can now target one parameter of an MCP tool"
description: "Claude Code 2.1.352 lets settings files hold deny and ask rules such as mcp__github__push_files(branch:main), matching a single top-level parameter of an MCP tool. Here is the syntax, what it matches, and the gaps to plan around."
pubDate: 2026-12-19
tags:
  - "claude-code"
  - "mcp"
  - "ai-agents"
---

Claude Code 2.1.352, released on December 17 2026, closes an annoying gap in how you lock down MCP servers. The [release notes](https://github.com/anthropics/claude-code/releases/tag/v2.1.352) put it in one line: settings files now support deny and ask rules on one parameter of an MCP tool, using the example `mcp__github__create_pull_request(repo:acme*)`.

## All or nothing, until now

Before this release, an MCP tool in `settings.json` was a binary choice. You could allow `mcp__github__push_files`, ask on every call, or deny it outright. Built-in tools already had parameter rules like `Agent(model:opus)`, but the [permissions docs](https://code.claude.com/docs/en/permissions#match-by-input-parameter) said that when Claude Code loaded a settings file it skipped any `mcp__` rule with parentheses and listed it as invalid. The only way to write one was a `--disallowedTools` flag on the command line, which does nothing for a team that shares `.claude/settings.json` or for an admin writing managed settings. As of December 19 that docs page still describes the old behavior, so trust the changelog for 2.1.352 and later.

## The syntax

The rule is the full MCP tool name followed by `(param:value)`. Using the [GitHub MCP server](https://github.com/github/github-mcp-server), whose `push_files` tool takes `owner`, `repo`, `branch`, `files` and `message`, this keeps Claude off `main` while leaving every other branch alone:

```json
{
  "permissions": {
    "allow": [
      "mcp__github__push_files",
      "mcp__github__create_pull_request"
    ],
    "deny": [
      "mcp__github__push_files(branch:main)",
      "mcp__github__push_files(branch:release/*)"
    ],
    "ask": [
      "mcp__github__create_pull_request(owner:my-org)",
      "mcp__github__merge_pull_request(merge_method:squash)"
    ]
  }
}
```

Deny beats ask, and ask beats allow, so the broad allow entries keep working for everything the narrower rules do not catch. Pull requests against your own fork go through silently; a pull request into `my-org` stops for confirmation.

## What the matcher actually compares

The rules carry over from built-in tool parameter matching:

- The parameter must be a direct field of the tool's input. Nested fields, such as `files[].path` on `push_files`, cannot be matched.
- One parameter per rule. To gate on `owner` and `repo` together, you write two rules, and either one triggers.
- `*` matches any run of characters. Without it the match is exact, so `branch:main` does not catch `refs/heads/main`.
- The value is compared against the literal input the model sends, before any normalization.
- A parameter the model leaves out never matches. That matters for optional fields: `mcp__github__merge_pull_request(merge_method:merge)` does nothing when the model omits `merge_method` and the server falls back to its default.

Allow rules are deliberately excluded. A value check on one field does not prove the whole call is safe, so `allow` still takes only the bare tool name or a `mcp__server__*` glob. Write the permissive rule broadly and carve out the dangerous values with deny and ask.

To find the parameter names a server really receives, run a prompt through `claude -p` with `--output-format stream-json --verbose` and read the `input` of the matching `tool_use` block. MCP servers rename fields between versions more often than built-in tools do, and a rule that names a parameter that no longer exists silently matches nothing.

## Where it fits

Hooks remain the escape hatch, as with the prompt-level checks in the [2.1.348 hooks post](/2026/12/claude-code-2-1-348-userpromptsubmit-hooks-see-pasted-images-and-documents/): a `PreToolUse` hook is still the right tool when you need to inspect nested input or combine conditions. For the common "this tool, but never against that branch or that org" case, a single line in `settings.json` now does the job.
