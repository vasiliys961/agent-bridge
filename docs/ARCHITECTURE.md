# Phase 2 local implementation map

The approved RFC is discussed in [Issue 3](https://github.com/vasiliys961/agent-bridge/issues/3). This document describes the implemented local subset.

```mermaid
flowchart LR
  UI[Owner UI / CLI] --> Core[Authenticated Bridge Core]
  MCP[Scoped initiating MCP session] --> Core
  Core --> Router[Deterministic Router]
  Core --> Control[(Control SQLite)]
  Core --> Project[(Project snapshots and memory)]
  Router --> Runner[Bounded synthetic adapter]
  Runner --> Gate[Independent validation]
  Gate --> Outbox[Session-bound outbox]
  Outbox --> MCP
  Outbox --> UI
```

| Module | Responsibility |
|---|---|
| `domain.ts` | TaskSpec, states, typed profiles and bounds |
| `security.ts` | Credential hashing, HMAC, immutable writes, canonical hashing and path checks |
| `core.ts` | Registry, grants, attempts, reservations, memory, audit and delivery |
| `router.ts` | Explicit model profiles and explainable selection without hidden fallback |
| `runner.ts` | One deterministic synthetic attempt with cooperative stop; no external model/code execution |
| `rpc.ts` | Closed method dispatch; no command evaluation |
| `server.ts` | Ephemeral loopback HTTP, bearer authentication, Host/Origin checks and CSP |
| `mcp.ts` | Scoped stdio tool calls and same-session result receipt |
| `connect.ts` | Project-scoped MCP and a separately selectable Codex profile; no global-default changes |
| `github.ts` | Strict numeric proposals from an owner-bound public Issue; safe receipt preparation without automatic posting |
| `cli.ts` | Foreground, time-limited entry points; no installation of a service |
| `web/` | Owner-facing chat, reviewed memory, limits and stop |

## State and atomicity

A task is a versioned immutable snapshot; mutable state remains in Control DB. Snapshot bytes are checked against their stored digest before every consequential task operation. Orphaned prepared files cannot authorize execution.

Grant verification, state checks, limits/reservation and PREPARED creation use `BEGIN IMMEDIATE`. LAUNCHING is persisted before the simulated external boundary. Lease expiry on LAUNCHING/RUNNING becomes UNKNOWN; PREPARED expiry is known not launched and becomes FAILED. There is no lease takeover that repeats an uncertain action.

Attempts carry an incrementing task fence and worker identity. Results bind the task hash, base SHA, requested profile and confirmed mock backend. Validated results enter the session outbox only once. Delivery state is distinct: PENDING, SENT, ACKNOWLEDGED.

Memory changes are proposals. Owner acceptance uses a per-project transactional expected-version comparison. Memory text never changes policy. Grants and task snapshots retain pinned context/rule versions; handoff creates a new bounded proposal and new authorization.

## Security limits

Authentication establishes the principal; authorization checks project and operation. Owner-only grant issuance is not exposed as an MCP model tool. All SQL parameters are bound. UI renders untrusted content with `textContent`, not HTML. Filesystem paths from prose are never executed; relative path resolution rejects traversal and symlink escape. Registered roots may not overlap each other, the private state directory, or a shared Git common-dir.

Autonomous provider launchers, remotely reachable HTTP, Relay, shell execution and persistent scheduling are absent. A real Codex caller session can claim and compute an owner-approved deterministic task over MCP; its result is marked non-simulation and independently checked. Mock results remain marked simulation. Native model identity is caller-reported; a separate CLI pilot records actual invocation and tool traces. These checks do not establish arbitrary code-runner isolation, active cloud-chat injection or clinical correctness.
