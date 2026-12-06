# Local MVP: practical guide

Version 0.5 adds per-chat identity, private reconnect recovery, scoped context and bounded native-host consultation plans on top of verified native Codex MCP. See [the Russian guide](QUICKSTART-RU.md). Native conversations are the main interface; this guide also describes the optional test/control UI. Start with [NATIVE-CHATS.md](NATIVE-CHATS.md) for the real Codex path.

## What works now

| Feature | Local MVP |
|---|---|
| Owner UI | Russian chat/task screen, two-project demo, memory, audit and access controls |
| Routing | Deterministic automatic selection; explicit manual choice is preserved |
| Reasoning profiles | Codex Medium / High / Extra High; native caller-session or clearly labeled mock execution |
| Other profiles | ChatGPT, Dots, Grok High and Cursor; mock execution only |
| Paid models | Claude/Gemini/provider calls disabled; Composer excluded |
| Tasks | Immutable versioned snapshots, exact replay handling, grants, bounded handoff |
| Execution | Owner-approved deterministic operation, either in a real native Codex session or a mock runner |
| Memory | Separate project SQLite stores, proposals, owner review, versions and sources |
| Gate | Independent arithmetic/sorting verification, pinned rules and Git SHA when applicable |
| Delivery | Project/principal/session binding, durable outbox and explicit receipt |
| Local MCP | Submit, read memory, propose memory, await and acknowledge results in the initiating tool session |
| Stop | Durable stop state, grant revocation, cooperative cancellation, explicit resume |
| Limits | Atomic reservations, UTC daily/project/global limits, attempts and parallelism |
| Relay / native providers | No Relay or autonomous provider launcher; real Codex MCP caller-session path verified separately |

Bridge never invokes an additional model, interprets task prose as shell, runs project scripts, merges code or deploys changes. A real caller may return **sum**, **sort**, **echo** or an owner-reviewed **report** in its existing native chat. Echo can carry hostile text as data; it does not grant authority. Caller-session expenditure is not measured by Bridge and is not reported as zero.

## First five minutes

1. With Node.js 24.5 or newer, run `npm run bridge -- demo` from the checkout. Open the generated loopback link. It stays in the foreground until Ctrl+C or authenticated stop. An optional `--duration` accepts 1–86400 seconds.
2. The two synthetic projects have independent directories and initial reviewed memory. Select Alpha. Enter a title, choose automatic routing and the sum operation, then use `8, 3, 5, 1` as input.
3. **Создать задачу** records a proposal. It does not launch anything. Read the proposed profile and reason.
4. **Выполнить один раз** issues a grant for the exact snapshot and runs a deterministic test adapter. Result `17` appears with status **На проверке**.
5. **Проверить и принять** runs the independent gate. The task becomes **Завершено** and the reply is received by this UI session. Receipt confirms delivery to the client, not human reading or native model reasoning.
6. Select Beta and choose **Ручной выбор → Grok 4.7 High**. With sort input `9, -1, 4`, the expected test output is `[-1, 4, 9]`. This is a simulated Grok route, not a Grok model call.
7. Add a memory proposal in Alpha and accept it. Switching to Beta must not reveal that note.
8. Create an eight-second task and press emergency stop while it runs. The cooperative test worker terminates; no new launch is allowed. **Снять остановку** does not recreate grants or rerun cancelled tasks.

The maximum/economy/recommendation presets affect the selected profile. Recommendation and manual proposals need the same explicit run action. Council is stored as a plan; multiple independent native opinions are not implemented in this MVP. The UI states that limitation rather than reporting simulated consensus.

## Handoff, limits and audit

After a known result, **Передать задачу…** creates a new proposal for the selected participant. Project, initiating session, root task and context remain attached. A new grant is required. The parent is marked handed off; the number of hops is bounded. An unknown in-flight outcome cannot be handed to a replacement executor.

The **Лимиты и доступ** screen changes project limits and issues a least-privilege participant key. The default day is UTC. Numeric cost/reservation accounting is tested without real expenditure; initial mock quotes are zero and no provider API is enabled. Unknown model expenditure is never inferred to be zero. Global caps can be configured through the owner RPC API.

The **Журнал** contains state transitions and their identifiers, not credentials or prompts. Detailed task context stays in the private project snapshot store.

## Local MCP from an existing agent session

The local bridge can be configured as a stdio MCP server in a client that supports it. Installing it into an actual agent client is a separate user action; the demo does not edit any client configuration.

1. In the owner UI issue a participant key for one project. Save it to a private file with permissions `0600`, outside the repository.
2. Configure the MCP client to launch the following command using absolute paths:

```text
node /absolute/checkout/src/cli.ts mcp --state-dir /absolute/private/state-directory --token-file /absolute/private/participant.token
```

3. The participant uses `bridge_submit_task`, then an owner explicitly runs and validates the proposed synthetic task in the UI.
4. `bridge_await_result` waits at most 25 seconds and returns either a result or `pending`. It returns to the same tool session that created the task. `bridge_ack_result` explicitly confirms receipt.

Available tools include status, task submission/read, project memory/proposals, claim/complete of owner-approved native tasks, await/ack of replies, bounded public GitHub reads and numeric receipt preparation. Model tools cannot issue grants, change policy or register projects. An owner token is rejected by the MCP entry point. Participant keys can be revoked in the UI after issuance or using the owner RPC command.

A broken MCP connection does not restart its task. A new process has a new session binding and cannot pretend to be the previous session. Resuming a disconnected native session is not implemented. There is no automatic injection into arbitrary active ChatGPT/Dots/Cursor chats.

## Owner CLI and RPC

`npm run bridge -- help` lists commands. `status` prints current local state. `rpc --method <name> --input <json-file>` performs one local operation; use `--state-dir` to select private state. CLI defaults to the local owner's token; external/model clients must use separately issued scoped keys. `AGENT_BRIDGE_TOKEN` or `--token-file` selects an explicit credential.

Relevant methods are defined in `src/rpc.ts`. They include project registration/policy, task create/approve/claim/run/validate/cancel/handoff, result submission, bounded attempt transitions, manual reconciliation, project memory, session delivery, `stop` and `resume`. There is no general shell, arbitrary callback URL or public GitHub ingestion endpoint.

## Privacy, durability and boundaries

State is outside the checkout. Files use owner-only permissions. `control.sqlite` stores task metadata, credentials' hashes, grants, attempts, budgets and delivery state. Full task snapshots/results and each project's memory live under private project-specific directories. This local MVP does not encrypt these files; use host disk encryption and appropriate OS permissions. It does not defend against a privileged process running as the same OS user.

Approved grants are bound to a snapshot hash, project, revision, profile, expiry and stop epoch, and authenticated by the issuer key. Changes to the snapshot, rules or SHA prevent execution. A grant is consumed transactionally with attempt creation and reservation.

If a launch may have occurred, lease expiry produces **UNKNOWN**, never a blind retry. A cancellation request is distinct from confirmed termination. The mock runner cooperatively confirms its own termination. A real provider adapter will need verifiable cancellation and an actual sandbox; worktrees alone are not an isolation boundary.

When reviewing an UNKNOWN attempt, the owner can record evidence and its accounted cost. This is a manual reconciliation entry, not an automatic proof that an external process stopped. No autonomous external executor is enabled in this release.

The implementation follows the local subset of the [unified RFC](https://github.com/vasiliys961/agent-bridge/issues/3#issuecomment-7454041335) and [ChatGPT's review](https://github.com/vasiliys961/agent-bridge/issues/3#issuecomment-7454270911). Autonomous provider launchers, cloud Relay, encrypted remote storage, consensus execution and portable cloud-chat wake-up remain future work requiring separate verification and authorization. See [the verified native Codex/GitHub path](NATIVE-CHATS.md).
