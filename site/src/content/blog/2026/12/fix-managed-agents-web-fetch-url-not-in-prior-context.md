---
title: "Fix: Claude Managed Agents web_fetch returns url_not_in_prior_context or url_not_allowed"
description: "url_not_in_prior_context means the URL was never in a user.message, web_search result or earlier fetched page: send it in a user.message. url_not_allowed means a domain list, the org's web fetch settings or limited networking allowed_hosts blocked the host."
pubDate: 2026-12-06
template: error-page
tags:
  - "errors"
  - "ai-agents"
  - "llm"
  - "claude-api"
  - "managed-agents"
  - "web-fetch"
---

If a `web_fetch` call in a Claude Managed Agents session (beta header `managed-agents-2026-04-01`, toolset `agent_toolset_20260401`) comes back with `url_not_in_prior_context`, the URL was never seen in the text of a `user.message`, a `web_search` result or a page `web_fetch` already returned. Send the URL in a `user.message` event. If it comes back with `url_not_allowed`, the host failed one of three filters: the tool's `allowed_domains` / `blocked_domains`, your organization's web fetch settings, or the environment's `limited` networking `allowed_hosts`. Fix whichever list excludes it.

## The error in context

Both errors arrive as an `agent.tool_result` event for the `web_fetch` call, with `is_error: true` and the error code in the content. The session does not fail: the agent sees the error, usually apologizes, and either tries a different URL or finishes the turn without the page. In the event stream it looks roughly like this:

```text
agent.tool_use     web_fetch  {"url": "https://status.example.com/api/v2/summary.json"}
agent.tool_result  is_error: true   ... url_not_in_prior_context ...

agent.tool_use     web_fetch  {"url": "https://docs.internal-wiki.io/runbooks/deploy"}
agent.tool_result  is_error: true   ... url_not_allowed ...
```

In a multiagent session you may also see a `url_not_allowed` whose text includes `no domain is permitted`. That one has a separate cause, covered below.

On the Messages API the same codes appear as a `web_fetch_tool_result` whose `content` is `{"type": "web_fetch_tool_result_error", "error_code": "url_not_in_prior_context"}`, returned with HTTP 200. The rules there are slightly looser, which is the first trap if you ported a working Messages API prototype to Managed Agents.

## Why this happens

`web_fetch` runs on Anthropic's servers, not in your sandbox, and it is built to stop a prompt-injected agent from exfiltrating data by encoding secrets into a URL it invents. So it applies two independent checks before fetching:

1. **Provenance.** Since the [October 7, 2026 release](https://platform.claude.com/docs/en/release-notes/overview), Managed Agents' `web_fetch` fetches only URLs that already appeared in the session: in the text of a user message, in a `web_search` result, or in a page `web_fetch` returned earlier. A URL that appears only in Claude's own output, the agent's system prompt, an attached document, or the output of a tool such as `bash`, `read` or an MCP tool does not count. That is `url_not_in_prior_context`.
2. **Policy.** The host must pass the per-tool domain list on the agent, the organization's web fetch allow or block list from the Console Capabilities page, and, in a cloud environment with `limited` networking, the environment's `allowed_hosts`. Any redirect target must pass the same checks. Failing any of them is `url_not_allowed`. On top of that, Anthropic refuses private addresses, URLs blocked by `robots.txt`, and URLs that appear to carry a credential you did not supply yourself, all with the same code.

The provenance rule is stricter than the [Messages API web fetch tool](https://platform.claude.com/docs/en/agents-and-tools/tool-use/web-fetch-tool#url-validation), where client-side tool results count as a source by default and `url_sources` lets you tune it. Managed Agents has no `url_sources` setting, and the output of its built-in tools never counts. A pattern that works on the Messages API, such as "run a script that prints the URL, then fetch it", fails in a session.

## Minimal repro

This agent's system prompt tells it which page to read. That looks reasonable, and it is exactly what the provenance check refuses:

```bash
# Claude Managed Agents beta (managed-agents-2026-04-01), anthropic-version 2026-10-21
curl -fsSL https://api.anthropic.com/v1/agents \
  -H "x-api-key: $ANTHROPIC_API_KEY" \
  -H "anthropic-version: 2026-10-21" \
  -H "anthropic-beta: managed-agents-2026-04-01" \
  -H "content-type: application/json" \
  -d '{
    "name": "Status Checker",
    "model": "claude-opus-5-5",
    "system": "Fetch https://status.example.com/api/v2/summary.json and report any degraded component.",
    "tools": [{"type": "agent_toolset_20260401"}]
  }'
```

Start a session with a user message that does not repeat the URL ("Check the status page"), and the first `web_fetch` returns `url_not_in_prior_context`. The same happens if the agent runs `cat urls.txt` in `bash` and tries to fetch what it printed, or if an MCP tool returns the link.

For `url_not_allowed`, give the same agent an environment with `limited` networking that does not list the host:

```bash
# Managed Agents beta (managed-agents-2026-04-01)
curl -fsS https://api.anthropic.com/v1/environments \
  -H "x-api-key: $ANTHROPIC_API_KEY" \
  -H "anthropic-version: 2026-10-21" \
  -H "anthropic-beta: managed-agents-2026-04-01" \
  -H "content-type: application/json" \
  -d '{
    "name": "locked-down",
    "config": {
      "type": "cloud",
      "networking": {"type": "limited", "allowed_hosts": ["api.github.com"]}
    }
  }'
```

Now even a URL pasted into the user message fails, because `status.example.com` is not in `allowed_hosts`. Note that `allow_package_managers` and `allow_mcp_servers` add no hosts for the web tools, and a `limited` environment with an empty `allowed_hosts` makes every `web_fetch` fail.

These examples follow the request shapes in the Anthropic docs. They were not run against a live Managed Agents organization for this post.

## Fix url_not_in_prior_context: put the URL in a user.message

The documented fix is to send the URL in the text of a `user.message` event. You can do it when you create the session, through `initial_events`:

```bash
# Managed Agents beta (managed-agents-2026-04-01)
curl -fsSL https://api.anthropic.com/v1/sessions \
  -H "x-api-key: $ANTHROPIC_API_KEY" \
  -H "anthropic-version: 2026-10-21" \
  -H "anthropic-beta: managed-agents-2026-04-01" \
  -H "content-type: application/json" \
  -d '{
    "agent": "'"$AGENT_ID"'",
    "environment_id": "'"$ENVIRONMENT_ID"'",
    "initial_events": [
      {
        "type": "user.message",
        "content": [{
          "type": "text",
          "text": "Check https://status.example.com/api/v2/summary.json and report any degraded component."
        }]
      }
    ]
  }'
```

Or mid-session, on an idle session, by posting to the events endpoint:

```bash
# Managed Agents beta (managed-agents-2026-04-01)
curl --fail-with-body -sS "https://api.anthropic.com/v1/sessions/$SESSION_ID/events?beta=true" \
  -H "x-api-key: $ANTHROPIC_API_KEY" \
  -H "anthropic-version: 2026-10-21" \
  -H "anthropic-beta: managed-agents-2026-04-01" \
  -H "content-type: application/json" \
  -d '{
    "events": [{
      "type": "user.message",
      "content": [{"type": "text", "text": "You may fetch https://status.example.com/api/v2/summary.json"}]
    }]
  }'
```

A few rules make this work reliably:

- **Use the exact URL, including path and query.** The check is on the URL that appeared, not on the domain. Sending `https://status.example.com` does not make `https://status.example.com/api/v2/summary.json` fetchable. If the agent needs to walk a site, start it on a page whose links lead where it needs to go: links inside a page `web_fetch` returned are valid sources for the next call.
- **Moving the URL out of the system prompt is the fix, not a workaround.** If the URLs are static configuration, keep them in your orchestrator and render them into the first `user.message`. The system prompt can still describe what to do with them.
- **Let `web_search` discover URLs when you do not know them up front.** Search results count as prior context, so "search for the current changelog, then fetch it" works where "guess the changelog URL" does not.
- **Do not route URLs through `bash`, `read`, MCP tools or attached files.** None of those count in Managed Agents. If an MCP tool returns a link the agent must read, your orchestrator can watch for it and relay it as a `user.message`, which makes you the one who vouches for it. Only do that for URLs you would be comfortable fetching yourself, since this is exactly the path the rule exists to guard.

To catch the failure programmatically, list the tool events and filter for errors:

```bash
# Managed Agents beta (managed-agents-2026-04-01), jq 1.7
curl --fail-with-body -sS \
  "https://api.anthropic.com/v1/sessions/$SESSION_ID/events?beta=true&types[]=agent.tool_use&types[]=agent.tool_result" \
  -H "x-api-key: $ANTHROPIC_API_KEY" \
  -H "anthropic-version: 2026-10-21" \
  -H "anthropic-beta: managed-agents-2026-04-01" \
  | jq -c '.data[] | select(.type == "agent.tool_result" and .is_error == true)
           | select(tostring | test("url_not_in_prior_context|url_not_allowed"))'
```

Matching on the serialized event rather than a specific field path keeps the filter working whether the code sits in a text block or a structured field, since the docs only promise that the content "names the error code".

## Fix url_not_allowed: find the list that excludes the host

Work through the three filters in this order, because they are cheapest to check in this order.

### 1. The tool's allowed_domains or blocked_domains

Look at the `web_fetch` entry in the agent's `agent_toolset_20260401` configs:

```json
{
  "type": "agent_toolset_20260401",
  "configs": [
    {
      "type": "web_fetch",
      "name": "web_fetch",
      "allowed_domains": ["example.com", "docs.python.org"],
      "max_content_tokens": 50000
    }
  ]
}
```

A domain in these lists matches that host and all of its subdomains, case-insensitively. `example.com` covers `status.example.com`. The reverse is not true: `docs.example.com` does not cover `example.com` or `api.example.com`, and `www.example.com` does not cover `example.com`. Wildcards, schemes, ports, IP addresses and paths are rejected for `web_fetch` entries at create time with a 400, so if the agent was accepted, the list format is fine and the host simply is not in it.

To change it on a running session without recreating the agent, update the session's tools while it is idle; the new lists apply from the next turn. Update the agent too, or the next session starts with the old list.

### 2. The organization's web fetch settings

Since October 20, 2026, the Console Capabilities page settings for web fetch apply inside Managed Agents sessions. A URL must pass the organization's list and the agent's list. If an admin turned web fetch off entirely, every call returns an error result while the session keeps running. Because this lives outside your agent definition, it is the usual cause when the agent's list clearly allows the host and the environment is `unrestricted`. Ask whoever administers the organization; you cannot override it from the API.

### 3. The environment's allowed_hosts under limited networking

With `"networking": {"type": "limited"}`, `allowed_hosts` also gates `web_fetch` and `web_search`, and its matching is different from the tool lists. An `allowed_hosts` entry matches one exact host unless it starts with `*.`:

```json
{
  "networking": {
    "type": "limited",
    "allowed_hosts": ["status.example.com", "*.example.com"]
  }
}
```

Here `status.example.com` is matched exactly and `*.example.com` covers every subdomain, but neither covers the bare `example.com`. Adding a host here also opens it to the sandbox, so `curl` in `bash` can reach it as well. If you want the web tools to reach a host but not the sandbox, there is no split setting; use an agent-level `allowed_domains` to narrow the tools further instead.

The two matching styles collide at session creation: with `limited` networking, a session create or update fails with a 400 if an enabled web tool's `allowed_domains` contains an entry not within `allowed_hosts`. `["example.com"]` in `allowed_domains` against `["example.com"]` in `allowed_hosts` passes, but a fetch of `docs.example.com` will still fail at the environment layer. Add `*.example.com` to `allowed_hosts` if the subdomains matter.

`unrestricted` environments and self-hosted environments do not limit the web tools at all, so if you are on either, skip this step.

### 4. Anthropic-side refusals

If all three lists allow the host, the remaining causes are on Anthropic's side: the URL points at a private or local address, `robots.txt` disallows Anthropic's crawler, or the URL appears to contain a credential (an API key in the query string, for example) that you did not put in the system prompt or a user message. A credential that appears only in a tool result does not count. For credentialed endpoints, keep the secret out of the agent entirely and call the endpoint from a custom tool or from the sandbox with a [credential gateway](/2026/09/keep-api-keys-out-of-agent-context-with-a-credential-gateway/) instead.

## Gotchas and lookalikes

- **"no domain is permitted" in a multiagent session.** When a session's agent and a listed subagent both set `allowed_domains`, the effective list is their intersection. If they share no domain, the tool stays available but every call returns `url_not_allowed` with `no domain is permitted`. Keep each subagent's `allowed_domains` inside the coordinator's.
- **The tool works in the Messages API but not in a session.** Different provenance rules (client tool results count on the Messages API), different domain-list limits (64 per list, ASCII only, no paths for `web_fetch` in Managed Agents), and no `max_uses` or `citations` on the toolset.
- **`session.error` instead of a tool error.** If a domain setting that was accepted earlier becomes invalid by the time the session first initializes the tool, the session emits `session.error` and goes idle without retrying. Fix the setting, update the session's tools, then send a new `user.message`.
- **Outcome graders never fetch.** The grader in outcome-driven sessions runs without `web_search` and `web_fetch`, whatever the agent config says.
- **Amazon Bedrock.** Managed Agents on Bedrock (beta since December 1, 2026) does not offer `web_fetch` or `web_search` at all, so there is nothing to fix there; give the agent a custom tool or sandbox network access instead.
- **`url_not_accessible` is not this.** That code means the fetch happened and the origin returned an HTTP error. Check the URL in a browser before touching any allow list.
- **A tool-use cap is not this either.** If the agent stops calling tools altogether, you are looking at a different limit; see [the tool-use limit fix](/2026/05/fix-claude-reached-its-tool-use-limit-for-this-turn/).

## Related

- If you define agents in files, the domain lists and toolset configs above fit straight into [managing Managed Agents as code with ant apply](/2026/11/how-to-manage-claude-managed-agents-skills-and-memory-stores-as-code-with-ant-apply/).
- The provenance rule is a narrow form of the taint tracking described in [information flow control for blocking prompt injection in agents](/2026/09/information-flow-control-to-block-prompt-injection-in-agents/).
- To get notified about session events without polling, see [subscribing to Claude API organization webhooks](/2026/11/how-to-subscribe-to-claude-api-organization-webhooks/).
- For the credential side of the same exfiltration problem, see [keeping API keys out of an agent's context](/2026/09/keep-api-keys-out-of-agent-context-with-a-credential-gateway/).

## Sources

- [Claude API release notes](https://platform.claude.com/docs/en/release-notes/overview): October 7, 2026 (prior-context rule, `allowed_hosts` for web tools) and October 20, 2026 (organization web fetch settings).
- [Restrict web search and web fetch domains (Managed Agents)](https://platform.claude.com/docs/en/managed-agents/tools-web-restrictions)
- [Environments: Networking (Managed Agents)](https://platform.claude.com/docs/en/managed-agents/environments#networking)
- [Managed Agents tools](https://platform.claude.com/docs/en/managed-agents/tools)
- [Events and streaming (Managed Agents)](https://platform.claude.com/docs/en/managed-agents/events-and-streaming)
- [Web fetch tool: errors and URL validation (Messages API)](https://platform.claude.com/docs/en/agents-and-tools/tool-use/web-fetch-tool#url-validation)
