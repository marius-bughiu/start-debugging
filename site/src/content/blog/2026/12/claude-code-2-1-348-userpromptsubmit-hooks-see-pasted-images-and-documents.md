---
title: "Claude Code 2.1.348: UserPromptSubmit hooks can finally see pasted images and documents"
description: "Claude Code 2.1.348 adds an attachments array to the UserPromptSubmit hook input, listing the images and documents sent with a prompt and the saved file path for each image. Here is the shape of the field, what it leaves out, and a hook that uses it."
pubDate: 2026-12-16
tags:
  - "claude-code"
  - "hooks"
  - "ai-agents"
---

Claude Code 2.1.348, released on December 15 2026, closes a gap that made prompt-level policy hooks half blind. Until now a `UserPromptSubmit` hook received the prompt text and nothing else, so a screenshot or a PDF pasted into the prompt went to the model without any hook ever knowing it was there. The [release notes](https://github.com/anthropics/claude-code/releases/tag/v2.1.348) put the fix in one line: the hook input now includes `attachments`, listing the images and documents sent with the prompt plus a file path for each image.

## What the new field looks like

The [hooks reference](https://code.claude.com/docs/en/hooks#userpromptsubmit-input) documents it as an array next to the existing `prompt` and `session_title` fields. Each entry has a `type` of `image` or `document`, and can carry a `media_type` and, for images Claude Code saved to disk, a `file_path`. A prompt with a pasted screenshot and a dropped PDF arrives roughly like this:

```json
{
  "session_id": "abc123",
  "hook_event_name": "UserPromptSubmit",
  "prompt": "Why does the login screen look like this? Spec attached.",
  "attachments": [
    { "type": "image", "media_type": "image/png", "file_path": "/Users/me/.claude/.../image-1.png" },
    { "type": "document", "media_type": "application/pdf" }
  ]
}
```

Two details matter when you write against it. First, `media_type` and `file_path` are optional, so check for them instead of assuming. Documents get no path at all. Second, files you reference by path, for example with `@src/Login.razor`, are not listed. Those are not attachments: Claude reads them through its tools, which means `PreToolUse` on `Read` is still the place to police them.

## A hook that acts on attachments

The obvious uses are policy and context. A team that does not want PDFs (contracts, customer exports) going to the model can block them before the request leaves the machine, and a hook can tell Claude where the pasted screenshots live on disk so a later tool call can reopen them. This script does both:

```bash
#!/usr/bin/env bash
# .claude/hooks/attachments.sh
input=$(cat)

docs=$(jq '[.attachments // [] | .[] | select(.type == "document")] | length' <<<"$input")
if [ "$docs" -gt 0 ]; then
  jq -n '{decision: "block",
          reason: "Documents are not allowed in prompts for this repo. Paste the relevant text instead.",
          hookSpecificOutput: {hookEventName: "UserPromptSubmit", suppressOriginalPrompt: true}}'
  exit 0
fi

paths=$(jq -r '[.attachments // [] | .[] | select(.type == "image") | .file_path // empty] | join(", ")' <<<"$input")
if [ -n "$paths" ]; then
  jq -n --arg p "$paths" '{hookSpecificOutput: {hookEventName: "UserPromptSubmit",
          additionalContext: ("Images attached to this prompt are saved at: " + $p)}}'
fi
```

Register it in `.claude/settings.json`. `UserPromptSubmit` takes no matcher, so the hook runs on every prompt:

```json
{
  "hooks": {
    "UserPromptSubmit": [
      { "hooks": [ { "type": "command", "command": "\"$CLAUDE_PROJECT_DIR\"/.claude/hooks/attachments.sh" } ] }
    ]
  }
}
```

The `.attachments // []` fallback is not decoration. On 2.1.347 and earlier the field does not exist, and a hook that assumes it will fail on every prompt for anyone who has not updated. Remember too that `UserPromptSubmit` also fires for scheduled task firings, background subagents reporting back, and messages from other sessions, none of which carry attachments.

## Where the limits are

A hook that blocks is a gate, not a shredder. The docs are explicit that a blocked prompt can still land in the local transcript and prompt history, so this does not keep a sensitive PDF off disk. And because a timed-out `UserPromptSubmit` hook fails open by default (30 seconds), a policy hook like the one above should set `onFailure: "block"` if you depend on it. The same release fixes a long list of other issues, including several 2.1.347 regressions behind gateways; for the previous release in this series, see [Claude Code 2.1.346 and sandbox.allowNewRepositories](/2026/12/claude-code-2-1-346-sandbox-allownewrepositories-git-clone-on-macos/).

The script above has not been executed for this post; it follows the field shape in the 2.1.348 hooks reference. Update with `claude update` and check `claude --version` before relying on the field.
