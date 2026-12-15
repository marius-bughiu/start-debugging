---
title: "How to Return a Long-Running Tool Result from the Claude Messages API with Async Tools"
description: "Claude's async tools let a custom tool answer with a tool_result whose status is \"running\", keep talking, and deliver the real result later under the same tool_use_id. How the running result, the wait_20261101 tool and late results fit together, a full Python loop that tracks jobs, the three standard wait answers, how to give up on a stuck call, and the 400 errors, batch and caching rules that trip people up."
pubDate: 2026-12-15
template: "how-to"
tags:
  - "llm"
  - "ai-agents"
  - "anthropic-sdk"
  - "tool-use"
  - "async-tools"
---

**Short answer:** when a custom tool takes minutes, answer Claude's `tool_use` at once with a `tool_result` that sets `"status": "running"` and says what you started (`"Started job 12. The tests are still running."`). Declare the wait tool, `{"type": "wait_20261101", "name": "wait"}`, in `tools` on every request. Claude keeps working, and when it has nothing else to do it calls `wait`. When your job finishes, send a second `tool_result` with the **same** `tool_use_id` and no `status`, next to the answer to the `wait` call (`"A result arrived."`). The API tracks nothing for you: your application owns the job, the timeout and the decision to give up. Async tools work on the models whose `capabilities.async_tools.supported` is `true`, including `claude-opus-5-5`, `claude-sonnet-5-5`, `claude-haiku-5-5`, `claude-fable-5-2` and `claude-opus-4-8`. They need no beta header on the Messages API (`anthropic-version: 2026-10-21` in the docs' examples), and they do not work in Message Batches. Everything below follows the [async tools documentation](https://platform.claude.com/docs/en/agents-and-tools/tool-use/async-tools) as of 2026-12-15.

## Why a slow tool used to freeze the whole conversation

The classic tool-use contract is strict: every `tool_use` block in an assistant message needs a `tool_result` in the very next `user` message. If the tool is "run the test suite", "render the video" or "wait for the deploy to go green", your loop had three bad options:

1. **Block.** Hold the HTTP handler open for eight minutes, then send the result. Claude cannot say anything in the meantime, and the user stares at a spinner.
2. **Fake completion.** Return `"Job 12 started"` as the final result and hope Claude later calls a `check_job` tool. That works, but Claude now polls through your tool, spends a turn per poll, and sometimes decides the job is done because the result read like an outcome.
3. **Split the conversation.** End the turn, and inject the result into a later user message as plain text. Claude has no structured link between the call and its outcome.

Async tools make option 2 a first-class protocol. A call can stay open across several Claude responses, and the late result attaches to the original `tool_use_id`, so the model knows exactly which call finished.

## The three pieces: running result, wait tool, late result

A `tool_result` block now accepts a `status` field with three values:

| `status` | Meaning |
|---|---|
| `running` | The call is still open. More results for it may follow. |
| `completed` | The call ended. A block with neither `status` nor `is_error` means the same. |
| `failed` | The call ended with an error. Same as `is_error: true`; `content` must be non-empty text. |

A block cannot carry both `status` and `is_error`. A first result with no `status` is final, which is how every tool worked before, so existing loops keep their behavior.

The wait tool is an Anthropic-defined tool you declare like any other:

```json
{ "type": "wait_20261101", "name": "wait", "max_wait_seconds": 600 }
```

`max_wait_seconds` is optional (1 to 86400). The API tells Claude the value but does **not** enforce it; your code applies it. When Claude calls the tool, the response stops with `stop_reason: "tool_use"` and a block like `{"type": "tool_use", "id": "toolu_02", "name": "wait", "input": {"timeout_seconds": 120}}`. `timeout_seconds` is optional and is also only a hint to you. Your job is to hold that call until either a late result is ready or the shorter of `timeout_seconds` and `max_wait_seconds` passes, and then answer it.

The late result is an ordinary `tool_result` reusing the original id. It can itself be `running`, which turns it into a progress update.

## The minimal exchange, message by message

Here is the documented shape of a run where Claude asks for tests, your app starts them, and the result arrives later. It uses the `anthropic` Python SDK with plain dicts, so the new `status` field passes through even on SDK versions whose type hints predate it.

```python
# anthropic Python SDK, Messages API, anthropic-version 2026-10-21
# Model: claude-opus-5-5 (any model with capabilities.async_tools.supported == true)
import anthropic

client = anthropic.Anthropic()

TOOLS = [
    {
        "name": "run_tests",
        "description": "Run the test suite of one package. A run takes minutes.",
        "input_schema": {
            "type": "object",
            "properties": {"package": {"type": "string"}},
            "required": ["package"],
        },
    },
    {"type": "wait_20261101", "name": "wait", "max_wait_seconds": 600},
]

messages = [
    {"role": "user", "content": "Run the tests of the api package and tell me what failed."},
    # Response 1: Claude calls run_tests
    {"role": "assistant", "content": [
        {"type": "tool_use", "id": "toolu_01", "name": "run_tests", "input": {"package": "api"}},
    ]},
    # Sent at once: the call is running
    {"role": "user", "content": [
        {"type": "tool_result", "tool_use_id": "toolu_01",
         "content": "Started job 12. The tests are still running.", "status": "running"},
    ]},
    # Response 2: Claude has nothing else to do, so it waits
    {"role": "assistant", "content": [
        {"type": "text", "text": "The tests are running."},
        {"type": "tool_use", "id": "toolu_02", "name": "wait", "input": {}},
    ]},
    # Sent when job 12 finished: the answer to wait plus the late result
    {"role": "user", "content": [
        {"type": "tool_result", "tool_use_id": "toolu_02", "content": "A result arrived."},
        {"type": "tool_result", "tool_use_id": "toolu_01",
         "content": "227 passed, 1 failed: test_login"},
    ]},
]

response = client.messages.create(
    model="claude-opus-5-5", max_tokens=1024, tools=TOOLS, messages=messages,
)
print([b.text for b in response.content if b.type == "text"])
```

Three rules hide in that last `user` message:

- **Tool results come first.** All `tool_result` blocks must precede any text in the message, in any order among themselves. Breaking this returns ``tool_result` blocks must come before other content``.
- **A Claude response must sit between two results for the same call.** The API merges consecutive `user` messages, so sending the running result and the final result back to back counts as two results at once: `each tool_use must have a single result`.
- **The original call has to stay in `messages`.** If you trimmed history and the `toolu_01` block is gone, the late result fails with ``unexpected `tool_use_id` found in `tool_result` blocks``.

Keep the first running result short and factual. The docs warn that content which reads like an outcome can make Claude treat the call as finished. "Started job 12" is good. "Tests look healthy so far" is not.

## What to answer when Claude calls wait

Claude can call `wait` in any response, even when nothing is running, and you must always answer it with a plain `tool_result` (no `status`; it cannot itself be a running result). Anthropic recommends three fixed strings, and using them verbatim keeps the model's behavior predictable:

| Situation when you answer | `content` |
|---|---|
| The message carries a late result (running or final) | `A result arrived.` |
| No late result yet, but a call is still running | `No news. The wait ended after {seconds} seconds.` |
| No late result and no call is running | `No call is running.` |

`{seconds}` is how many whole seconds you actually held the call, `0` if you answered at once. Two more rules from the docs: do not hold a wait when no call is running, and do not hold it if the same response also called another tool. Answer the other calls first.

## A loop that actually runs jobs in the background

The static transcript above shows the wire format. A real application needs a loop that starts jobs, tracks which calls are open, holds `wait` calls on a timer, and stops holding when the user types something. Here is a compact version built on `concurrent.futures`. The SDK's tool runner helper does not support async tools, so this drives the Messages API directly.

```python
# anthropic Python SDK, Messages API, model claude-opus-5-5
# Written against the async tools docs (2026-12-15). Not executed against the live API.
import subprocess, time
from concurrent.futures import ThreadPoolExecutor, wait as wait_futures, FIRST_COMPLETED
import anthropic

client = anthropic.Anthropic()
pool = ThreadPoolExecutor(max_workers=4)
running: dict[str, tuple[str, object]] = {}   # tool_use_id -> (job_id, Future)
job_counter = 0
MAX_WAIT = 600

def run_tests(package: str) -> str:
    proc = subprocess.run(["pytest", "-q", f"packages/{package}"],
                          capture_output=True, text=True)
    return proc.stdout[-4000:]           # keep the result small

def start_job(block) -> dict:
    global job_counter
    job_counter += 1
    job_id = f"job {job_counter}"
    fut = pool.submit(run_tests, block.input["package"])
    running[block.id] = (job_id, fut)
    return {"type": "tool_result", "tool_use_id": block.id,
            "content": f"Started {job_id}. The tests are still running.",
            "status": "running"}

def collect_late_results() -> list[dict]:
    out = []
    for tool_use_id, (job_id, fut) in list(running.items()):
        if fut.done():
            del running[tool_use_id]
            try:
                out.append({"type": "tool_result", "tool_use_id": tool_use_id,
                            "content": f"{job_id}: {fut.result()}"})
            except Exception as exc:
                out.append({"type": "tool_result", "tool_use_id": tool_use_id,
                            "content": f"{job_id} failed: {exc}", "status": "failed"})
    return out

def answer_wait(block) -> list[dict]:
    if not running:
        return [{"type": "tool_result", "tool_use_id": block.id,
                 "content": "No call is running."}]
    limit = min(block.input.get("timeout_seconds", MAX_WAIT), MAX_WAIT)
    started = time.monotonic()
    wait_futures([f for _, f in running.values()], timeout=limit,
                 return_when=FIRST_COMPLETED)
    late = collect_late_results()
    if late:
        return [{"type": "tool_result", "tool_use_id": block.id,
                 "content": "A result arrived."}, *late]
    held = int(time.monotonic() - started)
    return [{"type": "tool_result", "tool_use_id": block.id,
             "content": f"No news. The wait ended after {held} seconds."}]

messages = [{"role": "user", "content": "Run the api and billing tests, then summarize failures."}]
while True:
    resp = client.messages.create(model="claude-opus-5-5", max_tokens=2048,
                                  tools=TOOLS, messages=messages)
    messages.append({"role": "assistant", "content": resp.content})
    calls = [b for b in resp.content if b.type == "tool_use"]
    if not calls:
        late = collect_late_results()
        if late or running:
            # Claude ended its turn while work is still open: hold until something lands
            if not late:
                wait_futures([f for _, f in running.values()], return_when=FIRST_COMPLETED)
                late = collect_late_results()
            messages.append({"role": "user", "content": late})
            continue
        break
    results = [start_job(b) for b in calls if b.name == "run_tests"]
    wait_calls = [b for b in calls if b.name == "wait"]
    for b in wait_calls:
        # Do not hold the wait if the same response started other work
        if results:
            results.append({"type": "tool_result", "tool_use_id": b.id,
                            "content": "No news. The wait ended after 0 seconds."})
        else:
            results.extend(answer_wait(b))
    if not wait_calls:
        results.extend(collect_late_results())
    messages.append({"role": "user", "content": results})

print(resp.content[-1].text)
```

Notice the `end_turn` branch. Claude may finish a response with no tool call at all ("Both suites are running, I will report back") while jobs are still open. The docs call this out: a loop that stops at `end_turn` never sends the late result. After a response that ended the turn, the late result can be the entire next `user` message, with no wait answer attached.

Two parallel `run_tests` calls in one response are answered in one `user` message, each with its own running result, exactly like ordinary parallel tool use.

## Progress updates and user messages during a hold

A late result with `"status": "running"` is a progress update. It keeps the call open and lets Claude relay something useful:

```json
{ "type": "tool_result", "tool_use_id": "toolu_01",
  "content": "Job 12: 120 of 228 tests done so far. FAILED test_login",
  "status": "running" }
```

If the user types while you are holding a `wait`, stop holding, answer the wait (with `A result arrived.` if you have late results, otherwise the "No news" string), put the late results next, and the user's text **last**. When a call is still running, Anthropic suggests appending this sentence to the wait answer's `content`, after a space, so Claude replies to the person instead of waiting again:

```text
If a message from the user follows that you have not answered and it needs a tool call, make that call now. Otherwise write your reply in a response with no call, even if you can only say that the work is still running. Do not call wait in that response.
```

## Giving up on a call that never finishes

The API keeps no connection open, measures no timeout and does not report which calls are running. It reads a call's state only from the conversation. If your job hangs, the conversation still says `running` forever, and a resumed session may have Claude waiting for a result that will never come.

End it yourself with a `failed` result. The docs recommend starting with the job id and ending with a fixed sentence:

```json
{ "type": "tool_result", "tool_use_id": "toolu_01", "status": "failed",
  "content": "job 12: This tool call was stopped before it finished. Its outcome is unknown." }
```

That only updates the conversation. Kill the actual process in your own code, or it keeps running and may side-effect after Claude has moved on. This matters most for tools with real-world effects (a deploy, a payment): Anthropic's guidance on handling async output safely is worth reading before you make such a tool async.

Once a call has ended, sending another result for it returns `was sent after the call ended`.

## The 400s you will hit first

All of these come back as `400 invalid_request_error` before Claude is called, with a path such as `messages.2.content.0:` in front:

- `a request with a running or late result needs an entry for the wait tool`: you sent a running or late result but dropped `wait_20261101` from `tools`. Keep it on every request that sends `tools`.
- `Tool names must be unique`: you already have a custom tool named `wait`. A custom `wait` does not count as the wait tool; rename yours.
- `does not support async tools`: the model lacks the capability. Check `capabilities.async_tools.supported` from the [Models API](https://platform.claude.com/docs/en/models/overview) instead of hard-coding a list. Even with `supported: true`, an organization with HIPAA readiness enabled is rejected with `not available for HIPAA-configured organizations`.
- `...only when the call's tool is a custom tool that the request defines`: server tools, the MCP connector and calls made by programmatic tool calling cannot be async. For the last one, set `allowed_callers: ["direct"]` on the tool.
- `` `status` and `is_error` cannot be sent together ``: pick one.
- `uses async tools, which that model does not support`: a model in your `fallbacks` list lacks the capability.

## Batches, caching and other features

- **Message Batches:** not supported. A batch request with the wait tool or any `status` field ends with an `errored` result rather than a 400, so it is easy to miss in batch output.
- **Prompt caching:** works, but declare `wait` on the very first request. Adding a tool later changes the `tools` prefix and invalidates the cache, the same trap covered in [adding a tool mid-conversation without breaking the Claude prompt cache](/2026/11/add-a-tool-mid-conversation-without-breaking-the-claude-prompt-cache/). A wait that outlasts the cache lifetime also costs you the cache; the docs suggest resending the previous request with `max_tokens: 0` before it expires to keep it warm.
- **Token cost:** the API adds a short note of its own to running and late results, which counts toward input tokens, and a short system-prompt paragraph when `wait` is declared (context window, not billed input).
- **Compaction:** threshold compaction (`compact_20260112`) works; on-demand `compaction` with a running or late result in the request does not.
- **Structured outputs:** Claude can end its turn while a call is still running, so a JSON response is not always the final answer.
- **Managed Agents:** async tools are in beta there behind `managed-agents-2026-04-01`, enabled per session with `"async_tools": {"type": "enabled"}`. The agent then calls tools from short scripts that Anthropic's servers run, which is a different model from the Messages API loop above. If you already manage agents as code, see [managing Claude Managed Agents skills and memory stores with ant apply](/2026/11/how-to-manage-claude-managed-agents-skills-and-memory-stores-as-code-with-ant-apply/).

## When not to bother

If your tool reliably answers in under 30 seconds, a synchronous result is simpler and costs one fewer round trip. Async tools pay off when the work takes minutes, when Claude can do something useful in the meantime (start a second job, explain what it is checking), or when a user is watching and deserves a status line. They also replace homegrown `start_job` / `check_job` tool pairs, which burn a turn per poll and invite the "it said started, so it must be done" failure.

## Related

- The basics of the tool-use contract, and the schema mismatch errors that still apply to async calls: [fix "Tool call arguments did not match schema" in Anthropic tool use](/2026/05/fix-tool-call-arguments-did-not-match-schema-in-anthropic-tool-use/).
- Long waits make cache economics visible: [add prompt caching to an Anthropic SDK app and measure the hit rate](/2026/04/how-to-add-prompt-caching-to-an-anthropic-sdk-app-and-measure-the-hit-rate/).
- A different way a tool loop stalls: [fix "Claude reached its tool use limit for this turn"](/2026/05/fix-claude-reached-its-tool-use-limit-for-this-turn/).
- Another Managed Agents tool edge case: [fix the Managed Agents web_fetch "URL not in prior context" error](/2026/12/fix-managed-agents-web-fetch-url-not-in-prior-context/).

## Sources

- [Async tools overview](https://platform.claude.com/docs/en/agents-and-tools/tool-use/async-tools)
- [Make tool calls async](https://platform.claude.com/docs/en/agents-and-tools/tool-use/make-tool-calls-async)
- [Manage async tool calls](https://platform.claude.com/docs/en/agents-and-tools/tool-use/manage-async-tool-calls)
- [Async tool errors](https://platform.claude.com/docs/en/agents-and-tools/tool-use/async-tool-errors)
- [Async tools with other features](https://platform.claude.com/docs/en/agents-and-tools/tool-use/async-tools-with-other-features)
- [Async tools in Claude Managed Agents](https://platform.claude.com/docs/en/managed-agents/async-tools)
- [Models overview: `capabilities.async_tools`](https://platform.claude.com/docs/en/models/overview)
