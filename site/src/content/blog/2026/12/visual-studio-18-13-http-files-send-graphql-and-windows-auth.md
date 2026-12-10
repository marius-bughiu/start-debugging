---
title: "Visual Studio 18.13 .http files send GraphQL, Windows auth, and chain JSON arrays"
description: "The Visual Studio 2026 December update (18.13.0, December 8, 2026) teaches the built-in HTTP file editor inline GraphQL, opt-in Negotiate/NTLM, root-array and [*] response chaining, escaped placeholders, and silent acceptance of untrusted HTTPS certificates."
pubDate: 2026-12-10
tags:
  - "visual-studio"
  - "http-files"
  - "aspnet-core"
  - "graphql"
  - "dotnet"
---

Visual Studio 2026 version 18.13.0 shipped on December 8, 2026, and the longest section of its [release notes](https://learn.microsoft.com/en-us/visualstudio/releases/2026/release-notes) is not about Copilot. It is about the built-in `.http` file editor, which closes most of the gaps that pushed ASP.NET Core developers back to Postman or a REST Client extension. A week after [18.12 reworked extension payloads](/2026/12/visual-studio-18-12-one-marketplace-entry-many-sdk-payloads-for-extensions/), here is what changed for the file most Web API templates already put in your project.

## GraphQL without hand-building the JSON envelope

Until now, a GraphQL call from an `.http` file meant writing `{"query": "..."}` by hand and escaping every newline. In 18.13 you add a marker header and write the query as-is. Variables go after a blank line, and normal HTTP-file variables resolve before the payload is serialized:

```http
@bookId=42

POST https://localhost:5001/graphql
Content-Type: application/json
X-Request-Type: graphql

query Book($id: ID!) {
  book(id: $id) {
    title
  }
}

{
  "id": "{{bookId}}"
}
```

Visual Studio strips the `X-Request-Type` header before sending and fills in the operation name for a leading named query. The scope is deliberately narrow: no schema-aware IntelliSense, no query bodies loaded from external files, and no subscriptions.

## Windows authentication per request

Intranet APIs behind IIS or Kestrel with Negotiate were another reason to leave the editor. Now a bare header opts a single request in:

```http
GET https://intranet.example.com/api/me
Authorization: Negotiate
```

`Authorization: NTLM` works the same way. The guard rails are strict: HTTPS is required outside loopback, credentials are bound to the resolved origin, redirects are not followed, proxies are bypassed, and URLs with user info or an explicit `Host` override are rejected. Requests without the header behave exactly as before.

## Chaining from arrays and escaping placeholders

Named-request chaining gained root-array indexes and `[*]` projections. For a response of `[{"ID":11},{"ID":22}]`, `{{prepareData.response.body.$[0].ID}}` resolves to `11`, while `{{allBatches.response.body.$.batches[*].batch_id}}` injects a JSON array of every match. Projections keep the original JSON types and always return an array, even for zero or one hit. Filters and quoted-property selectors are still unsupported.

When the payload itself needs a literal mustache placeholder, for example an email template, prefix it with a backslash:

```http
POST https://localhost:5001/templates
Content-Type: application/json

{
  "Text": "Hello, \{{name}}!"
}
```

The server receives `Hello, {{name}}!` even if a variable called `name` exists.

## Smaller fixes that remove friction

- URLs can contain spaces and Unicode; the file keeps the readable form and the request goes out encoded.
- Nested variables such as `@email={{user}}{{postfix}}@example.com` resolve even when `postfix` is a dynamic expression, and hovering shows values without sending anything.
- Saving a change in **Manage User Secrets** applies on the next **Send Request**, no reopen needed. `{{$dotenv API_TOKEN}}` references refresh the same way.
- gzip and deflate responses are decoded automatically (100 MiB limit after decoding); Brotli gets an explicit diagnostic instead of garbage.
- Endpoints Explorer now generates `@Example_project_HostAddress` for a project named `Example-project`, instead of an invalid variable name.

## The one change to think about

`.http` and `.rest` requests now accept self-signed, expired, and hostname-mismatched certificates automatically, with no setting to turn that off. It makes testing a dev-cert or staging endpoint painless, but the editor no longer verifies who it is talking to, and that includes Windows-authenticated requests. Traffic is still encrypted, so the risk is sending a bearer token or your Windows identity to the wrong host. Keep secrets in `.http` files pointed at endpoints you control, and remember the change is limited to this editor: certificate validation elsewhere in Visual Studio and in your app is unchanged.
