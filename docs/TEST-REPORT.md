# Local MVP verification — 2026-12-06

Tested on the isolated `codex/phase2-20261206` checkout with Node.js 24.5.0 and TypeScript 5.9.3. SQLite emits its expected experimental-feature warning on this Node version. No warning was treated as a successful test.

## Automated checks

- `npm ci --ignore-scripts --offline` from an already populated development cache: successful; no runtime dependencies.
- `npm run typecheck`: successful.
- `npm test`: **32 passed, 0 failed, 0 skipped**.
- `node --check web/app.js`: successful.
- `git diff --check`: successful for tracked changes.

The tests use disposable synthetic project directories. They cover automatic/manual routing, exclusion of Composer and paid profiles, token revocation, exact replay and changed payloads, grant expiry/signature/task binding, project/session authorization, immutable snapshots, symlink escape, changed rules/SHA, Git common-dir aliases, UNKNOWN after restart, fencing, independent validation, delivery receipts, memory conflicts, run/budget/parallel limits, stop/resume, cancellation, handoff bounds and public Issue prompt injection treated as data.

HTTP integration verifies bearer credentials, a hostile Origin, a hostile Host sent using a raw HTTP request, private-file route rejection, a complete task/validation/receipt flow and rejection of arbitrary method names. The Node fetch client normalized the attempted Host override in an earlier test; the final test uses `node:http.request` so the hostile header actually reaches the server.

MCP integration launches a real local stdio subprocess with a scoped participant key, creates a task, receives its validated synthetic result through the same initiating session and explicitly acknowledges delivery. It verifies that the participant cannot issue an execution grant. A separate lifecycle test shuts down a temporary server during an active mock task and confirms cooperative cancellation and a closed listener.

The managed execution sandbox initially denied the ephemeral HTTP listener. The full suite was subsequently run in an authorized isolated local process. The HTTP test remains present and enabled.

## Browser demonstration

An isolated headless Chrome exercised the actual owner interface. All non-localhost requests were blocked.

1. Alpha: automatic Codex Medium profile; sum of `8, 3, 5, 1` produced `17` using `mock:codex`.
2. The independent gate accepted the result.
3. A memory proposal was reviewed and accepted in Alpha; Beta did not display that note.
4. Beta: manual Grok High profile; sorting `9, -1, 4` produced `[-1, 4, 9]` using `mock:grok`.
5. Emergency stop cancelled an eight-second attempt. Resuming did not create another attempt.
6. Layout fit at widths 320, 375, 768 and 1440 pixels without horizontal document overflow.
7. No page JavaScript errors or external requests were observed.

The final demonstration had two SUCCEEDED attempts and one CANCELLED attempt, each with zero synthetic cost. Its temporary browser and HTTP server were closed after verification.

## Interpretation

These are tests of a local coordination MVP with deterministic adapters. They do **not** verify native Codex/Grok/Cursor execution, custom cloud connectors, model quality, delivery into actual ChatGPT/Dots chats, paid-provider billing, production sandbox isolation, encrypted storage or clinical correctness. Those capabilities remain disconnected or unverified.

No medical repositories, active development sessions or Preview services were modified. No LLM/provider calls, deployment, Relay, daemon, schedule or persistent polling were started.
