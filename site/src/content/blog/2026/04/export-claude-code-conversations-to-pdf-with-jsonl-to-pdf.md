---
title: "Export Claude Code Conversations to PDF With jsonl-to-pdf"
description: "Convert a Claude Code JSONL file to PDF locally with jsonl-to-pdf. Try two made-up messages, check for text-only review and see what masking can miss."
pubDate: 2026-04-29
tags:
  - "claude-code"
  - "ai-agents"
  - "cli"
  - "pdf"
---

`jsonl-to-pdf convert` turns a local Claude Code conversation into a PDF. A real session can include terminal output, screenshots and other people’s data. Keep full exports private and limit internal access to people authorized to read the original. **Use made-up sessions for public examples.**

## Make your first PDF with two messages

In a new, empty folder, save these two lines as `demo.jsonl`. Keep each JSON object on one line. This example needs no Claude Code history.

```text
{"type":"user","sessionId":"demo","message":{"role":"user","content":"What changed?"}}
{"type":"assistant","sessionId":"demo","message":{"role":"assistant","content":"Only the heading."}}
```

Run the command in that folder. If you have Node.js 18+ and npm but no CLI installed, replace `jsonl-to-pdf` in the conversion examples with `npx jsonl-to-pdf@1.0.3`. The first run may download the package from npm ([1.0.3 metadata](https://registry.npmjs.org/jsonl-to-pdf/1.0.3)). **Choose a fresh output name each time.** Version 1.0.3 from npm can overwrite an existing file.

```bash
jsonl-to-pdf convert demo.jsonl -o local.pdf
```

Open `local.pdf`. You should see “What changed?” and “Only the heading.” on one page. To convert an existing file privately, replace `demo.jsonl` with its path and choose another output name.

## Where Claude Code keeps your conversations

By default, Claude Code stores sessions in `~/.claude/projects/<encoded-cwd>/<session-id>.jsonl`. The project directory name flattens path separators to `-`. For example, `/work/demo` becomes `-work-demo`. Each line is a JSON object and can include session metadata alongside the conversation.

Child sessions can live alongside the main file in `<session-id>/subagents/`. Running `jsonl-to-pdf` without arguments opens a local picker. A filename derived from the session title can itself disclose the task, so use `convert` with `-o` to choose a neutral name.

Use `list` to find a session or `list --json` for a script. Both can reveal local paths. Keep the index out of public logs.

```bash
jsonl-to-pdf list
jsonl-to-pdf list --json
```

## What ends up in the PDF

Alongside the messages, a full export can include thinking blocks, tool arguments and results, images and child conversations. Check the original JSONL if anything seems missing or garbled. For a dark background, add `--dark`.

```bash
jsonl-to-pdf convert demo.jsonl -o dark.pdf --dark
```

## Sub-agents inline or as an appendix

By default, the PDF shows linked sub-agent conversations inline near the tool calls that started them. Use `appendix` to read the main thread first. Both layouts can include the same private content. With the two-message example, there are no child sessions to move.

```bash
jsonl-to-pdf convert demo.jsonl -o inline.pdf --subagents-mode inline
jsonl-to-pdf convert demo.jsonl -o appendix.pdf --subagents-mode appendix
```

Version 1.0.3 from npm can ignore `--no-subagents` and `--no-thinking`. Even if a build omits a child session, the parent can quote its output.

On the **source build at ac3d4df only**, the following example omits child sessions and thinking blocks. The parent’s tool calls and results can still appear.

```bash
jsonl-to-pdf convert demo.jsonl -o parent.pdf --no-subagents --no-thinking
```

## What compact mode and masking leave behind

`--compact` hides thinking blocks and shortens long tool inputs and outputs. The visible lines can still include private data.

`--redact` masks recognized patterns. It can miss personal details and paths in text. Check images, tool output, child sessions, titles, PDF properties and filenames too. **Neither of these local copies is automatically safe to send.**

```bash
jsonl-to-pdf convert demo.jsonl -o compact.pdf --compact --redact
jsonl-to-pdf convert demo.jsonl -o masked.pdf --redact
```

## Check for a text-only excerpt

The [source build at ac3d4df](https://github.com/marius-bughiu/jsonl-to-pdf/blob/ac3d4df37fae73edc1001e8fddcbe167a2b75ef9/README.md#review-a-text-only-excerpt-before-sharing) supports `review`. Version 1.0.3 from npm lacks it. Both report `1.0.3`, so check the exact command you plan to use.

```bash
jsonl-to-pdf --help
jsonl-to-pdf review --help
```

1. In the first result, find `review` under **COMMANDS**.
2. In the second, **USAGE** must name `jsonl-to-pdf review`, and `--output` must be marked **(required)**.

**If either check fails, stop.** On npm 1.0.3 the second command exits successfully but shows `convert` help. Do not substitute a full export or try `convert --review`. Older builds can silently ignore unknown flags.

If both checks pass, give `review` a new output path.

```bash
jsonl-to-pdf review demo.jsonl --output excerpt.pdf
```

The excerpt keeps top-level user and assistant text with pattern masking. It omits tool records, thinking blocks, images, child sessions and source metadata. A message can still quote a private log. **Read every page and check the filename and PDF properties before any authorized sharing.** Check the original if characters are missing or replaced with `◊`.

## Printing and private archives

Open the saved PDF in a local reader to print it. On npm 1.0.3, `-o -` writes a file to disk and prints its path. Piping that path to a printer will not send the PDF bytes.

**Optional internal CI archive.** For a [scheduled Claude Code task](/2026/04/how-to-schedule-a-recurring-claude-code-task-that-triages-github-issues/), keep automatic uploads off by default. Before uploading any real transcript, verify approval, who can download the artifact or read the logs, and how long both are retained. If that is unclear, keep the file local.

The [CLAUDE.md guide](/2026/04/how-to-write-a-claude-md-that-actually-changes-model-behaviour/) explains how to document project rules. Enforce access and retention in the archive itself.
