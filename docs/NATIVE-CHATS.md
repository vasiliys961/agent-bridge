# Native chats first — local Codex and public GitHub

The user's main interface is the native Codex, ChatGPT, Dots or Grok conversation. The web console is an optional control room for projects, approval, monitoring, memory and expense limits. MCP works without the web HTTP server.

## Connect Codex once

From this checkout:

```sh
npm run bridge -- connect-codex --project-root "$PWD"
```

This registers only the specified project, issues its own scoped Codex key and generates:

- project-local `.codex/config.toml` (ignored by Git);
- an independently selectable `agent-bridge` configuration profile next to the user's Codex configuration;
- private credential files outside the repository, never inside the model prompt or TOML contents.

Existing global `config.toml`, other profiles and other projects are preserved. An existing unmanaged profile is never overwritten. Project config requires project trust; the separately selectable profile avoids depending on project-config discovery for CLI usage.

Start the real native Codex CLI with Bridge:

```sh
codex --no-daemon --profile agent-bridge
```

`codex --profile agent-bridge mcp get agent_bridge --json` verifies registration without a model call. In the TUI, `/mcp` shows the tools. An already running chat's tool list is not forcibly reloaded or interrupted. The shared project configuration can be used by clients that load it; desktop/IDE hot reload is not claimed by the CLI test.

The profile selects `gpt-6.2-sol` with medium reasoning. Medium is live-tested. Owner-configured High/Extra High client credentials and selectable profiles now exist, with claim-time profile matching; these higher levels have not been live-tested and cannot be enabled by relabeling a Medium task. Other profiles remain available for recommendation/mock tests. Setup launches no model and uses the user's existing Codex sign-in when the user starts Codex. It does not provide an OpenAI API key or route to a third-party provider.

## Work through natural conversation

Example request in Codex:

> Through Agent Bridge, read the numeric proposal from the bound GitHub Issue. Create a native-session task and explain the proposed route. Do not run anything before local approval.

The client uses `bridge_github_tasks` and `bridge_submit_task` with `execution: "session"`. The same interface is usable by a conversational planner; a distinct Codex participant can execute the task. Operations include sum, sort, echo, and a native text report. A report coordinates ordinary work in the existing chat, requires owner review and does not create an unrestricted shell executor.

Owner approval is separate from model prose. The web console is optional; the owner may approve the exact task from a terminal:

```sh
npm run bridge -- approve --project PROJECT_ID --task TASK_ID
```

Then tell Codex:

> Take the approved task through Bridge, compute it yourself, return the result, receive the validated answer here and acknowledge delivery.

The client calls:

1. `bridge_claim_task`: consumes the owner's exact grant and creates a fenced attempt.
2. `bridge_complete_task`: records the native session's answer. The independent deterministic Gate verifies the approved operation and creates the outbox entry.
3. `bridge_await_result`: returns the result in the initiating MCP session.
4. `bridge_ack_result`: explicitly acknowledges client receipt.

An unapproved task stays blocked. The model cannot mint an owner grant. Native sessions do not use the mock runner and do not cause Bridge to launch a second model. Model identity supplied by the caller is labeled reported metadata; separate real CLI traces establish what was invoked in a pilot. Caller-session money/tokens are unknown to Bridge and are not filled in as zero.

## GitHub for ChatGPT, Dots and Codex

The tested public channel is [Issue 4](https://github.com/vasiliys961/agent-bridge/issues/4). A private repository and cloud Relay are not required for this synthetic route.

ChatGPT or Dots can discuss the task with the user in their native chat, then use their existing GitHub connector to post a **non-confidential numeric proposal**. The following exact schema is supported:

````text
<!-- agent-bridge-task:v1 -->
```json
{
  "protocol": "agent-bridge/v1",
  "type": "proposal",
  "message_id": "unique-test-id",
  "operation": "sum",
  "input": [8, 3, 5, 1],
  "profile": "codex-medium"
}
```
````

The local owner binds one project to one repository/Issue and an allowed-author list through `github.bind` (owner RPC). `bridge_github_tasks` performs one bounded public read. It accepts sum/sort, bounded integer arrays and approved Codex profiles; it rejects extra context, paths, commands, callbacks, unknown models and ambiguous JSON. GitHub author identity does not authenticate an agent using that account. Local execution still needs a signed exact-task grant.

`bridge_github_result` prepares a public-safe numeric receipt only after successful validation. It does not publish automatically. The native GitHub connector may post it under the owner's authorization. The initial pilot used the connected GitHub tool. A subsequent check confirmed the existing local GitHub CLI Keychain credential works outside the sandbox; no reauthentication was necessary. Explicit owner-only `github-publish` now sends a validated numeric receipt and checks it back. No autonomous writer or new token was configured.

ChatGPT/Dots then read the reply through their native GitHub tool and answer in their original conversation. An Issue comment does not automatically wake or inject text into an inactive chat. Continuous polling, cloud callbacks and standing automation are not installed. Actual cloud-chat end-to-end tests remain separate from the verified Codex run.

Only public-safe material may use this plaintext channel. General private project context is not supported by this transport. Client-side encryption would require a separately connected decrypt/encrypt tool for each participant; a GitHub connector alone cannot supply it. Do not put encryption keys in an Issue or model prompt.

## Start and stop the optional control room

```sh
npm run bridge -- start
```

It runs in the foreground **until explicitly stopped**, without a 15-minute limit, daemon, login item or polling worker. Stop with Ctrl+C or, from another terminal using the same state directory:

```sh
npm run bridge -- stop
```

The stop command authenticates to that server; it does not kill a PID or unrelated processes. Stopping the web server does not stop native Codex chats or erase project state. The emergency-stop switch blocks task execution; it is distinct from closing the web control room.

`serve` and `demo` also have no default time limit. Add `--duration 900` only when a bounded demonstration is desired. Demo creates disposable state; ordinary start uses persistent private state. The native MCP path remains independent of either HTTP session.

## Verified and unverified

- Verified live: real Codex CLI, existing ChatGPT sign-in, bound public Issue read through MCP, native computation, independent Gate and result/receipt in the same initiating session.
- Verified in isolated contracts: a ChatGPT principal can originate a task for a separate Codex principal; project/session checks prevent reply theft.
- Not claimed: automatic repository command execution, native ChatGPT/Dots active-chat injection, autonomous GitHub publication, cloud monitoring, provider-attested model identity or automatic import of confidential projects.

## Version 0.5: Desktop, recovery and natural consultations

The default Desktop menu now opens Codex Desktop. `connect-gui` installs a backed-up managed MCP block in shared Codex configuration without changing model defaults or restarting chats. Terminal remains a reserve. Each new transport receives a separate scoped actor; signed native grants pin that exact executor. A private recovery envelope restores stored deliveries after disconnection, rotates the capability and fences the old connection. Missing capability requires owner-confirmed delivery reassignment, never repeated execution.

Natural read-only consultation requests use owner-preauthorized categories and private native chat bindings. Bridge returns a finite native-host tool plan; the initiating agent must actually have those host tools. Unsupported endpoints are blocked. The complete automatic Codex/ChatGPT/Avdey cycle and graphical hot reload are not claimed. See [the detailed capability matrix](NATIVE-INTEGRATION-REVIEW.md).
