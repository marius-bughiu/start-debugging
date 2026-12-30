# Agents topic queue

Source of high-intent topics for `content-strategy/agents-prompt.md` (the AI coding agents / LLMs / MCP / automation lane). When a topic is picked up, the agents lane appends `→ slug: YYYY/MM/<slug>` to that line so it is not re-picked.

**Target depth**: 1500-2500 words per post.
**Target intent**: solve a real search query (error fix, comparison, migration, how-to) in the coding-agents / LLM / MCP space.
**Refill rule**: never let this file drop below **30 unconsumed items**. Weekly top-up task (`start-debugging-agents-refill`) pulls from Anthropic News, OpenAI Blog, Cursor/Aider/Copilot changelogs, and the relevant subreddits.

**Language-agnostic**: items do NOT have to tie to .NET. Claude Code, Cursor, Aider, MCP servers in TypeScript or Python are all fair game.

---

## How-to

- How to build a custom MCP server in TypeScript that wraps a CLI → slug: 2026/04/how-to-build-an-mcp-server-in-typescript-that-wraps-a-cli
- How to build a custom MCP server in Python with the official SDK → slug: 2026/04/how-to-build-a-custom-mcp-server-in-python-with-the-official-sdk
- How to build a custom MCP server in C# on .NET 11 → slug: 2026/04/how-to-build-a-custom-mcp-server-in-csharp-on-net-11
- How to schedule a recurring Claude Code task that triages GitHub issues → slug: 2026/04/how-to-schedule-a-recurring-claude-code-task-that-triages-github-issues
- How to write a CLAUDE.md that actually changes model behaviour → slug: 2026/04/how-to-write-a-claude-md-that-actually-changes-model-behaviour
- How to add prompt caching to an Anthropic SDK app and measure the hit rate → slug: 2026/04/how-to-add-prompt-caching-to-an-anthropic-sdk-app-and-measure-the-hit-rate
- How to call the Claude API from a .NET 11 minimal API with streaming → slug: 2026/04/how-to-call-the-claude-api-from-a-net-11-minimal-api-with-streaming
- How to run Claude Code in a GitHub Action for autonomous PR review → slug: 2026/05/how-to-run-claude-code-in-a-github-action-for-autonomous-pr-review
- How to migrate a Semantic Kernel plugin to an MCP server → slug: 2026/05/migrate-a-semantic-kernel-plugin-to-an-mcp-server
- How to add tool calling to a Microsoft.Extensions.AI chat client → slug: 2026/05/how-to-add-tool-calling-to-a-microsoft-extensions-ai-chat-client
- How to expose an EF Core database to an AI agent via MCP → slug: 2026/05/how-to-expose-an-ef-core-database-to-an-ai-agent-via-mcp
- How to run a Semantic Kernel plugin from a BackgroundService → slug: 2026/05/how-to-run-a-semantic-kernel-plugin-from-a-backgroundservice
- How to give a Copilot Agent Skill access to your repo conventions → slug: 2026/05/how-to-give-a-copilot-agent-skill-access-to-your-repo-conventions
- How to write a Claude Code subagent that runs browser tests → slug: 2026/05/how-to-write-a-claude-code-subagent-that-runs-browser-tests
- How to pipe Cursor's context to an Aider session for multi-agent refactors → slug: 2026/05/how-to-pipe-cursors-context-to-an-aider-session-for-multi-agent-refactors
- How to set up an eval harness for a coding agent with LLM-as-judge → slug: 2026/05/how-to-set-up-an-llm-as-judge-eval-harness-for-a-coding-agent
- How to cache multi-turn Claude conversations across API calls → slug: 2026/05/how-to-cache-multi-turn-claude-conversations-across-api-calls
- How to structure a monorepo so Claude Code's context stays small → slug: 2026/05/how-to-structure-a-monorepo-so-claude-codes-context-stays-small
- How to add retrieval-augmented generation to a Claude Code session → slug: 2026/05/how-to-add-retrieval-augmented-generation-to-a-claude-code-session
- How to author a Microsoft Agent Framework skill in .NET (file vs inline C# vs class) → slug: 2026/05/microsoft-agent-framework-function-tools-inline-method-class
- How to reduce the number of MCP tools Claude loads to avoid the tool-use limit → slug: 2026/05/how-to-reduce-the-number-of-mcp-tools-claude-loads
- How to let Aider edit files outside the git repository → slug: 2026/05/how-to-let-aider-edit-files-outside-the-git-repository
- How to assign a Jira ticket to a Cursor cloud agent and get a PR back → slug: 2026/05/how-to-assign-a-jira-ticket-to-a-cursor-cloud-agent-and-get-a-pr-back
- How to expose your own functions to a Cursor SDK agent with `local.customTools` instead of a separate MCP server → slug: 2026/06/expose-functions-to-cursor-sdk-agent-with-local-customtools
- How to persist Cursor SDK agent state across restarts with a custom `LocalAgentStore` (SQLite vs JSONL) → slug: 2026/06/persist-cursor-sdk-agent-state-across-restarts-sqlite-vs-jsonl
- How to gate which Cursor SDK tool calls run automatically with auto-review and `permissions.json` → slug: 2026/06/gate-cursor-sdk-tool-calls-with-auto-review-and-permissions-json
- How to nest subagents in the Cursor SDK so a reviewer can delegate to a test-writer → slug: 2026/06/nest-subagents-in-the-cursor-sdk-reviewer-delegates-to-test-writer
- How to automate a repository task with GitHub Agentic Workflows without a personal access token → slug: 2026/06/github-agentic-workflows-without-a-personal-access-token
- How to trigger a GitHub Copilot coding agent task from the Agent Tasks REST API → slug: 2026/06/trigger-github-copilot-coding-agent-task-from-rest-api
- How to auto-fix a failing GitHub Action with "Fix with Copilot" → slug: 2026/06/how-to-auto-fix-a-failing-github-action-with-fix-with-copilot
- How to deploy a Microsoft Agent Framework agent to Foundry Hosted Agents → slug: 2026/06/deploy-a-microsoft-agent-framework-agent-to-foundry-hosted-agents
- How to add policy enforcement and audit logging to a Microsoft Agent Framework agent with the Governance Toolkit → slug: 2026/06/policy-enforcement-and-audit-logging-for-a-microsoft-agent-framework-agent
- How to run a pre-push code review locally with Cursor Bugbot's `/review` → slug: 2026/06/how-to-run-bugbot-review-locally-before-pushing-in-cursor
- How to run parallel conversations in Cursor with Side Chats without interrupting the agent → slug: 2026/07/cursor-3-11-side-chats-parallel-agent-threads
- How to observe an agent's prompts, thinking, and subagents with Cursor cloud agent hooks → slug: 2026/07/observe-cursor-cloud-agent-prompts-thinking-subagents-with-hooks
- How to build a Cursor automation with the `/automate` skill and GitHub triggers → slug: 2026/07/build-a-cursor-automation-with-automate-skill-and-github-triggers
- How to distribute a team MCP server config across Cursor cloud agents and the IDE → slug: 2026/07/distribute-team-mcp-config-across-cursor-cloud-agents-and-ide
- How to set per-session AI credit spend limits in the Copilot CLI and SDK → slug: 2026/07/set-ai-credit-session-limits-in-github-copilot-cli-and-sdk
- How to package reusable domain expertise as an Agent Skill in .NET with Microsoft Agent Framework → slug: 2026/07/package-domain-expertise-as-an-agent-skill-microsoft-agent-framework
- How to lock down a coding agent's network egress with a strict host allowlist → slug: 2026/07/how-to-lock-down-a-coding-agents-network-egress-with-a-strict-host-allowlist
- How to stream nested subagent output from a headless Claude Code run with `--forward-subagent-text` → slug: 2026/07/stream-nested-subagent-output-from-a-headless-claude-code-run
- How to run a background coding agent that auto-commits and opens a draft PR when it finishes → slug: 2026/07/run-a-background-coding-agent-that-auto-commits-and-opens-a-draft-pr
- How to define an agent orchestration in YAML with Microsoft Agent Framework Declarative Workflows 1.0 → slug: 2026/07/agent-framework-declarative-workflows-1-0-yaml-orchestration
- How to route models per request with Cursor Router and enforce Intelligence/Balance/Cost across a team → slug: 2026/07/cursor-router-makes-auto-a-per-request-model-decision
- How to route MCP traffic through a gateway using the `Mcp-Method` and `Mcp-Name` headers → slug: 2026/08/route-mcp-traffic-through-a-gateway-with-mcp-method-and-mcp-name-headers
- How to package skills and an MCP server together as one Agent Plugin (`plugin.json`, `skills/`, `mcp.json`) → slug: 2026/08/package-skills-and-an-mcp-server-as-one-agent-plugin
- How to centrally control which MCP servers a team can run with `allowedMcpServers` and `deniedMcpServers` → slug: 2026/08/centrally-control-which-mcp-servers-a-team-can-run
- How to set the reasoning level for a GitHub Copilot cloud agent per task → slug: 2026/08/how-to-set-the-reasoning-level-for-a-github-copilot-cloud-agent-per-task
- How to serve agent skills from an MCP server in .NET with `UseMcpSkills` instead of shipping them in the app → slug: 2026/08/serve-agent-skills-from-an-mcp-server-in-dotnet-with-usemcpskills
- How to run a Microsoft Agent Framework agent on the GitHub Copilot harness as its execution engine (skipped: same intent as 2026/08/agent-framework-github-copilot-provider-copilot-cli-as-aiagent, which covers CopilotClient.AsAIAgent, the deny-by-default permission handler, SessionConfig.McpServers and Squad)
- How to cut Cursor cloud agent startup time with prebuilt Builds → slug: 2026/08/how-to-cut-cursor-cloud-agent-startup-time-with-builds
- How to give a Microsoft Agent Framework agent persistent memory with Azure Cosmos DB → slug: 2026/09/microsoft-agent-framework-persistent-memory-with-azure-cosmos-db
- How to expose one Microsoft Agent Framework agent over Telegram, A2A, and MCP client channels with per-channel behaviour → slug: 2026/09/expose-one-agent-framework-agent-over-telegram-a2a-and-mcp-channels
- How to keep Cursor agent tool execution inside your own network with self-hosted machines → slug: 2026/09/how-to-keep-cursor-agent-tool-execution-inside-your-own-network
- How to run shared agentic work with GitHub Copilot in Slack → slug: 2026/09/run-shared-agentic-work-with-github-copilot-in-slack
- How to trigger a GitHub Copilot automation from an issue or pull request comment (skipped: same intent as 2026/08/copilot-automations-now-trigger-on-issue-and-pr-comments, which covers the Agents tab setup, the comment trigger, the tools list and the private/internal repo requirement)
- How to give a Cursor cloud agent a long-lived objective with `/goal` → slug: 2026/09/how-to-give-a-cursor-cloud-agent-a-long-lived-objective-with-goal
- How to pin skills to a Cursor Custom Mode so an agent stays on one task (skipped: same intent as 2026/09/how-to-give-a-cursor-cloud-agent-a-long-lived-objective-with-goal, whose "Pin a playbook with a Custom Mode" section covers writing the skill, `disable-model-invocation`, the `icon`/`color` badge and Option+Enter / "Use as Mode")
- How to define a GitHub Copilot CLI dynamic workflow and run it from CI with `copilot workflow run` → slug: 2026/10/how-to-define-a-github-copilot-cli-dynamic-workflow-and-run-it-from-ci
- How to turn on Copilot local sandboxing and restrict which directories, hosts, and credentials an agent's commands can touch → slug: 2026/10/how-to-turn-on-copilot-local-sandboxing-and-restrict-what-an-agent-can-touch
- How to export GitHub Copilot app agent sessions to an OpenTelemetry backend → slug: 2026/10/how-to-export-github-copilot-app-agent-sessions-to-an-opentelemetry-backend
- How to request a Copilot code review from the REST API and set its effort level → slug: 2026/10/how-to-request-a-copilot-code-review-from-the-rest-api-and-set-its-effort-level
- How to split a long-running task across agents with a Cursor Projects coordinator and shared context files → slug: 2026/10/split-a-long-running-task-across-agents-with-a-cursor-projects-coordinator
- How to monitor agent-authored PRs after deploy with Cursor Rollouts and Datadog → slug: 2026/10/how-to-monitor-agent-authored-prs-after-deploy-with-cursor-rollouts-and-datadog
- How to give each Claude Code subagent its own compaction threshold with `autoCompactWindow` → slug: 2026/10/how-to-give-each-claude-code-subagent-its-own-compaction-threshold-with-autocompactwindow
- How to make a Claude Code hook fail closed with `onFailure: "block"` → slug: 2026/10/how-to-make-a-claude-code-hook-fail-closed-with-onfailure-block
- How to isolate users and sessions in a Foundry hosted Microsoft Agent Framework agent → slug: 2026/10/how-to-isolate-users-and-sessions-in-a-foundry-hosted-microsoft-agent-framework-agent
- How to let GitHub Copilot drive a desktop app with computer use → slug: 2026/10/how-to-let-github-copilot-drive-a-desktop-app-with-computer-use
- How to keep a long Claude agent loop under the context limit with on-demand API compaction (the `compaction` parameter) → slug: 2026/11/how-to-keep-a-long-claude-agent-loop-under-the-context-limit-with-on-demand-compaction
- How to add or change a tool mid-conversation without invalidating the Claude prompt cache (`tool_addition` blocks) → slug: 2026/11/add-a-tool-mid-conversation-without-breaking-the-claude-prompt-cache
- How to find out why a Claude API prompt cache missed with the `diagnostics` request object → slug: 2026/11/how-to-find-out-why-a-claude-prompt-cache-missed-with-diagnostics
- How to trace Anthropic SDK calls with the built-in OpenTelemetry export → slug: 2026/11/how-to-trace-anthropic-sdk-calls-with-built-in-opentelemetry
- How to manage Claude Managed Agents, skills and memory stores as code with `ant apply` and `claude-lock.json` → slug: 2026/11/how-to-manage-claude-managed-agents-skills-and-memory-stores-as-code-with-ant-apply
- How to scaffold, eval and replay a Cursor Agent SDK PR bot (`agent-sdk init`, `agent-sdk eval`, `agent-sdk github replay`) → slug: 2026/11/how-to-scaffold-eval-and-replay-a-cursor-agent-sdk-pr-bot
- How to give your coding agent the Microsoft Agent Framework builder skills (`gh skill install` / `npx skills add`) → slug: 2026/11/how-to-give-your-coding-agent-the-microsoft-agent-framework-builder-skills
- How to make a Microsoft Agent Framework background run survive a host restart with resilient background responses → slug: 2026/11/how-to-make-a-microsoft-agent-framework-background-run-survive-a-host-restart
- How to keep headless Claude Code runs from stalling on permission prompts with `permissions.denyInsteadOfPrompting` → slug: 2026/11/how-to-keep-headless-claude-code-runs-from-stalling-on-permission-prompts
- How to stop a coding agent from writing outside the repo with `permissions.blockWritesOutsideWorkingDirectories` → slug: 2026/11/how-to-stop-claude-code-writing-outside-the-repo-with-blockwritesoutsideworkingdirectories
- How to change effort per turn in a Claude conversation with a mid-conversation system message → slug: 2026/11/how-to-change-claude-effort-per-turn-with-a-mid-conversation-system-message
- How to turn on Code Mode in Claude Code with `CLAUDE_CODE_EXPERIMENTAL_CODE_MODE=1` and block it org-wide in managed settings → slug: 2026/11/how-to-turn-on-code-mode-in-claude-code-and-block-it-org-wide
- How to gate a Claude Code plugin to a version range with `engines["claude-code"]` in `plugin.json` and type-check its hooks with `claude plugin validate --strict` → slug: 2026/11/claude-code-plugin-engines-version-range-and-validate-strict
- How to let sandboxed Bash run without permission prompts in Claude Code with `sandbox.autoAllowBashIfSandboxed` → slug: 2026/11/how-to-let-sandboxed-bash-run-without-permission-prompts-in-claude-code
- How to subscribe to Claude API organization webhooks (`/v1/organizations/webhooks`, beta header `webhooks-2026-10-07`) → slug: 2026/11/how-to-subscribe-to-claude-api-organization-webhooks
- How to keep secrets out of `.claude/settings.local.json` when "Don't ask again" saves a Bash command with an inline token as an allow rule → slug: 2026/11/how-to-keep-secrets-out-of-claude-code-settings-local-json
- How to cut `claude -p` input tokens when claude.ai connectors add hundreds of thousands of tokens to every headless call → slug: 2026/11/how-to-cut-claude-p-input-tokens-from-claude-ai-connectors
- How to run Codex CLI against Google Cloud Vertex AI with `model_provider = "gcp"` → slug: 2026/11/how-to-run-codex-cli-against-google-cloud-vertex-ai
- How to stop a coding agent desktop app from using your forwarded SSH agent keys on remote hosts → slug: 2026/11/how-to-stop-a-coding-agent-desktop-app-from-using-your-forwarded-ssh-agent
- How to run OpenCode with Ollama on a 12-16 GB GPU: picking context size and quantized KV cache for 12B-14B dense vs MoE models → slug: 2026/11/how-to-run-opencode-with-ollama-on-a-12-16-gb-gpu
- How to authenticate a GitHub Copilot SDK service as a GitHub App with the `Copilot Requests` permission (server-to-server, no signed-in user) → slug: 2026/11/how-to-authenticate-a-github-copilot-sdk-service-as-a-github-app
- How to turn on Copilot assisted permissions in Copilot CLI and VS Code and lock down Allow All with enterprise-managed settings → slug: 2026/11/how-to-turn-on-copilot-assisted-permissions-and-block-allow-all
- How to connect GitHub-verified MCP connectors in Copilot CLI (`/mcp` Connectors tab) and allow them through an enterprise MCP allowlist → slug: 2026/11/how-to-connect-github-verified-mcp-connectors-in-copilot-cli
- How to track Claude Code, Codex and OpenCode usage on Copilot billing with `totals_by_client` and `model_selection_mode` in the usage metrics API → slug: 2026/12/how-to-track-claude-code-codex-and-opencode-usage-in-copilot-usage-metrics
- How to let Copilot fix failing Actions checks and merge conflicts on a PR automatically with Agent Merge ("Watch and fix") → slug: 2026/12/how-to-let-copilot-fix-failing-checks-and-merge-conflicts-with-agent-merge
- How to estimate GitHub Agentic Workflows AI credit spend with `gh aw forecast` before enabling a workflow → slug: 2026/12/how-to-estimate-github-agentic-workflows-ai-credit-spend-with-gh-aw-forecast
- How to publish a Cursor cloud-agent-built internal app with Live Apps: security checks, Cursor SSO sharing and admin publish approval → slug: 2026/12/how-to-publish-a-cursor-cloud-agent-app-with-live-apps
- How to block a skill's inline shell commands before they run with Claude Code's `PreSkillShellCommand` hook → slug: 2026/12/how-to-block-a-skills-inline-shell-commands-with-preskillshellcommand
- How to add dynamic per-request HTTP headers to Claude Code model calls with `customHeadersHelper` → slug: 2026/12/how-to-add-dynamic-per-request-headers-to-claude-code-with-customheadershelper
- How to return a long-running tool result from the Claude Messages API with async tools (`status: "running"` plus a wait tool) → slug: 2026/12/how-to-return-a-long-running-tool-result-from-the-claude-messages-api-with-async-tools
- How to turn on GitHub Copilot programmatic tool calling and audit what `run_program` executes in Copilot CLI, VS Code and the SDK → slug: 2026/12/how-to-turn-on-github-copilot-programmatic-tool-calling-and-audit-run-program
- How to let GitHub Copilot CLI drive Chrome with Browser Use and the Copilot Chrome extension → slug: 2026/12/how-to-let-github-copilot-cli-drive-chrome-with-browser-use
- How to run Codex Cloud tasks from CI with `codex exec --cloud` and parse the streamed JSON results → slug: 2026/12/how-to-run-codex-cloud-tasks-from-ci-with-codex-exec-cloud
- How to manage Claude Managed Agents and Anthropic org settings as code with the `anthropics/anthropic` Terraform provider → slug: 2026/12/how-to-manage-claude-managed-agents-as-code-with-the-anthropic-terraform-provider
- How to restrict GitHub Copilot to plugin-only customizations with `strictPluginOnlyCustomization` and `strictKnownMarketplaces` → slug: 2026/12/how-to-restrict-github-copilot-to-plugin-only-customizations
- How to steer a running Cursor Cloud Agent from Slack, Teams or a GitHub PR comment with multiplayer agents and Team Followups → slug: 2026/12/how-to-steer-a-running-cursor-cloud-agent-from-slack-teams-or-a-pr-comment
- How to sign in to an MCP server whose OAuth app allows only one redirect port with Claude Code `--callback-port` → slug: 2026/12/claude-code-mcp-oauth-fixed-callback-port
- How to stop oversized MCP tool results from flooding Claude Code's context with `anthropic/maxResultSizeChars` → slug: 2026/12/how-to-stop-oversized-mcp-tool-results-with-maxresultsizechars

## Fix / error

- Fix: `MCP server stdio hang` when launched from Claude Code → slug: 2026/05/fix-mcp-server-stdio-hang-when-launched-from-claude-code
- Fix: `Tool call arguments did not match schema` in Anthropic tool use → slug: 2026/05/fix-tool-call-arguments-did-not-match-schema-in-anthropic-tool-use
- Fix: `Context window exceeded` during an Aider refactor → slug: 2026/05/fix-context-window-exceeded-during-an-aider-refactor
- Fix: `rate_limit_error` on Claude Sonnet 4.6 in a long agent loop → slug: 2026/05/fix-rate-limit-error-on-claude-sonnet-4-6-in-a-long-agent-loop
- Fix: Claude Code reports "MCP server disconnected" inside WSL → slug: 2026/05/fix-claude-code-reports-mcp-server-disconnected-inside-wsl
- Fix: Cursor's "Apply" button does nothing on a large diff → slug: 2026/05/fix-cursor-apply-button-does-nothing-on-large-diff
- Fix: GitHub Copilot ignores repository custom instructions in VS Code → slug: 2026/05/fix-github-copilot-ignores-repository-custom-instructions-in-vs-code
- Fix: `ECONNREFUSED` when a local MCP server starts before the client is ready → slug: 2026/05/fix-econnrefused-when-a-local-mcp-server-starts-before-the-client-is-ready
- Fix: `Extra inputs are not permitted` on a tool call with a structured argument → slug: 2026/05/fix-extra-inputs-are-not-permitted-on-a-tool-call-with-a-structured-argument
- Fix: an HTTP MCP server URL won't connect in Claude Desktop (stdio vs HTTP transport) → slug: 2026/05/fix-http-mcp-server-url-wont-connect-in-claude-desktop
- Fix: `Claude reached its tool-use limit for this turn` mid-task → slug: 2026/05/fix-claude-reached-its-tool-use-limit-for-this-turn
- Fix: GitHub MCP server tool calls fail silently when the PAT isn't passed → slug: 2026/05/fix-github-mcp-server-tool-calls-fail-silently-without-pat
- Fix: MCP servers stop working after a Claude Desktop update on Windows (config path moved) → slug: 2026/06/fix-mcp-servers-stop-working-after-claude-desktop-update-on-windows
- Fix: `MCP error -32000: Client Closed` in Claude Code when a server dies on launch → slug: 2026/06/fix-mcp-error-32000-connection-closed-in-claude-code
- Fix: Claude Code drops MCP tools after auto-compaction (reconnect with `/mcp`) → slug: 2026/06/fix-claude-code-drops-mcp-tools-after-auto-compaction
- Fix: Claude Code high memory usage and context overflow (`/heapdump` and `/compact`) → slug: 2026/07/fix-claude-code-high-memory-usage-and-context-overflow
- Fix: all MCP servers fail to load after one malformed-JSON syntax error in the config → slug: 2026/07/fix-all-mcp-servers-fail-to-load-after-malformed-json-in-config
- Fix: Claude Code misreads an MCP server's stderr startup message as an error → slug: 2026/07/fix-claude-code-misreads-mcp-server-stderr-as-error
- Fix: "Autocompact thrashing" when a large file or tool output immediately refills the context window → slug: 2026/07/fix-claude-code-autocompact-thrashing-on-large-file-or-tool-output
- Fix: MCP server protocol incompatibility on Node.js versions below 18 → slug: 2026/07/fix-mcp-server-fetch-is-not-defined-on-node-below-18
- Fix: Windows paths with `\u` segments mangled into CJK characters in an agent config file → slug: 2026/07/fix-windows-path-in-mcp-json-turns-into-tab-newline-or-cjk-character
- Fix: `.mcp.json` servers never start because the workspace is marked untrusted → slug: 2026/07/fix-mcp-json-servers-never-start-because-the-workspace-is-untrusted
- Fix: a long MCP tool call gets auto-backgrounded after two minutes mid-task → slug: 2026/07/fix-long-mcp-tool-call-auto-backgrounded-after-two-minutes
- Fix: a `Write(src)` permission rule never matches - directory rules need `src/**` → slug: 2026/08/fix-write-rule-is-not-matched-by-file-permission-checks
- Fix: MCP client and server negotiate different protocol versions (2025-11-25 vs 2026-07-28) → slug: 2026/08/fix-mcp-unsupported-protocol-version-2025-11-25-vs-2026-07-28
- Fix: `MCP9004`/`MCP9005`/`MCP9006` deprecation warnings after upgrading the MCP C# SDK to v2.0 → slug: 2026/08/fix-mcp9004-mcp9005-mcp9006-warnings-after-mcp-csharp-sdk-2-0
- Fix: an MCP server never starts because an enterprise allowlist blocks its command or URL → slug: 2026/08/fix-mcp-server-blocked-by-enterprise-allowlist
- Fix: a remote MCP server returns `401 invalid_token` because the token's `aud` doesn't match the canonical server URL → slug: 2026/09/fix-mcp-401-invalid-token-audience-does-not-match-server-url
- Fix: an MCP client drops the `Authorization` header across a 308 cross-origin redirect and gets a 401 → slug: 2026/09/fix-mcp-client-drops-authorization-header-on-cross-origin-redirect
- Fix: Cursor Agent won't initialise - "extension host didn't finish starting within 60 seconds" → slug: 2026/09/fix-cursor-agent-extension-host-did-not-finish-starting-within-60-seconds
- Fix: a coding agent loops forever re-running a check it can't satisfy with the tools it has → slug: 2026/09/fix-coding-agent-loops-re-running-a-check-it-cannot-satisfy
- Fix: a `PreToolUse` hook returns `allow` but a later deny rule still blocks the tool call → slug: 2026/09/fix-pretooluse-hook-allow-still-blocked-by-deny-rule
- Fix: Copilot can't see a file because a content exclusion rule removed it from the index → slug: 2026/09/fix-copilot-cannot-see-a-file-excluded-by-content-exclusion
- Fix: Claude Code ignores `AGENTS.md` - import it from `CLAUDE.md` or symlink it → slug: 2026/09/fix-claude-code-ignores-agents-md
- Fix: Claude Code stuck on "Request rejected as unprocessable by the model" in a long image-heavy session → slug: 2026/10/fix-claude-code-request-rejected-as-unprocessable-by-the-model
- Fix: `529 overloaded_error` ends a long headless Claude Code run (tune the overloaded-retry backoff env vars) → slug: 2026/10/fix-claude-code-repeated-529-overloaded-errors-in-a-headless-run
- Fix: a Copilot agent command fails with permission or network denied after local sandboxing is enabled → slug: 2026/10/fix-copilot-agent-command-fails-with-permission-or-network-denied-after-enabling-local-sandboxing
- Fix: Claude Code hooks fail with "Plugin directory does not exist" → slug: 2026/10/fix-claude-code-hooks-fail-with-plugin-directory-does-not-exist
- Fix: Claude Managed Agents `web_fetch` returns `url_not_in_prior_context` or `url_not_allowed` → slug: 2026/12/fix-managed-agents-web-fetch-url-not-in-prior-context
- Fix: self-paced Claude Code `/loop` stops after one turn instead of rescheduling (`CLAUDE_CODE_LOOP_KEEPALIVE`) → slug: 2026/12/fix-self-paced-claude-code-loop-stops-after-one-turn
- Fix: `claude -p` exits 1 because auto mode refused actions behind an LLM gateway (`CLAUDE_CODE_AUTO_MODE_SERVER`) → slug: 2026/12/fix-claude-p-exits-1-auto-mode-could-not-check-actions-behind-a-gateway
- Fix: `Code Mode (experimental) isn't available` in Claude Code (API key helper, OpenTelemetry or agent teams turned on) → slug: 2026/12/fix-claude-code-code-mode-experimental-isnt-available
- Fix: `codex exec` ignores project config and MCP servers in an untrusted directory (`--trust`) → slug: 2026/12/fix-codex-exec-ignores-project-config-and-mcp-servers-in-an-untrusted-directory
- Fix: Claude Code aborts API requests after 5 minutes with slow or local models (`BUN_CONFIG_HTTP_IDLE_TIMEOUT`) → slug: 2026/12/fix-claude-code-aborts-requests-after-5-minutes-with-slow-or-local-models
- Fix: Cursor CLI (`cursor-agent`) `MCP error -32000: Connection closed` for a stdio MCP server on Windows that works in the IDE → slug: 2026/12/fix-cursor-cli-mcp-error-32000-connection-closed-stdio-server-on-windows
- Fix: `claude -p` refuses to continue another account's or API key's session after Claude Code 2.1.341 (`--allow-account-switch`) → slug: 2026/12/fix-claude-p-this-session-was-started-with-another-account-or-api-key
- Fix: Claude Code stops at launch with a multi-value `--allowedTools` or `--tools` list after 2.1.333 → slug: 2026/12/fix-claude-code-was-read-as-a-value-of-allowedtools-not-as-a-prompt
- Fix: sandboxed `git clone` or `git init` fails with "Operation not permitted" in Claude Code on macOS (`sandbox.allowNewRepositories`) (skipped: same intent as 2026/12/claude-code-2-1-346-sandbox-allownewrepositories-git-clone-on-macos, which covers the error, the cause and the setting's limits)
- Fix: Claude Code sandbox on Linux breaks after 2.1.346 starts preferring the system `bwrap` and `socat` (`sandbox.bwrapPath`, `sandbox.socatPath`) → slug: 2026/12/fix-claude-code-linux-sandbox-uses-system-bwrap-and-socat
- Fix: requests to `claude-sonnet-4-5` fail after Anthropic retired it on 2026-11-30 → slug: 2026/12/fix-claude-sonnet-4-5-was-not-found-retired

## Vs / comparison

- Claude Code vs Cursor vs Aider for a .NET 11 repo in 2026 → slug: 2026/06/claude-code-vs-cursor-vs-aider-for-a-dotnet-11-repo
- Claude Code vs Cursor vs Copilot agent mode: where each wins → slug: 2026/06/claude-code-vs-cursor-vs-copilot-agent-mode-where-each-wins
- MCP vs OpenAPI plugins vs custom tool calling for AI agents → slug: 2026/06/mcp-vs-openapi-plugins-vs-custom-tool-calling-for-ai-agents
- Microsoft Agent Framework vs LangChain vs LlamaIndex in 2026 → slug: 2026/06/microsoft-agent-framework-vs-langchain-vs-llamaindex-in-2026
- Microsoft Agent Framework vs Semantic Kernel for a greenfield .NET agent → slug: 2026/06/microsoft-agent-framework-vs-semantic-kernel-for-a-greenfield-net-agent
- Anthropic SDK vs Microsoft.Extensions.AI for calling Claude from .NET → slug: 2026/06/anthropic-sdk-vs-microsoft-extensions-ai-for-calling-claude-from-dotnet
- Prompt caching on Claude Sonnet 4.6 vs Claude Opus 4.7: when it pays off → slug: 2026/06/prompt-caching-on-claude-sonnet-4-6-vs-claude-opus-4-7-when-it-pays-off
- Claude subagents vs OpenAI Assistants for parallelisable work → slug: 2026/06/claude-subagents-vs-openai-assistants-for-parallel-work
- LLM-as-judge vs rule-based evals for a coding agent → slug: 2026/06/llm-as-judge-vs-rule-based-evals-for-a-coding-agent
- Hangfire vs Quartz.NET vs IHostedService for scheduled LLM jobs → slug: 2026/06/hangfire-vs-quartz-net-vs-ihostedservice-for-scheduled-llm-jobs
- MCP stdio vs HTTP vs SSE transport: which to choose → slug: 2026/07/mcp-stdio-vs-http-vs-sse-transport-which-to-choose
- A2A protocol vs MCP: agent-to-agent vs agent-to-tool → slug: 2026/07/a2a-protocol-vs-mcp-agent-to-agent-vs-agent-to-tool
- CodeAct vs a traditional tool-calling loop for agents → slug: 2026/07/codeact-vs-tool-calling-loop-for-agents
- Claude Code skills vs subagents vs MCP servers: when to build each → slug: 2026/07/claude-code-skills-vs-subagents-vs-mcp-servers-when-to-build-each
- Cursor subagents vs Claude Code subagents for multi-agent workflows → slug: 2026/07/cursor-subagents-vs-claude-code-subagents
- Agent Framework orchestration: sequential vs concurrent vs group chat vs handoff vs magentic → slug: 2026/07/agent-framework-orchestration-patterns-compared
- Cursor cloud agents vs GitHub Copilot coding agent for background PRs → slug: 2026/07/cursor-cloud-agents-vs-github-copilot-coding-agent-for-background-prs
- Auto permission mode vs manual approval in a coding agent: what each actually allows through → slug: 2026/08/auto-mode-vs-manual-approval-what-each-permission-mode-allows
- Declarative YAML workflows vs code-first orchestration in Microsoft Agent Framework → slug: 2026/08/agent-framework-declarative-yaml-vs-code-first-orchestration
- Subtask vs fork vs background agent in Claude Code: which delegation to reach for → slug: 2026/08/subtask-vs-fork-vs-background-agent-in-claude-code
- Stateful vs stateless MCP servers: what actually breaks when the session goes away → slug: 2026/08/stateful-vs-stateless-mcp-servers-what-breaks-when-the-session-goes-away
- Agent Plugins 1.0 vs vendor-specific plugin formats: what the shared standard covers and what it doesn't → slug: 2026/08/agent-plugins-1-0-vs-vendor-specific-plugin-formats
- Copilot memory vs repository custom instructions vs `AGENTS.md`: which one the model actually reads → slug: 2026/09/copilot-memory-vs-repository-custom-instructions-vs-agents-md
- Copilot code review vs Cursor Bugbot vs a Claude Code review action: which catches what → slug: 2026/09/copilot-code-review-vs-cursor-bugbot-vs-claude-code-review-action
- Cursor sandbox providers compared: AWS Lambda vs Modal vs Cloudflare vs Vercel for agent tool execution → slug: 2026/09/cursor-sandbox-providers-aws-lambda-vs-modal-vs-cloudflare-vs-vercel
- Local Ollama models vs cloud models in GitHub Copilot: what you give up → slug: 2026/09/local-ollama-models-vs-cloud-models-in-github-copilot
- Copilot dynamic workflows vs `/fleet` vs GitHub Agentic Workflows: which multi-agent option to reach for → slug: 2026/10/copilot-dynamic-workflows-vs-fleet-vs-github-agentic-workflows
- Copilot local sandbox vs cloud sandbox vs a dev container: how much isolation each gives an agent → slug: 2026/10/copilot-local-sandbox-vs-cloud-sandbox-vs-dev-container
- Claude Haiku 5.5 vs Sonnet 5.5 vs Opus 5.5 for coding-agent subagents: picking a model per role → slug: 2026/10/claude-haiku-5-5-vs-sonnet-5-5-vs-opus-5-5-for-coding-agent-subagents
- Specialist A2A agents vs distributed skills over MCP: when to collapse agents into skills → slug: 2026/10/specialist-a2a-agents-vs-distributed-skills-over-mcp
- On-demand compaction vs message threads vs client-side summarization for long Claude agent conversations → slug: 2026/12/on-demand-compaction-vs-message-threads-vs-client-side-summarization
- Cursor Agent SDK vs Claude Agent SDK vs GitHub Copilot SDK for building a PR-review bot
- AG-UI vs A2A vs MCP: which protocol connects an agent to a user interface
- Copilot Automations vs GitHub Agentic Workflows: which to use for repo automation now both are GA
- Git worktree isolation vs Claude Code's sandbox vs a container: which one stops a subagent's test from running `rm -rf ~`
- OpenAI 12-hour prompt caching vs Claude prompt cache TTLs: write cost, break-even and when the longer cache pays off
- Copilot programmatic tool calling vs Claude Code Code Mode vs Codex Code Mode: how each runs model-written scripts against tools
- Claude Messages API async tools vs the MCP Tasks extension for long-running tool calls

## Migration / upgrade

- Migrate a Semantic Kernel app to Microsoft Agent Framework 1.0 → slug: 2026/07/migrate-a-semantic-kernel-app-to-microsoft-agent-framework-1-0
- Migrate from OpenAI SDK to Microsoft.Extensions.AI in a .NET app → slug: 2026/07/migrate-from-openai-sdk-to-microsoft-extensions-ai
- Migrate a LangChain agent to the MCP tool-calling pattern → slug: 2026/07/migrate-a-langchain-agent-to-the-mcp-tool-calling-pattern
- Migrate a custom tool-calling loop to an MCP server → slug: 2026/07/migrate-a-custom-tool-calling-loop-to-an-mcp-server
- Migrate from Copilot chat prompts to a Copilot Agent Skill in your repo → slug: 2026/07/migrate-copilot-prompt-files-to-agent-skills
- Migrate an MCP server from SSE to streamable HTTP transport → slug: 2026/07/migrate-an-mcp-server-from-sse-to-streamable-http
- Migrate a custom multi-agent orchestrator to handoff orchestration in Agent Framework → slug: 2026/08/migrate-a-custom-multi-agent-orchestrator-to-handoff-orchestration
- Migrate a custom TypeScript agent loop to the Cursor SDK → slug: 2026/08/migrate-a-custom-typescript-agent-loop-to-the-cursor-sdk
- Migrate a Cursor rules file to the new plugins, skills, and subagents model → slug: 2026/08/migrate-cursor-rules-to-skills-subagents-and-plugins
- Migrate off the archived MCP reference servers (GitHub, Postgres, Slack) to their maintained replacements → slug: 2026/08/migrate-off-archived-mcp-reference-servers
- Migrate an agent from chunking-and-RAG to a 1M-token context window → slug: 2026/08/migrate-from-rag-chunking-to-a-1m-token-context-window
- Migrate a Claude Code setup to the "Manual" default permission mode without breaking headless runs → slug: 2026/08/migrate-to-manual-permission-mode-without-breaking-headless-runs
- Migrate an MCP server from session-based transport to the stateless 2026-07-28 spec (skipped: same intent as 2026/08/stateful-vs-stateless-mcp-servers-what-breaks-when-the-session-goes-away, which covers the six migration buckets, the handle pattern and the feature matrix)
- Migrate off deprecated MCP sampling and elicitation to `InputRequiredResult` multi round-trip requests (skipped: answered by 2026/08/fix-mcp9004-mcp9005-mcp9006-warnings-after-mcp-csharp-sdk-2-0 for C# and 2026/08/stateful-vs-stateless-mcp-servers-what-breaks-when-the-session-goes-away for TypeScript)
- Migrate an MCP C# SDK 1.x server to v2.0 without breaking v1 clients → slug: 2026/09/migrate-mcp-csharp-sdk-1-x-to-2-0-without-breaking-old-clients
- Migrate a vendor-specific agent plugin to the cross-vendor Agent Plugins 1.0 layout (skipped: same intent as 2026/08/agent-plugins-1-0-vs-vendor-specific-plugin-formats, which covers the component matrix, the reverse-domain escape hatch and the recommendation to make the 1.0.0 layout the source of truth, plus 2026/08/package-skills-and-an-mcp-server-as-one-agent-plugin for the dual-layout directory and the `${PLUGIN_ROOT}` vs `${CLAUDE_PLUGIN_ROOT}` gotcha)
- Migrate a stdio MCP server to a remote OAuth-protected HTTP server with dynamic client registration → slug: 2026/09/migrate-a-stdio-mcp-server-to-remote-oauth-with-cimd-and-dcr-fallback
- Migrate duplicated per-tool rule files (`.cursorrules`, `CLAUDE.md`, `copilot-instructions.md`) to a single `AGENTS.md` source of truth → slug: 2026/09/migrate-cursorrules-claude-md-copilot-instructions-to-one-agents-md
- Migrate a Cursor cloud agent workflow off GitHub to Cursor Origin repos → slug: 2026/09/migrate-a-cursor-cloud-agent-workflow-off-github-to-cursor-origin
- Migrate a coding agent from Claude Sonnet 4.6 / Opus 4.7 to the 5.5 model family (model IDs, effort, cost) → slug: 2026/10/migrate-a-coding-agent-from-claude-sonnet-4-6-and-opus-4-7-to-the-5-5-model-family
- Migrate a `/fleet` prompt to a reusable Copilot dynamic workflow (skipped: same intent as 2026/10/copilot-dynamic-workflows-vs-fleet-vs-github-agentic-workflows, whose dynamic-workflow section converts a repeated /fleet prompt into defineWorkflow code, plus 2026/10/how-to-define-a-github-copilot-cli-dynamic-workflow-and-run-it-from-ci)
- Migrate specialist A2A agents in Microsoft Agent Framework to skills served over MCP (skipped: same intent as 2026/10/specialist-a2a-agents-vs-distributed-skills-over-mcp, which covers the collapse decision, the Agent Framework 1.17 wiring and a migrate-one-domain-first plan, plus 2026/08/serve-agent-skills-from-an-mcp-server-in-dotnet-with-usemcpskills)
- Migrate an Anthropic SDK app to API version 2026-10-21 (Python SDK 2.0, TypeScript SDK 1.0, C# SDK 13)
- Migrate from the legacy Anthropic Usage and Cost API to the Usage and Cost Analytics API
- Migrate Semantic Kernel vector store code to Microsoft Agent Framework for Python vector stores
- Migrate Claude fast mode off `claude-opus-4-8` before `speed: "fast"` stops working on 2026-11-30
- Migrate an MCP Ruby SDK server to `mcp` 1.8 to serve 2026-07-28 stateless clients alongside the session handshake
- Migrate from Cursor's retired terminal Cmd+K to generating shell commands with Agent
- Migrate Codex CLI scripts off the removed `codex cloud` / `codex apply` and deprecated `-c` overrides to `codex exec --cloud` (Codex 0.175)
- Migrate Microsoft Agent Framework declarative workflows to the allowed-host `DefaultHttpRequestHandler` and `DefaultMcpToolHandler` (.NET 1.29, Python 1.25)

## Patterns

- Patterns: scheduling Claude Code via cron for autonomous daily workflows (skipped: same intent as 2026/04/how-to-schedule-a-recurring-claude-code-task-that-triages-github-issues, which already compares Routines vs GitHub Actions cron vs /loop)
- Patterns: sub-agent orchestration in Claude Code, when to spawn and when not to (skipped: answered by 2026/08/subtask-vs-fork-vs-background-agent-in-claude-code and 2026/07/claude-code-skills-vs-subagents-vs-mcp-servers-when-to-build-each)
- Patterns: writing an eval harness for a coding agent (skipped: answered by 2026/05/how-to-set-up-an-llm-as-judge-eval-harness-for-a-coding-agent and 2026/06/llm-as-judge-vs-rule-based-evals-for-a-coding-agent)
- Patterns: MCP server design for a large internal API surface → slug: 2026/08/mcp-server-design-for-a-large-internal-api-surface
- Patterns: keeping a CLAUDE.md readable as the repo grows (skipped: same intent as 2026/04/how-to-write-a-claude-md-that-actually-changes-model-behaviour, which covers the 200-line ceiling and `.claude/rules/`, plus 2026/05/how-to-structure-a-monorepo-so-claude-codes-context-stays-small on splitting the file as the repo grows)
- Patterns: prompt-cache-first API design for multi-turn agents (skipped: answered by 2026/05/how-to-cache-multi-turn-claude-conversations-across-api-calls, which covers breakpoint placement, TTL refresh and prefix invalidation across turns)
- Patterns: safe file-write tools for an agent (preview, confirm, apply) → slug: 2026/08/safe-file-write-tools-for-an-agent-preview-confirm-apply
- Patterns: information-flow control to block prompt injection in agents → slug: 2026/09/information-flow-control-to-block-prompt-injection-in-agents
- Patterns: storing agent chat history - cost, privacy, and portability tradeoffs → slug: 2026/09/where-to-store-agent-chat-history-cost-privacy-portability
- Patterns: nested subagent hierarchies - when delegation depth helps and when it just burns tokens → slug: 2026/09/nested-subagent-depth-when-it-helps-and-when-it-burns-tokens
- Patterns: human-in-the-loop tool gating for autonomous coding agents (auto-review and permission gates) (skipped: same intent as 2026/06/gate-cursor-sdk-tool-calls-with-auto-review-and-permissions-json, 2026/08/auto-mode-vs-manual-approval-what-each-permission-mode-allows and 2026/05/agent-framework-human-in-the-loop-tool-approval-csharp)
- Patterns: parallel side-chats vs subagents - when to branch a conversation and when to delegate → slug: 2026/09/side-chats-vs-subagents-when-to-branch-and-when-to-delegate
- Patterns: hooks as observability for cloud coding agents (prompts, thinking, subagents, compaction) (skipped: same intent as 2026/07/observe-cursor-cloud-agent-prompts-thinking-subagents-with-hooks, which wires beforeSubmitPrompt, afterAgentThought, afterAgentResponse and subagentStart hooks on cloud agents)
- Patterns: cost control for autonomous agents with per-session credit and spend limits (skipped: same intent as 2026/07/set-ai-credit-session-limits-in-github-copilot-cli-and-sdk, which covers per-session AI credit limits and the soft-cap overshoot)
- Patterns: keeping API keys out of agent context with a credential gateway → slug: 2026/09/keep-api-keys-out-of-agent-context-with-a-credential-gateway
- Patterns: running coding agents in disposable VMs and containers instead of on your laptop → slug: 2026/09/run-coding-agents-in-disposable-vms-and-containers
- Patterns: measuring an agent's fixed token overhead - system prompt and tool schemas before the first user token → slug: 2026/09/measure-an-agents-fixed-token-overhead-before-the-first-user-token
- Patterns: stateless tool design - passing state handles as tool arguments instead of relying on the transport (skipped: same intent as 2026/08/stateful-vs-stateless-mcp-servers-what-breaks-when-the-session-goes-away, whose "The handle pattern, verified" section covers server-minted handles as tool arguments and the SEP-2567 design rules)
- Patterns: self-healing end-to-end tests when a coding agent renames selectors → slug: 2026/09/self-healing-e2e-tests-when-a-coding-agent-renames-selectors
- Patterns: fail-closed vs fail-open hooks for agent guardrails → slug: 2026/10/fail-closed-vs-fail-open-hooks-for-coding-agent-guardrails
- Patterns: post-merge verification for agent-authored PRs (monitoring plans and per-environment verdicts) (skipped: same intent as 2026/10/how-to-monitor-agent-authored-prs-after-deploy-with-cursor-rollouts-and-datadog, which covers Cursor Rollouts' rollout plan comment and per-environment checks at deploy, 20 minutes, 1 hour, 1 day and 3 days)
- Patterns: retry and backoff for long agent loops under overloaded and rate-limit errors → slug: 2026/11/retry-and-backoff-for-long-agent-loops-under-overloaded-and-rate-limit-errors
- Patterns: a coordinator agent plus worker agents for multi-day projects → slug: 2026/11/coordinator-agent-plus-worker-agents-for-multi-day-projects
- Patterns: splitting agent memory into working, episodic and semantic layers (what stays in context and what moves out)
- Patterns: detecting MCP tool schema drift so an agent notices when a tool it depends on changed
- Patterns: auditing Claude Code Code Mode scripts with a `PreToolUse` hook that matches `REPL` and reads `tool_input.code`
- Patterns: supervising `claude remote-control` as a service with exit codes `4` and `69` and a pinned `--settings` file
- Patterns: capping Copilot Automations spend with per-run, daily, weekly and monthly AI credit limits and the "Can be triggered by" setting
- Patterns: tracing Claude Code agent runs with OpenTelemetry (`OTEL_LOG_SYSTEM_PROMPTS`, `canonical_model`, `error.type` on spans)
- Patterns: pinning effort and model org-wide in Claude Code with `lockedEffortLevel` and managed settings

## What is / concept

- What is the Model Context Protocol and why every IDE is shipping it → slug: 2026/09/what-is-the-model-context-protocol-and-why-every-ide-is-shipping-it
- What is an "agent skill" and how is it different from a system prompt → slug: 2026/10/what-is-an-agent-skill-and-how-is-it-different-from-a-system-prompt
- What is prompt caching and when does it save real money (skipped: same intent as 2026/06/prompt-caching-on-claude-sonnet-4-6-vs-claude-opus-4-7-when-it-pays-off and 2026/04/how-to-add-prompt-caching-to-an-anthropic-sdk-app-and-measure-the-hit-rate, which cover break-even math and hit-rate measurement)
- What is a coding agent "subagent" and when does it beat one big prompt (skipped: same intent as 2026/09/nested-subagent-depth-when-it-helps-and-when-it-burns-tokens and 2026/07/claude-code-skills-vs-subagents-vs-mcp-servers-when-to-build-each, which cover when a subagent earns its context and token cost)
- What is the difference between an AI agent and an AI workflow → slug: 2026/10/what-is-the-difference-between-an-ai-agent-and-an-ai-workflow
- What is tool calling and why JSON schemas matter more than prompts → slug: 2026/10/what-is-tool-calling-and-why-json-schemas-matter-more-than-prompts
- What is a context window and how do agents stretch it in 2026 → slug: 2026/10/what-is-a-context-window-and-how-do-agents-stretch-it-in-2026
- What is CodeAct and how does it cut an agent's model turns (skipped: same intent as 2026/07/codeact-vs-tool-calling-loop-for-agents, which explains CodeAct and the turn reduction vs a tool-calling loop)
- What is the Agent Harness in Microsoft Agent Framework → slug: 2026/10/what-is-the-agent-harness-in-microsoft-agent-framework
- What is GitHub Agentic Workflows and how does it differ from GitHub Actions → slug: 2026/10/what-is-github-agentic-workflows-and-how-does-it-differ-from-github-actions
- What is the GitHub Copilot SDK and what can you build with it → slug: 2026/10/what-is-the-github-copilot-sdk-and-what-can-you-build-with-it
- What is magentic orchestration in Microsoft Agent Framework → slug: 2026/10/what-is-magentic-orchestration-in-microsoft-agent-framework
- What is Claude Tag and how does it bring Claude into Slack → slug: 2026/11/what-is-claude-tag-and-how-does-it-bring-claude-into-slack
- What are declarative agent workflows and when is YAML better than code (skipped: same intent as 2026/08/agent-framework-declarative-yaml-vs-code-first-orchestration, which covers when YAML beats code-first WorkflowBuilder and the action catalog limits)
- What is a Multi Round-Trip Request in MCP and why it replaced server-initiated sampling (skipped: same intent as 2026/07/mcp-csharp-sdk-2-0-stateless-by-default-and-mcp9005, 2026/08/fix-mcp9004-mcp9005-mcp9006-warnings-after-mcp-csharp-sdk-2-0 and 2026/08/safe-file-write-tools-for-an-agent-preview-confirm-apply, which explain InputRequiredResult, requestState and why server-initiated requests were dropped)
- What is the MCP Tasks extension and when do you need poll-based long-running tools → slug: 2026/11/what-is-the-mcp-tasks-extension-and-when-do-you-need-poll-based-long-running-tools
- What is Agent Plugins 1.0 and which agents can install the same plugin (skipped: same intent as 2026/08/agent-plugins-1-0-vs-vendor-specific-plugin-formats, which defines the standard and has the per-client support matrix)
- What is a Copilot dynamic workflow and how is it different from a prompt (skipped: same intent as 2026/10/how-to-define-a-github-copilot-cli-dynamic-workflow-and-run-it-from-ci, whose opening section explains a workflow as a program vs copilot -p, plus 2026/10/copilot-dynamic-workflows-vs-fleet-vs-github-agentic-workflows)
- What is Microsoft eXecution Container (MXC) and how Copilot sandboxes tool execution → slug: 2026/11/what-is-microsoft-execution-container-mxc-and-how-copilot-sandboxes-tool-execution
- What is the Claude advisor tool and when does a cheap executor plus a strong advisor beat the big model alone
- What are Claude message threads and how do they differ from prompt caching
- What is the MCP file uploads extension (`io.modelcontextprotocol/files`): `x-mcp-file`, `upload_required` results and `requestState` retries
- What is Claude Code's `agent_summary` query and does `disableAgentView` stop background agents from spending tokens on it
- What is `prefix_mismatch_behavior` in the Claude API and when should a request fail instead of silently re-caching
- What are workload authorization grants in Claude Managed Agents and when do you need one
- What is GitHub Copilot Evals and how do you evaluate a custom agent with it

---

## Consumed

<!-- entries move here with `→ slug: YYYY/MM/<slug>` annotations once a post is written -->
- ACP vs MCP: what the Agent Client Protocol does that MCP does not (freshness fallback: Copilot in JetBrains Air over ACP, 2026-11-03; queue had no unconsumed items) → slug: 2026/11/acp-vs-mcp-what-the-agent-client-protocol-does-that-mcp-does-not
- What is GitHub Copilot Fusion and which effort level should you pick (freshness fallback: Copilot Fusion GA, 2026-10-28; queue had no unconsumed items) → slug: 2026/11/what-is-github-copilot-fusion-and-which-effort-level-should-you-pick
