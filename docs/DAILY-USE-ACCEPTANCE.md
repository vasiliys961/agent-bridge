# Daily-use acceptance — 6 December 2026

Release 0.4, built on the preserved `65e922c` native-pilot baseline. Runtime and credentials stay local. No medical project, Preview, cloud Relay, paid API, enabled LaunchAgent or permanent autonomous worker is part of this acceptance.

## Automated and isolated checks

- `npm ci --ignore-scripts`: three locked development packages, audit reported no vulnerabilities at installation time. Runtime has no external package dependency.
- `npm run typecheck`, `node --check web/app.js`: passed.
- `npm test`: **49/49**, no skipped tests. Covers project/session isolation, exact grants, duplicate messages/results, UNKNOWN/fencing, cancellation, money/run caps, reviewed memory, credential reuse/explicit rotation, configured effort binding, text-report owner review, relocation, local server identity and HTTP/MCP delivery. Loopback tests require permission to bind an ephemeral local port; the sandbox-only run failed with EPERM and the authorized isolated run passed.
- Isolated headless browser: automatic sum, manual mock Grok sort, memory review and two-project isolation, emergency stop/resume, native approval controls, text-report manual review, honest unknown-cost display, layouts at 320/375/768/1440, no JavaScript errors or external requests. Native results in this browser check are contract fixtures; no model is called by the browser test.
- Mac launcher source compiled with the system `osacompile` in a temporary directory. The installer prepares a disabled plist outside LaunchAgents and never bootstraps it. Actual installation/path checks are recorded in the public acceptance comment after local migration.

## Actual native/cloud participants

This is a manually initiated finite test, not background polling or portable native-chat injection.

| Step | Evidence |
|---|---|
| ChatGPT originated numeric proposal from its existing chat | [sort proposal](https://github.com/vasiliys961/agent-bridge/issues/4#issuecomment-7455806244) |
| Авдей originated numeric proposal from its existing Dot chat in Safari | [sum proposal](https://github.com/vasiliys961/agent-bridge/issues/4#issuecomment-7455798088) |
| Real Codex Medium read both proposals through local MCP | One finite Codex CLI run with existing ChatGPT login, requested `gpt-6.2-sol` / medium, no provider API key |
| Local trusted controller approved exact fixtures only | Inputs, profile, operation, empty private context and execution contract checked before each grant |
| Native computation and independent Gate | Sum **15**, sort **[1,1,4,7]**; both `simulation=false`, completed |
| Reply in originating Codex transport | Two deliveries `ACKNOWLEDGED` in the same native session |
| Local GitHub CLI published and read back validated results | [ChatGPT result](https://github.com/vasiliys961/agent-bridge/issues/4#issuecomment-7455875310), [Dot result](https://github.com/vasiliys961/agent-bridge/issues/4#issuecomment-7455885658) |
| ChatGPT read the answer and responded in its original cloud chat | [ChatGPT ACK](https://github.com/vasiliys961/agent-bridge/issues/4#issuecomment-7455889071) |
| Dot read the answer in its original chat | Pending final UI check; publication alone is insufficient evidence |

The actual CLI trace contains no shell-execution, file-change or native web-search items. GitHub reads were performed by the MCP tool. Caller-reported model metadata is not provider attestation. Money remains **unknown**, not zero; the existing subscription quota was consumed. Private session identifiers, paths, detailed traces and tokens are not published.

GitHub CLI authorization was valid using the existing OS Keychain outside the execution sandbox. The earlier apparent failure did not require a new token or account change. Public comments still supply no execution authority, even when the GitHub author is allowlisted.

## Working and unconfirmed capabilities

Working: local owner controls and emergency stop; optional web server with explicit start/stop and duplicate protection; stdio MCP without HTTP; isolated registration/memory/tasks/policy; deterministic route recommendations/manual choice; exact approved native Medium execution; numeric Gate; owner-reviewed text reports; durable delivery/outbox records; explicit synthetic-only GitHub publishing and no-blind-retry protection.

Configured/contract-tested, not independently live-tested: native High/Extra High clients; arbitrary real coding outcomes under the report contract; default desktop/IDE MCP reload into an already active chat. Routing to ChatGPT/Dot/Grok/Cursor expresses a recommendation; it does not install a native execution adapter for those models. Paid third-party APIs remain disabled and Composer is excluded.

Not implemented/activated: perpetual polling/auto-execution; waking sleeping chats; durable MCP reconnection to the previous chat binding; encrypted remote project context; cloud Relay; automatic council opinions; direct provider billing or subscription-quota reporting; Hub/medical app integration; process-wide cancellation of native actions outside Bridge. See [polling/delivery design](POLLING-AND-DELIVERY.md) and [Hub boundary](HUB-INTEGRATION-BOUNDARY.md).

Only the manually run `scripts/verify-native-cycles.mjs --confirm-subscription-run` invokes a real model for acceptance. `npm test` stays offline/synthetic and never starts model automation. The acceptance script recognizes only the two fixed public fixtures and stops within three minutes.
