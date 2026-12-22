---
title: "How to Sign In to an MCP Server That Allows Only One OAuth Redirect Port with Claude Code --callback-port"
description: "Claude Code picks a random localhost port for MCP OAuth, so providers that exact-match the redirect URI reject the sign-in. Register http://localhost:PORT/callback, pin it with --callback-port or oauth.callbackPort, and know when you also need --client-id. Includes tested failure output, the port-in-use error, and the Asana and Slack configs."
pubDate: 2026-12-22
template: "how-to"
tags:
  - "claude-code"
  - "mcp"
  - "ai-agents"
  - "oauth"
  - "authentication"
---

**Short answer:** register `http://localhost:8080/callback` as the redirect URI in the provider's OAuth app, then add the server with the same port: `claude mcp add --transport http --client-id <id> --callback-port 8080 my-server https://mcp.example.com/mcp`. Add `--client-secret` if the app has a secret, and run `claude mcp login my-server`. Without `--callback-port`, Claude Code listens on a random free port, so the redirect URI changes on every sign-in and an exact-match provider refuses it. If the server is already configured, remove it first, because `claude mcp add` will not update an existing entry. The behavior below was checked on Claude Code 2.1.337 on macOS against a local mock OAuth server. The flags and keys match the [current MCP docs](https://code.claude.com/docs/en/mcp), and the latest npm release on 2026-12-22 is 2.1.355.

## Why the redirect port changes on every sign-in

When you sign in to a remote MCP server, Claude Code starts a small HTTP listener on your machine and tells the authorization server to send the browser back to it. The address always has the same shape:

```text
http://localhost:<port>/callback
```

The host and the path are fixed. The port is not: the docs say Claude Code picks a random available port by default. Nine test runs of `claude mcp login` against the mock server without a fixed port produced nine different ones, from 50313 to 63156.

That design follows [RFC 8252](https://datatracker.ietf.org/doc/html/rfc8252#section-7.3), the best-practice document for OAuth in native apps. Section 7.3 says the authorization server must allow any port at request time for loopback redirects. There is a catch, though. That rule is written for the IP literals `127.0.0.1` and `[::1]`. Section 8.3 says `localhost` works in a similar way but is not recommended. A provider that ignores the port for `127.0.0.1` can still exact-match `localhost`, and some providers exact-match everything.

So whether you need a fixed port depends on the provider:

| Provider behavior | Need `--callback-port`? |
|---|---|
| Ignores the port on `localhost` redirects | No |
| Supports Dynamic Client Registration (DCR) and accepts any loopback redirect | No, each sign-in registers its current port |
| Supports DCR but allows only certain redirect URIs | Yes |
| Requires an app you register by hand, exact-match redirect | Yes, plus `--client-id` |

Microsoft Entra ID is in the first group. Its [redirect URI documentation](https://learn.microsoft.com/en-us/entra/identity-platform/reply-url) says the port is ignored when matching a `localhost` URI, while the path still counts. Register `http://localhost/callback`, not `http://localhost`. Asana's V2 MCP server is in the last group.

## How the failure looks

The symptom depends on which step rejects the redirect. Knowing the step tells you which flag is missing.

**Rejected during registration.** The server supports DCR but refuses the random port before a browser opens. Against a mock server that accepts only `http://localhost:8765/callback`, Claude Code 2.1.337 printed:

```text
Starting authentication for "acme"…
Couldn't complete authentication for "acme": SDK auth failed: Dynamic Client Registration rejected (HTTP 400): {"error":"invalid_redirect_uri","error_description":"redirect_uri not allowed"}
```

The part after `HTTP 400` comes from the provider, so your wording will differ. Here `--callback-port` alone is enough.

**Rejected at the authorize page.** You configured a client ID but no port. The browser opens and the provider shows its own error, usually something like "redirect_uri mismatch" or "Invalid redirect_uri". Claude Code learns nothing about it. The terminal just stays on this:

```text
Waiting for authorization… (^C to cancel)
Or paste the redirect URL here:
```

Look at the `redirect_uri` parameter in the authorization URL that Claude Code prints. In the test run it was `http%3A%2F%2Flocalhost%3A61595%2Fcallback`, while the registered app allowed port 8765. If the port in that parameter is not the one you registered, you have found the problem.

## Step 1: Register the exact redirect URI

In the provider's developer console, create an OAuth app (or edit the existing one) and add this redirect URI:

```text
http://localhost:8080/callback
```

An exact-match provider compares the whole string, so check four things:

- The scheme is `http`, not `https`. The local listener does not serve TLS.
- The host is `localhost`, not `127.0.0.1`.
- The port is the number you will pass to `--callback-port`.
- The path is `/callback`, with no trailing slash.

Any port from 1 to 65535 passes validation. Pick one above 1023 that your dev servers do not use. The examples use 8080 because the docs do, but it is also a popular port for local web servers. If you are free to choose, something like 8765 will collide less often.

## Step 2: Add the server with the matching port

If you already added the server, remove the entry first. Running `claude mcp add` again with the same name fails with `MCP server acme already exists in local config`.

```bash
# Claude Code 2.1.337
claude mcp remove my-server
```

Then choose the command that fits your provider.

**The provider registers clients automatically (DCR) but restricts the port:**

```bash
# Claude Code 2.1.337: fixed port, client registered automatically
claude mcp add --transport http --callback-port 8080 my-server https://mcp.example.com/mcp
```

**You registered a public client, with no secret:**

```bash
# Claude Code 2.1.337: pre-registered public client
claude mcp add --transport http --client-id your-client-id --callback-port 8080 my-server https://mcp.example.com/mcp
```

**You registered a confidential client, with a secret:**

```bash
# Claude Code 2.1.337: prompts for the secret with masked input
claude mcp add --transport http --client-id your-client-id --client-secret --callback-port 8080 my-server https://mcp.example.com/mcp
```

`--client-secret` takes no value. It prompts you, or reads `MCP_CLIENT_SECRET` from the environment in a script. The secret goes to the macOS keychain or a credentials file, not into the MCP config. According to the docs it is read only when you add the server. Neither `/mcp` nor `claude mcp login` asks for it later, so rotating the secret means removing the server and adding it again.

## Step 3: Sign in and verify

```bash
# Claude Code 2.1.337
claude mcp get my-server
claude mcp login my-server
```

Before you sign in, `claude mcp get` should show both settings on its OAuth line:

```text
OAuth: client_id configured, callback_port 8080
```

If `callback_port` is missing, the flag did not reach the entry you are looking at. Check the `Scope` line in case the same name also exists in another scope. After that, `claude mcp login` opens the browser, or you can run `/mcp` inside a session and pick the server.

With a pre-registered client and `--callback-port 8765`, the mock server logged the same URI at both steps, the authorize request and the token exchange:

```json
{"authorize":"acme-cli","ru":"http://localhost:8765/callback","ok":true}
{"token":"http://localhost:8765/callback","ok":true}
```

Both have to match, because OAuth servers check the `redirect_uri` again when the code is exchanged. Claude Code then reported `Authenticated with "acme"`. The test used an isolated home directory without a keychain, so it covers the redirect and the code exchange, not whether the token persists between sessions.

## Sharing the port through .mcp.json

For a team, put the port in the project's `.mcp.json` so nobody has to remember the flag. Adding the server with `--scope project` writes this:

```json
{
  "mcpServers": {
    "my-server": {
      "type": "http",
      "url": "https://mcp.example.com/mcp",
      "oauth": {
        "clientId": "your-client-id",
        "callbackPort": 8080
      }
    }
  }
}
```

The key is `callbackPort` inside `oauth`, and it takes a number. A client ID is not a secret, so it can be committed. A client secret cannot, and it has no key here: each developer with a confidential client supplies it with `--client-secret` when adding the server. If you control the provider app, a public client avoids that step.

You can pass the same JSON on the command line:

```bash
# Claude Code 2.1.337
claude mcp add-json my-server '{"type":"http","url":"https://mcp.example.com/mcp","oauth":{"clientId":"your-client-id","callbackPort":8080}}'
```

## Two real configurations: Asana and Slack

**Asana.** The [V2 MCP server](https://developers.asana.com/docs/integrating-with-asanas-mcp-server) does not support DCR, so you create an "MCP app" in the developer console. [Asana's client page](https://developers.asana.com/docs/connecting-mcp-clients-to-asanas-v2-server) gives `http://localhost:8080/callback` as the redirect URL for Claude Code, along with this command:

```bash
# From Asana's docs, redirect URL http://localhost:8080/callback
claude mcp add --transport http --client-id YOUR_CLIENT_ID --client-secret --callback-port 8080 asana https://mcp.asana.com/v2/mcp
```

Asana also requires the app to be distributed to at least one workspace, so a correct redirect can still end in an error if you skip that.

**Slack.** Slack does not support DCR either, but its [Claude Code plugin](https://docs.slack.dev/ai/slack-mcp-server/connect-to-claude) ships with a registered client ID and `"callbackPort": 3118` in its `.mcp.json`. Install the plugin with `claude plugin install slack` and you have nothing to register. If the sign-in fails, check whether something else on your machine is using port 3118.

Neither sign-in was run for this post. Both configurations come from the vendors' pages.

## What goes wrong with a fixed port

**The port is taken.** A random port avoids conflicts, and a fixed one cannot. With another process on the port, the login stops before the browser opens:

```text
Couldn't complete authentication for "acme": OAuth callback port 8766 is already in use
```

The full message also prints the command to find the culprit, `lsof -ti:8766 -sTCP:LISTEN` on macOS. Claude Code does not fall back to another port, which is right, since the provider would reject it. Stop the other process, or change the port in both the provider app and the config. The listener only runs during sign-in, so you can restart your dev server afterwards.

**The port worked before without the flag.** The [2.1.341 changelog](https://code.claude.com/docs/en/changelog) says Claude Code changed how MCP sign-in picks its local port, and tells you to set `--callback-port` if your provider accepts only one. It does not explain the old or new selection logic. If a sign-in broke after updating past that version, pin the port rather than relying on the one that used to work.

**The provider sees `127.0.0.1`.** The docs note that v2.1.229 sent `http://127.0.0.1:PORT/callback`, which broke exact-match servers, and that v2.1.231 restored `localhost`. Run `claude --version` and upgrade if you are on 2.1.229.

**The provider insists on `127.0.0.1` or another path.** `--callback-port` controls only the port. A [request to make the host and path configurable](https://github.com/anthropics/claude-code/issues/66511) was closed as not planned after going stale in July 2026. The fix has to happen on the provider side, by registering the `localhost` form.

**Client ID Metadata Documents do not remove the problem.** When a server advertises support for them, Claude Code identifies itself with a URL instead of registering. That [metadata document](https://claude.ai/oauth/claude-code-client-metadata) lists `http://localhost/callback` and `http://127.0.0.1/callback`, both without a port. A server that ignores loopback ports accepts any port. A server that compares strings rejects every port, including a pinned one: with `--callback-port 8771`, the mock server received the metadata URL as the client ID and `http://localhost:8771/callback` as the redirect. This is what [Notion users hit in April 2026](https://github.com/anthropics/claude-code/issues/52961). In that case you need your own app and `--client-id`, or a fix from the provider.

**You passed the flag to a stdio server.** Claude Code adds the server but warns that `--callback-port` only works with HTTP/SSE servers and is ignored for stdio.

**You are on SSH.** The redirect goes to `localhost` on the machine with the browser, not the one running Claude Code. Connect with `ssh -t`, run `claude mcp login my-server --no-browser`, open the printed URL locally, and paste the full redirect URL from the address bar back into the prompt. The page itself will fail to load, and that is fine. The port still has to match the registration, because the provider checks it before redirecting.

**The run is headless.** `claude -p` has no `/mcp` panel and cannot run the OAuth flow. Sign in once with `claude mcp login` as the same user first.

## Related

- [Moving a stdio MCP server to remote OAuth with CIMD and a DCR fallback](/2026/09/migrate-a-stdio-mcp-server-to-remote-oauth-with-cimd-and-dcr-fallback/) covers the server side of the registration methods described here.
- [Fixing an MCP client that drops the `Authorization` header on a cross-origin redirect](/2026/09/fix-mcp-client-drops-authorization-header-on-cross-origin-redirect/) is the next thing to check if sign-in succeeds but requests still return 401.
- [Keeping headless Claude Code runs from stalling on permission prompts](/2026/11/how-to-keep-headless-claude-code-runs-from-stalling-on-permission-prompts/) helps once the server is authenticated and used from `claude -p`.
- [Keeping secrets out of Claude Code's settings files](/2026/11/how-to-keep-secrets-out-of-claude-code-settings-local-json/) applies to the client secret too.
- [Deny and ask rules on a single MCP tool parameter](/2026/12/claude-code-2-1-352-deny-and-ask-rules-on-one-mcp-tool-parameter/) narrows what the server can do after you connect it.

## Sources

- [Claude Code docs: MCP, including fixed callback ports and pre-configured OAuth credentials](https://code.claude.com/docs/en/mcp)
- [Claude Code changelog (2.1.341)](https://code.claude.com/docs/en/changelog)
- [RFC 8252, OAuth 2.0 for Native Apps, sections 7.3 and 8.3](https://datatracker.ietf.org/doc/html/rfc8252)
- [Microsoft Entra: redirect URI restrictions and localhost exceptions](https://learn.microsoft.com/en-us/entra/identity-platform/reply-url)
- [Asana: connecting MCP clients to the V2 server](https://developers.asana.com/docs/connecting-mcp-clients-to-asanas-v2-server)
- [Slack: connecting the Slack MCP server to Claude](https://docs.slack.dev/ai/slack-mcp-server/connect-to-claude)
- [anthropics/claude-code issue 66511](https://github.com/anthropics/claude-code/issues/66511) and [issue 52961](https://github.com/anthropics/claude-code/issues/52961)
