# Real Codex + local MCP + public GitHub — 2026-12-06

## Live execution

A disposable real Codex CLI session used the existing ChatGPT sign-in. The CLI was explicitly configured with `gpt-6.2-sol` and medium reasoning, read-only sandbox, no shared daemon and ephemeral conversation storage. No separate provider API key was supplied. Provider-attested effective model metadata was not returned; the configured model and caller-reported model are distinguished from that stronger claim.

The public input was the owner-approved numeric proposal in [Issue 4](https://github.com/vasiliys961/agent-bridge/issues/4#issuecomment-7454823593). A separate local controller granted only the exact task hash after confirming sum, input `[8, 3, 5, 1]`, empty context, session execution and the Codex Medium profile. The model could not issue its own grant.

Observed completed MCP calls, in order:

1. `bridge_github_tasks`
2. `bridge_submit_task`
3. `bridge_claim_task`
4. `bridge_complete_task`
5. `bridge_await_result`
6. `bridge_ack_result`
7. `bridge_github_result`

The real model computed `17`. The deterministic Gate verified it. The task reached `completed`, its result had `simulation: false` / `native-session:codex`, and the originating session's outbox entry reached `ACKNOWLEDGED`. There were no command-execution, file-change or native web-search items in the CLI trace. The allowed GitHub read occurred through the Bridge MCP tool. CLI exited successfully; no extra worker or model was left running.

Observed CLI usage was input 249748 tokens, including 233344 cached input tokens, and output 634 tokens. These are the CLI's accounting fields across the tool sequence, not a currency estimate. Currency cost was not reported. Bridge keeps the caller's cost unknown rather than substituting zero. Model usage belongs to the existing Codex/ChatGPT session allowance.

Detailed traces and native conversation identifiers remain in private local storage. The public numeric receipt contains no credentials, paths, native session IDs or private context.

## Persistent connection

The project has ignored local MCP configuration plus a dedicated selectable `agent-bridge` Codex profile. `codex --profile agent-bridge mcp get agent_bridge --json` confirmed an enabled stdio server with a scoped credential-file argument. Existing global defaults and other projects were not modified. Project-only configuration may require a trusted project; the explicit profile avoids relying on project discovery in the CLI. Existing running chats were not interrupted or forcibly reloaded.

## User interface and lifecycle

The optional HTTP control room now runs in the foreground until Ctrl+C or authenticated `bridge stop`. No 15-minute deadline is imposed by `start`, `serve` or `demo`; an explicit `--duration` is still available for tests. MCP does not depend on the HTTP process. Closing the control room is distinct from the persistent emergency stop for task execution.

## Regression evidence

The final isolated suite passed **43 tests, with no failures or skips**, and TypeScript checking passed. New cases cover real-session result contracts, separate GPT-originator/Codex-executor routing, private profile installation and credential rotation, rejection of unverified higher reasoning labels, bounded public GitHub parsing, owner-only server stop and duplicate control-room prevention.

The actual web interface was exercised in a separate temporary Chrome with external browser requests blocked. Existing mock examples, memory isolation, manual routing and stop/resume passed at 320/375/768/1440 widths without page errors. A separate **simulated contract fixture**, not another model call, checked the native-task approval button and the UI's unknown-caller-cost label. Browser and test HTTP processes were closed afterward.

The public live-test result is [recorded in Issue 4](https://github.com/vasiliys961/agent-bridge/issues/4#issuecomment-7455089524). Publishing used the existing connected GitHub tool under the owner's explicit synthetic-pilot authorization.

## Scope limits

The live test proves the Codex native-session route and the public GitHub numeric input path. It does not prove that arbitrary code tasks can run safely, that a private or encrypted cloud channel is available, or that an Issue comment wakes an inactive ChatGPT/Dots chat. Cloud participants must use their existing GitHub tools to post/read safe messages. Automatic publishing and polling remain disabled. The local `gh` credential was unavailable; the existing connected GitHub tool is used for the authorized public report.
