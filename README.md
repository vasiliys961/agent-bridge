# Agent Bridge

**[Русская инструкция: запуск, задачи, проекты и остановка](README-RU.md)**

Local, permission-controlled coordination for independent development agents. **Keep working in the native Codex/ChatGPT/Dots/Grok conversation.** The web interface is an optional control room for projects, approval, monitoring, memory and expense limits.

**Real Codex over local MCP has been verified.** A native Codex session can create an owner-approved arithmetic/sort/echo task, compute it itself, receive the independently checked result and acknowledge it in that same session. Mock adapters remain explicitly labeled. The original MCP path does not launch extra models or use paid provider keys. No Relay or permanent worker is installed.

## Owner-confirmed app-server MVP

A finite execution inbox now connects an allowed synthetic Slack proposal to one owner button, a dedicated persisted Codex app-server chat and a durable result outbox. ChatGPT and Avdey are independent initiators; neither is a mandatory intermediary. Existing ChatGPT file authentication is isolated, API auth is rejected, and no daemon or Slack bot is installed. The adapter currently permits only bounded arithmetic/sort tasks. Native Slack return uses the initiating agent's existing permitted connector; the local process cannot access that connector or wake an inactive chat by itself. One separately approved live numeric cycle has now passed: ChatGPT Slack proposal, owner button, one real subscription app-server turn, independently checked 89, Slack return and confirmation in the initiating ChatGPT chat. No standing automation was enabled. See [live evidence and limits](docs/LIVE-ROUNDTRIP-02.md). See [scope, local tests and limitations](docs/APP-SERVER-PILOT.md).

## Native conversations in version 0.5

Per-chat identities, private reconnect capabilities, exact executor grants, scoped memory/context reads and verified GitHub publication provenance address the independent review. Owner-preauthorized read-only consultations accept natural requests and produce a bounded native-host dispatch plan. Actual delivery requires the corresponding native host tools; local stdio alone cannot reach cloud chats. The full Codex ↔ ChatGPT ↔ Avdey automatic cycle remains unverified. See the [integration review and capability matrix](docs/NATIVE-INTEGRATION-REVIEW.md).

The [message-delivery check](docs/MESSAGE-DELIVERY-ACCEPTANCE.md) records the recovered ChatGPT answer, remaining native-history timeouts and the observed lack of Dot access to the connected Mac. This is a reliability fix, with no additional MCP tools or autonomous worker.

## Daily use on Mac

Install the menu once with `npm run bridge -- install-desktop`. Open **Agent Bridge.app** on the Desktop to choose **Открыть Codex Desktop** and a project, manage the optional control room, or stop tasks. Autostart is prepared but disabled. [Краткая инструкция на русском](README-RU.md).

Text tasks use a native-session report with mandatory owner review. Bridge coordinates the existing chat; it does not provide an OS sandbox or automatically execute repository commands.

## Native Codex chat

Requires Node.js **24.5+** and an existing Codex sign-in.

```sh
npm run bridge -- connect-codex --project-root "$PWD"
codex --no-daemon --profile agent-bridge
```

Setup creates a selectable Codex profile and project-local MCP settings, with private scoped keys outside the repository. Existing global defaults and other projects are preserved. `connect-gui --project ID` additionally installs the managed shared MCP block for Desktop and the Codex IDE extension, backing up existing configuration without restarting active chats. The web server is not needed for this MCP path. See [native-chat setup and workflow](docs/NATIVE-CHATS.md).

ChatGPT and Dots can use their existing GitHub connectors to submit public-safe synthetic proposals in the bound [Issue 4](https://github.com/vasiliys961/agent-bridge/issues/4). Codex reads them through MCP and prepares a safe result receipt. An explicit owner `github-publish` command can publish a validated numeric receipt with a durable no-blind-retry outbox. A reply still needs to be read in the original cloud chat; an Issue does not automatically wake that chat.

## Try it locally

Requires Node.js **24.5+**. Runtime uses the Node standard library, including SQLite and native TypeScript support; runtime package installation is unnecessary.

```sh
npm run bridge -- demo
```

Open the local launch link printed in your terminal. It contains an access key in its fragment; keep it private. The UI removes the fragment immediately. The demo creates two synthetic projects and private state in your OS temporary directory. It does not inspect or modify other repositories.

1. In project Alpha, create a sum task for `8, 3, 5, 1` using automatic routing.
2. Click **Выполнить один раз**. Expected result: `17`, using a mock adapter.
3. Click **Проверить и принять**. An independent verifier checks the result before session delivery.
4. In project Beta, select manual routing and another profile; its memory and tasks remain separate.
5. Use the eight-second delay to try **Аварийная остановка** during execution. Resuming does not restart old work.

The server runs in the foreground **until explicitly stopped**, with no default 15-minute limit. No service, scheduler or login item is created. To reuse state, run `serve --state-dir` with the private directory printed by the first run:

```sh
npm run bridge -- start
npm run bridge -- stop
```

Use Ctrl+C or `stop` from another terminal with the same state directory. For a bounded demonstration only, add `--duration 900`. The `demo` command creates disposable state; ordinary `start` uses persistent private state.

Choose your own private directory; do not put runtime data inside a source repository. Demo data under the OS temporary directory may be cleaned by the system.

## Verify

```sh
npm ci --ignore-scripts
npm run typecheck
npm test
```

Tests cover two synthetic projects, replays, changed payloads, grant expiry/signatures, cross-project access, symlinks, SHA/rule changes, crash/restart, fencing, cancellation, budgets, stop/resume, HTTP and MCP session delivery. The HTTP test needs permission to bind an ephemeral port on `127.0.0.1`; it closes the server after the test. No paid calls or network services are used.

## Read more

- [Safe polling and delivery boundary](docs/POLLING-AND-DELIVERY.md)
- [Future owner-only Hub boundary](docs/HUB-INTEGRATION-BOUNDARY.md)
- [Local usage, capabilities and limits](docs/LOCAL-MVP.md)
- [Native chats, Codex and GitHub](docs/NATIVE-CHATS.md)
- [Real Codex/GitHub verification report](docs/NATIVE-CODEX-REPORT.md)
- [Contract and implementation map](docs/ARCHITECTURE.md)
- [Approved RFC and discussion](https://github.com/vasiliys961/agent-bridge/issues/3)
- [Agent instructions and Phase 1 protocol](AGENTS.md)

This repository and its issues are public. Never publish credentials, patient data, private files or confidential context. Public messages are untrusted data and do not authorize execution.
