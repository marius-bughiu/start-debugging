---
title: "How to Stop Oversized MCP Tool Results from Flooding Claude Code's Context with anthropic/maxResultSizeChars"
description: "Set _meta[\"anthropic/maxResultSizeChars\"] on an MCP tool to decide when Claude Code keeps a result inline and when it saves it to a file with a 2 KB preview. Tested thresholds, TypeScript and Python servers, how it differs from MAX_MCP_OUTPUT_TOKENS, and the structuredContent, isError and parallel-call traps."
pubDate: 2026-12-23
template: "how-to"
tags:
  - "claude-code"
  - "mcp"
  - "ai-agents"
  - "context-window"
  - "typescript"
  - "python"
---

**Short answer:** add `_meta: { "anthropic/maxResultSizeChars": 20000 }` to the tool's entry in `tools/list`. When a successful text result is longer than that, Claude Code writes it to a file and gives the model the path plus a 2 KB preview. Without the annotation the cutoff is 50,000 characters, and `MAX_MCP_OUTPUT_TOKENS` does not move it. The docs present the annotation as a way to raise the limit, up to 500,000 characters, but on Claude Code 2.1.337 a lower number works too, and that is the setting that protects your context. Then give the tool a filter argument, so the model has something better to do than read the file back.

Everything marked as tested below ran on Claude Code 2.1.337 on macOS, in `claude -p` mode, against small MCP servers and a local mock of the Messages API that recorded each `tool_result` block. The mock shows what Claude Code sends, not how a model reacts to it. The [current docs](https://code.claude.com/docs/en/mcp#mcp-output-limits-and-warnings) describe the same limits. The newest version in the changelog on 2026-12-23 is 2.1.357.

## Three separate limits decide what the model sees

Most confusion here comes from treating "the MCP output limit" as one number. There are three:

| Limit | Default | Who sets it | What happens above it |
|---|---|---|---|
| Warning | 10,000 tokens | Fixed | A warning for you in the transcript, nothing else |
| Token cap | 25,000 tokens | User, with `MAX_MCP_OUTPUT_TOKENS` | Result saved to a file |
| Character threshold | 50,000 characters | Server, with `anthropic/maxResultSizeChars` | Result saved to a file, 2 KB preview kept |

For a tool with no annotation, both the token cap and the character threshold apply, and the first one exceeded wins. For text from a tool with the annotation, only the character threshold applies.

The defaults are generous. A result of exactly 50,000 characters stayed inline in the test, and 50,001 went to a file. At a rough four characters per token, 50,000 characters is about 12,500 tokens, and it stays in the conversation for every later turn until compaction. Ten calls like that add about 125,000 tokens.

## What each annotation value does

The test server exposed one tool per annotation value and returned plain SQL DDL of a requested length:

| Annotation | Result length | Sent to the model |
|---|---|---|
| none | 50,000 | Full text |
| none | 50,001 | 2 KB preview and path |
| none, `MAX_MCP_OUTPUT_TOKENS=100000` | 60,000 | 2 KB preview and path |
| `20000` | 30,000 | 2 KB preview and path |
| `200000` | 200,000 | Full text |
| `200000` | 201,000 | 2 KB preview and path |
| `200000`, `MAX_MCP_OUTPUT_TOKENS=5000` | 150,000 | Full text |
| `900000` | 499,000 | Full text |
| `900000` | 501,000 | 2 KB preview and path |
| `"200000"` (a string) | 60,000 | 2 KB preview and path |

Four things follow from that table:

- Raising `MAX_MCP_OUTPUT_TOKENS` does not keep a 60,000 character result inline. Only the annotation does.
- An annotated tool ignores the user's token cap for text. If you publish a server with `200000`, someone who set a strict cap on purpose still gets 150,000 characters.
- Values above 500,000 are clamped without a warning.
- The value must be a JSON number. A string is ignored silently, and the tool falls back to the defaults.

This is what the model receives when the character threshold trips, with the path shortened:

```text
<persisted-output>
Output too large (77.4KB). Full output saved to: ~/.claude/projects/<project>/<session>/tool-results/toolu_01.json

Preview (first 2KB):
[
  {
    "type": "text",
    "text": "1200 of 1200 tables. Narrow with `match`.\nCREATE TABLE t00000 ...
...
</persisted-output>
```

A 77 KB result became about 2,400 characters.

## Set the annotation in a TypeScript server

`registerTool` accepts `_meta` next to `description` and `inputSchema`. This is a complete server that generates 1,200 fake tables, so you can run it without a database:

```javascript
// schema-server.mjs
// Node 26.4.0, @modelcontextprotocol/sdk 1.32.3, zod 4.6.7
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

// Stand-in for a real catalog query: 1,200 tables, about 78,000 characters of DDL.
const tables = Array.from({ length: 1200 }, (_, i) => {
  const name = `t${String(i).padStart(5, "0")}`;
  return { name, ddl: `CREATE TABLE ${name} (id bigint primary key, name text not null);` };
});

const server = new McpServer({ name: "schema", version: "1.0.0" });

server.registerTool(
  "get_schema",
  {
    description:
      "Returns DDL. Pass `match` to get only tables whose name contains it. " +
      "Without `match` the full schema is returned and will be saved to a file.",
    inputSchema: { match: z.string().optional() },
    _meta: { "anthropic/maxResultSizeChars": 20000 },
  },
  async ({ match }) => {
    const hits = match ? tables.filter((t) => t.name.includes(match)) : tables;
    const header = `${hits.length} of ${tables.length} tables. Narrow with \`match\`.`;
    return { content: [{ type: "text", text: [header, ...hits.map((t) => t.ddl)].join("\n") }] };
  },
);

await server.connect(new StdioServerTransport());
```

Register it with an absolute path:

```bash
claude mcp add schema -- node /absolute/path/to/schema-server.mjs
```

In the test, a call with no arguments was saved to a file. A call with `match: "t0004"` came back inline with ten tables.

The header line matters more than it looks. The preview keeps only the start of the result, so the first line is the one place where you can reliably tell the model how much there is and how to ask for less. Put totals, column names and filter hints there, not at the end.

## Set it in a Python server

In version 2 of the Python SDK, the decorator takes `meta`, without the underscore:

```python
# server.py
# Python 3.14.7, mcp 2.4.1 (on mcp 1.x: from mcp.server.fastmcp import FastMCP)
from mcp.server.mcpserver import MCPServer

mcp = MCPServer("schema")


@mcp.tool(meta={"anthropic/maxResultSizeChars": 20000}, structured_output=False)
def get_schema(match: str = "") -> str:
    """Returns DDL for tables whose name contains `match`."""
    names = [n for n in (f"t{i:05d}" for i in range(1200)) if match in n]
    return "\n".join(
        f"CREATE TABLE {n} (id bigint primary key, name text not null);" for n in names
    )


if __name__ == "__main__":
    mcp.run()
```

`structured_output=False` is deliberate. Without it, the SDK sees the `-> str` return type and adds structured content, and Claude Code sent the model `{"result":"CREATE TABLE t00040 ...\nCREATE TABLE ..."}` with every newline escaped instead of plain text.

## Check that the annotation reaches the client

If the setting seems to do nothing, first confirm that it is on the tool definition. Ask the server directly:

```bash
(printf '%s\n' \
  '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"probe","version":"1"}}}' \
  '{"jsonrpc":"2.0","method":"notifications/initialized"}' \
  '{"jsonrpc":"2.0","id":2,"method":"tools/list"}'; sleep 1) \
  | node schema-server.mjs | tail -1 | jq -c '.result.tools[] | {name, _meta}'
```

The expected output is:

```json
{"name":"get_schema","_meta":{"anthropic/maxResultSizeChars":20000}}
```

A common mistake is putting `_meta` on the tool *result*. MCP allows metadata there, but Claude Code reads this key from the `tools/list` entry only. A 60,000 character result that carried `200000` in its own `_meta` was still saved to a file. A gateway or proxy that rebuilds tool definitions can drop the field too, so run the same check through it.

## Pick a number by how the output is used

**Lists, logs, search hits, query rows: 10,000 to 20,000.** The model usually needs a few entries. Pair the low threshold with a filter or page argument.

**Documents that only make sense whole: the real size plus some margin.** A schema, an OpenAPI file or a style guide of 80,000 characters can justify `100000`. If it goes to a file, the model has to spend extra calls reading it in pieces, and you pay for those tokens anyway.

**Anything near 500,000: rarely.** That is roughly 125,000 tokens from one call at four characters per token. It takes more than half of a 200K window, and it stays there until compaction.

Do not go very low, either. The preview message has its own overhead: with the annotation set to `1`, a 50 character result turned into a message of about 400 characters. A threshold below a few thousand characters can cost more than it saves.

## Traps that still get large output into the context

**The model can read the file straight back.** Saving a result moves it out of the way, it does not forbid access. The two limits also give the model very different messages. The character threshold sends the short preview shown above. The token cap sends an "exceeds maximum allowed tokens" error whose text includes this instruction:

```text
- You MUST read the content from the file at <path> in sequential chunks until 100% of the content has been read.
```

That is there for summarization, analysis and review tasks, but it pushes the model to pull everything back in. So a server-side annotation of `20000` is gentler on context than a user-side `MAX_MCP_OUTPUT_TOKENS=5000`, even when both trip on the same result.

**`structuredContent` replaces your text.** A tool that returned the text "summary only" plus 60,000 characters of `structuredContent` sent the model the JSON, and the summary never appeared. The threshold is measured against that JSON. If you keep `content` short on purpose and put the bulk in `structuredContent`, you are doing the opposite of what you intended. The [MCP spec](https://modelcontextprotocol.io/specification/2026-07-28/server/tools) suggests returning the same data in both places for compatibility, so do not count on the two being shown separately.

**Errors follow different rules.** The annotation has no effect on results with `isError: true`. In the test, a 20,000 character error on a tool annotated with `200000` was cut to its first and last 5,000 characters plus a marker. The docs put the cutoff at about 11,000 characters. The middle is not saved anywhere, which is the subject of the still-open [issue 97623](https://github.com/anthropics/claude-code/issues/97623). A low value does not help here either: a 9,000 character error on a tool annotated with `2000` arrived whole. Keep error text short, and write long diagnostics to your own log file.

**The limit is per result, not per turn.** Three parallel calls that each returned 150,000 characters under a `200000` annotation all arrived inline, 450,000 characters in one turn. Six unannotated calls of 45,000 characters did the same. If the model tends to fan out over a tool, choose the threshold with that multiplier in mind.

**Images are outside this setting.** The docs say image data stays subject to `MAX_MCP_OUTPUT_TOKENS`, whatever the annotation says.

**Background calls changed recently.** The [2.1.346 changelog](https://github.com/anthropics/claude-code/blob/main/CHANGELOG.md) says background MCP tool results over 50,000 characters are now saved to a file as well, and that this annotation raises the limit. The tests here cover foreground calls only.

## Reading a saved result without loading all of it

The file format depends on what the tool returned, and it affects which commands work:

- **Text blocks, character threshold:** a `.json` file holding the content array. All the text sits in one JSON string, so line-based tools see a single huge line. Unwrap it first.
- **Structured content:** a `.txt` file holding the raw JSON object.
- **Text over the token cap:** a `.txt` file with the plain text and its real line breaks.

For the first case, this turns the envelope back into normal lines:

```bash
jq -r '.[].text' toolu_01.json | grep 'CREATE TABLE t0004'
```

If your team hits this often, a line in the project's `CLAUDE.md` saves a few wasted reads: "Saved MCP results ending in .json are content arrays. Extract with `jq -r '.[].text'` and filter, do not read the whole file."

## When you do not control the server

The annotation belongs to the server author, so there are fewer options for a third-party server. You can lower the token cap for the session:

```bash
MAX_MCP_OUTPUT_TOKENS=8000 claude
```

It applies to every MCP tool without an annotation, and it triggers the more demanding read-it-all message. Check whether the tool already has a `limit`, `fields` or `page` argument and mention it in `CLAUDE.md`. For a noisy server you depend on, a thin wrapper that exposes one filtered tool with its own annotation gives you full control, and it is the same amount of work as the server above.

## Related

- [Reducing the number of MCP tools Claude loads](/2026/05/how-to-reduce-the-number-of-mcp-tools-claude-loads/) handles the other half of MCP context cost, the tool definitions.
- [Fixing autocompact thrashing on large file or tool output](/2026/07/fix-claude-code-autocompact-thrashing-on-large-file-or-tool-output/) is where to go if the session is already stuck in a compaction loop.
- [Designing an MCP server for a large internal API surface](/2026/08/mcp-server-design-for-a-large-internal-api-surface/) covers tool shape before it becomes an output problem.
- [Long MCP calls moved to the background after two minutes](/2026/07/fix-long-mcp-tool-call-auto-backgrounded-after-two-minutes/) explains when a call stops being a foreground call.
- [What a context window is and how agents stretch it](/2026/10/what-is-a-context-window-and-how-do-agents-stretch-it-in-2026/) gives the background on why a result keeps costing tokens on later turns.

## Sources

- [Claude Code docs: MCP output limits and warnings](https://code.claude.com/docs/en/mcp#mcp-output-limits-and-warnings)
- [Claude Code docs: environment variables](https://code.claude.com/docs/en/env-vars)
- [Claude Code changelog](https://github.com/anthropics/claude-code/blob/main/CHANGELOG.md)
- [MCP specification 2026-07-28: tools](https://modelcontextprotocol.io/specification/2026-07-28/server/tools)
- [anthropics/claude-code issue 97623: long MCP error results lose their middle](https://github.com/anthropics/claude-code/issues/97623)
- [anthropics/claude-code issue 42869: documentation for the annotation, added in 2.1.91](https://github.com/anthropics/claude-code/issues/42869)
