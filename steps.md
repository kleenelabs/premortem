# premortem: steps

Source of truth for scope: `prd.md` (moves to `docs/PRD.md` in step 0.1). Working rules: `CLAUDE.md`.
Legend: `[ ]` todo, `[x]` done. Phase 0 is detailed; later phases are outlines and get detailed after the spike decision.

## Open items (need user input)

- [x] **S2 target account:** done 2026-12-18: a throwaway deployer was funded by the user from their wallet (the faucet failed) and `MirrorTarget` was deployed on devnet. See `docs/DEVNET.md`.
- [ ] **Network endpoints:** find mainnet/devnet GraphQL + archive URLs in official Mina / o1Labs docs. Ask the user if not found.
- [ ] **npm names:** check whether `premortem` / `@premortem` are free; if not, pick another scope.
- [ ] **Git:** who makes the first commit (repo has no commits yet).

---

## Phase 0: Spike (2-3 days)

Goal: answer "does Approach A work?" Do not write UI. Do not build core yet.

### 0.1 Scaffold
- [x] pnpm workspace (`packages/core`, `packages/cli`, `packages/web` placeholders, `spikes/`)
- [x] `.nvmrc` with Node `>=22.19.5` version, `engines` in root `package.json`
- [x] strict `tsconfig`, vitest, `.gitignore`
- [x] MIT `LICENSE`
- [x] move `prd.md` -> `docs/PRD.md`
- [x] fill the commands section in `CLAUDE.md`

### 0.2 Install o1js and inspect the real API (about 30 min, do this first)
- [x] install `o1js@3.1.0` exactly (no caret); record the real `engines` field
- [x] read `local-blockchain.js`, `transaction-validation.js`, `errors.js`, `fetch.d.ts` under `node_modules/o1js/dist/node/lib/mina/v1/`
- [x] **list every method the low-level `Ledger` object really exposes** (type definitions + bindings). The PRD lists only `create`, `addAccount`, `applyJsonTransaction`, `getAccount`. If a method exists that can write appState / permissions / VK directly, the seed transaction hack may not be needed. Note it in `SPIKE_RESULTS.md`.
- [x] check each of the 7 PRD findings (PRD Technical Plan §2) against the source; write mismatches down
- [x] confirm the 39 error codes (all present; 6+ more exist, see SPIKE_RESULTS) list against `errors.js`

### 0.3 Network config
- [~] `config/networks.json` written; mainnet URL unconfirmed, archive unreachable. `config` file with mainnet/devnet GraphQL + archive endpoints from official docs (no hardcoding in logic)

### S1: does `applyJsonTransaction` verify signatures / proofs? (most important)
- [x] script in `spikes/s1-*.ts`: seed-style tx with a fake signature, applied directly to `Ledger`, skipping the JS `verifyAccountUpdate` layer
- [x] FAILED: OCaml verifies fee payer and account update signatures. success: it changes a hacked account's appState and permissions
- [x] also test: wrong/missing signature, and what error comes back
- [x] result decides A vs B (A as written is dead, see SPIKE_RESULTS) (risk R1)

### S2: full mirroring of a real account
- [ ] fetch a real devnet zkApp account with `fetchAccount` (appState, permissions, VK, etc.)
- [ ] mirror it into a local `Ledger` (add account, then seed tx: loosen permissions, write fields, write real permissions last)
- [ ] success: `getAccount` matches chain state, except nonce/actionState
- [ ] record which fields could not be mirrored and why

### S3: simulating real failing transactions
- [ ] build txs on `LocalBlockchain` that deliberately fail: appState precondition, permission error, insufficient balance
- [ ] run them on the mirrored ledger; success: expected error code comes back per account update
- [ ] check how `Cancelled` shows up for the other account updates

### S4: network state
- [x] build `networkState` JSON from `fetchLastBlock` data (start from `defaultNetworkState`)
- [x] success: `Protocol_state_precondition_unsatisfied` and `Valid_while_precondition_unsatisfied` trigger correctly

### 0.9 Report and STOP
- [x] write `spikes/SPIKE_RESULTS.md`: per spike result, problems, the 0.2 findings, and an A/B recommendation
- [x] **stop and report to the user.** The A/B decision is made with the user's approval.
- [ ] write the phase summary here, then detail Phase 1 based on the decision

---

## Phase 1: Core (about 2 weeks)

Approach A' (key aliasing). Pipeline: `parse -> fetch -> alias -> mirror -> preflight -> apply -> explain -> diff`, entry `simulate(tx, opts)`.
Design notes: `StateSource` is injectable (GraphQL in production, in-memory in tests). o1js has a global active instance, so `simulate()` calls are serialized with a mutex. Scenarios for tests are generated live on a proof-enabled `LocalBlockchain`; recorded JSON fixtures come with Phase 4.

- [x] 1.0 Package scaffold: `packages/core` (`@premortem/core`), vitest config (serial, long timeouts)
- [x] 1.1 `types.ts`: `SimulationResult`, `Failure`, `Normalization`, `PreflightCheck`, `AccountDiff`, `StateSource`
- [x] 1.2 `parse.ts`: string/object input, shape validation, account collection, clear errors (F1)
- [x] 1.3 `source.ts`: `StateSource`, `GraphqlSource` (config endpoints, fallbacks), `InMemorySource` (F2)
- [x] 1.4 `alias.ts`: alias keys, JSON rewrite, map-back for output
- [x] 1.5 `mirror.ts`: scratch `LocalBlockchain`, add accounts, seed fields then permissions, real network state (F3)
- [x] 1.6 `preflight.ts`: fee payer nonce, account nonce, actionState, provedState, receiptChainHash; neutralize on the copy and report (F4)
- [x] 1.7 `apply.ts`: rewrite, re-sign, apply, parse failure output into structured failures, group `Cancelled`
- [x] 1.8 `explain/`: explainer per known code (39 PRD codes + 6 found in Phase 0 + pre-flight-only codes + unknown fallback) (F5)
- [x] 1.9 `diff.ts`: before/after per account, alias mapped back (F6)
- [x] 1.10 `index.ts`: `simulate()` + mutex, assumptions and limitations in the result
- [x] 1.11 Tests: explainer coverage test, e2e scenarios (success, stale appState, nonce, permission, balance, network preconditions, missing fee payer)
- [x] 1.12 Known gaps recorded: custom tokens (R5), accounts created by the tx, timing/delegate mapping edge cases
- [x] 1.13 Phase 1 summary, then stop for review

Accept: fixture tests green. **Met: 73 tests green (+5 live mainnet tests behind `PREMORTEM_NETWORK_TESTS=1`).**

## Phase 2: CLI (3-4 days)

`premortem check <file|-> --network <mainnet|devnet|url> [--json] [--verbose] [--no-color]`.
Exit codes: `0` success, `1` the transaction would fail, `2` tool error **or no verdict** (bad input, network error, `unsupported`). A CI pipeline must never go green on "don't know".
`--json` prints one versioned envelope for every outcome, including errors: `{ schemaVersion, status: success|failed|unsupported|error, exitCode, result|null, error|null }`.

- [x] 2.0 Build setup: `development` export condition (tests and dev run from `src`), `tsc -b` build to `dist`, `bin/premortem.js`
- [x] 2.1 Argument parsing, `--help`, `--version`, stdin (`-`), clear usage errors
- [x] 2.2 Human output: verdict, failures (summary / expected / actual / likely cause / fix, `Cancelled` grouped), account update table, diff, normalizations, assumptions, limitations; no color when not a TTY or `NO_COLOR`
- [x] 2.3 `--json` envelope (F7)
- [x] 2.4 Exit codes (F7)
- [x] 2.5 Tests: formatting, every exit code, stdin, real core through the CLI (failed and success), the built binary
- [x] 2.6 GitHub Actions example, verified step by step locally
- [x] 2.7 CLI README
- [x] 2.8 Phase 2 summary, then stop for review

Accept: CI example runs. **Met locally** (the workflow file is valid YAML and its simulate step was run through `examples/github-actions/run-locally.sh`); the workflow itself has not run on GitHub.

## Phase 3: Web (1-1.5 weeks)

Design: Claude Design canvas "Flatline" (light default, dark swaps the same tokens): verdict banner with the ECG trace, sidebar (call tree + problems), result column, right rail, 900 px breakpoint to mobile. Spec pages in the canvas: tokens, component inventory, interaction notes. Implementation: Next.js 16 App Router, React 19, TypeScript; the design's own CSS ported as-is (no Tailwind, the handoff note mentions a React + Tailwind package but it is not in the canvas, only the HTML prototype is).

Decisions
- Simulation runs **server side** in a route handler (`POST /api/simulate`); o1js and WASM never reach the browser. Response streams NDJSON (`stage` events, then `result` or `error`) so the "running" screen shows real stages. Nothing is logged or stored.
- The client never imports `@premortem/core` at runtime (it pulls o1js); types only.
- Nesting (`callDepth`), row details and the JSON snippet come from the submitted tx JSON, not from `SimulationResult` (as the interaction notes say).
- **Custom GraphQL URL is an SSRF risk on a hosted server.** Off unless `PREMORTEM_ALLOW_CUSTOM_URL=1` (on in `next dev`); private, loopback and link-local addresses are blocked unless `PREMORTEM_ALLOW_PRIVATE_ENDPOINTS=1` (on in `next dev`).
- Examples run on a small **built-in demo chain** (deterministic accounts, no proofs), labeled "demo chain", because the example transactions cannot exist on mainnet.

- [x] 3.0 Core: `onProgress` stage callback in `simulate()`
- [x] 3.1 Scaffold `packages/web` (Next 16, fonts, tokens/CSS ported, theme toggle without flash)
- [x] 3.2 Server: input validation + size cap, endpoint policy (SSRF), in-flight cap, NDJSON streaming, demo chain
- [x] 3.3 Client lib (pure, tested): tx validation messages, summary splitting, expected/actual split, account update detail, JSON snippet locator, trace builder, MINA formatting
- [x] 3.4 Components: TxInput, NetworkSelect, StageProgress, VerdictBanner (+trace), FailureCard, ExpectedActual, AccountUpdateTree/Row, chips, KeyChip, DiffTable, TransparencyPanel, ErrorState, Sidebar, Rail
- [x] 3.5 Behaviour from the interaction notes: failure ⇄ tree jump and flash, folding, keyboard shortcuts, focus and `aria-live`, reduced motion
- [x] 3.6 Screens: empty, invalid, running, failed (one / several), success, no verdict, network error, unexpected error; desktop and mobile; light and dark
- [x] 3.7 Tests: lib units, route handler (validation, policy, streaming, errors), build passes
- [x] 3.8 Run it for real and look at it (browser), against the demo chain and live mainnet
- [x] 3.9 Phase 3 summary, then stop for review

Accept: demo with real devnet transactions. **Partly met:** shown on the built-in demo chain and on live mainnet; not on devnet (no funded devnet account, the devnet node is flaky).

## Phase 4: Validation (3-4 days)

**What can and cannot be measured (checked 2026-12-17).** The PRD metric is "95%+ agreement on real mainnet transactions". It needs each transaction **and the account state at the moment it was sent**. Neither is available:
- the mainnet node keeps ~290 blocks (about 14 hours) and in that window held **1** zkApp command; the devnet node answered "could not obtain best chain from transition frontier";
- a node serves the *current* account state only, and the archive endpoints did not answer (see Phase 0), so there is no historical state to replay against;
- the node's GraphQL transaction shape differs from `tx.toJSON()`, so it would also need a mapper (that is PRD Phase 6, load by hash).

So the real-transaction metric is **not measurable now**, and I will not invent one. What is measured instead: **differential conformance against the Mina ledger itself.** Random but reproducible scenarios (seeded) are run twice: (a) the real ledger code applies the signed transaction to real accounts, natively, no aliasing: the reference; (b) `simulate()` gets the unsigned JSON and a snapshot of the same state. Verdict, failure codes and diff must agree. This tests what is actually risky in our design (aliasing, mirror, normalizations, pre-flight, explainers' inputs), not data fetching.

- [x] 4.1 Harness: scenario generator (seeded), reference run, `simulate()` run, comparison (verdict, root failure codes, diff)
- [x] 4.2 Scenario families: payments (incl. new accounts, with and without creation fee, underfunded), app state edits (signature / none auth, all permission variants), preconditions (state, balance, isNew, nonce; matching and not), network and `validWhile` preconditions, delegate updates, stale fee payer nonce, state changed by someone else before the snapshot, 1-4 account updates per tx
- [x] 4.3 Run, investigate every disagreement, fix the bugs it finds (or document the difference)
- [x] 4.4 Report: `docs/CONFORMANCE.md` (generated) + regression test with a fixed seed range
- [x] 4.5 Real-data gap written down with the options to close it
- [x] 4.6 Phase 4 summary, then stop for review

Accept: PRD asks for 95%+ on real transactions. **Cannot be met as written.** The differential rate is reported instead, with the gap stated.

## Grant application
Builder Grant: demo + repo + conformance report.

## Phase 6: Load by tx hash (done before Phase 5, because the MCP server uses it)
A public Mina node can only answer for pending transactions (its pool) and for the blocks it still holds (about 290, roughly 14 hours). Older transactions need an archive source that is not reachable today; that limit is stated in the error, not hidden.

- [x] 6.1 `findTransaction(hash, endpoints)`: pool first, then the recent blocks; clear errors (bad hash, not found, network)
- [x] 6.2 `simulateByHash()`: result says where the transaction came from; a transaction that is already included gets a limitation ("replayed against today's state")
- [x] 6.3 CLI: `premortem check --hash <hash> --network mainnet`
- [x] 6.4 Web: paste a hash into the input; the server looks it up
- [x] 6.5 Tests offline (stubbed node), including the real recorded transaction found by its hash

## Phase 5: MCP (about 1 week)
Server over stdio (`@modelcontextprotocol/sdk`), package `@premortem/mcp`, bin `premortem-mcp`. Tools: `simulate_transaction` (JSON or hash + network), `explain_failure` (a Mina failure code -> what it means, causes, fix; also for codes copied from a node or explorer), `get_transaction` (hash -> tx JSON). Custom endpoints are refused unless `PREMORTEM_MCP_ALLOW_CUSTOM_URL=1`: the caller is a model that can be talked into things.

- [x] 5.1 Server with the three tools, structured output plus a readable report
- [x] 5.2 Errors come back as tool errors with a reason, never as a fake result; `unsupported` is never presented as success
- [x] 5.3 Tests: tools through a real MCP client over stdio, with injected simulation and with the real child process
- [x] 5.4 README: how to add it to Claude Code (`claude mcp add`), what each tool returns
- [x] 5.5 Phase summary, then stop for review

Accept: callable from Claude Code (the config change is the user's to make; tested with an MCP client).

---

## Phase summaries
### Phase 0 (2026-12-17)
- Done: scaffold, o1js API inspection, endpoint config, S1, S4, `SPIKE_RESULTS.md`.
- S1 result: the OCaml ledger verifies signatures. Approach A (fake-signature seed) does not work.
- S2 on a real fetched account not done (devnet faucet errors, no mainnet zkApp found). S3 partly covered by the A' spike.
- Follow-up spike A' key aliasing: PASSED (proofs not verified by apply, state mirrors faithfully, nonce preconditions need reported normalization). Approach A' adopted per the user's rule; B is not needed.
- Left: confirm mainnet endpoint, update PRD error-code count (39 -> 45+) and appState size (8 -> 32), repeat S2 against a real fetched account, custom-token aliasing (R5).
- Problems: devnet node flaky, archive unreachable, faucet `broadcast-error`, shell `ls` is aliased to a hanging `eza` (use `command ls`).

### Phase 1 (2026-12-17)

**Done.** `@premortem/core` with `simulate(tx, { network | source })`:
`parse -> fetch -> alias -> mirror -> preflight -> apply -> explain -> diff`. 78 tests: 73 green by default, 5 live-mainnet tests (opt-in) also green.

- **Verified end to end:** success with a proof account update; stale appState precondition (names field, expected, actual); stale fee payer nonce and stale account nonce precondition (pre-flight); unauthorized edit (permission explained, `Cancelled` grouped under the root failure); underfunded sender; network state out of range; `validWhile` out of range; missing fee payer; payments that create accounts (with and without the creation fee); input validation; overlapping calls. Live: a real mainnet payment from a real block-producer account matched the mirror exactly and the balance diff was exact.
- **Explainers:** all 39 PRD codes + 6 found in Phase 0 + `Fee_payer_not_found`. Every code is exercised on a bare context (no crash, non-empty text); about 12 are also verified end to end, the rest only at that unit level.
- **Honesty built in:** result carries `normalizations` (alias keys, fee payer nonce, neutralized preconditions, network state), `assumptions` (proofs, signatures, pre-flight checks) and `limitations`. The mirror is compared to the chain field by field after seeding and any mismatch is listed. Custom tokens return `unsupported`, never `success`. No throwaway key appears in any output (tested).
- **Speed:** about 0.8 s against live mainnet, about 3 s on the test chain (includes creating the scratch ledger). Within the 5 s target.

**New facts since Phase 0**
- The ledger reports an underfunded sender (account update or fee payer) as `Overflow`, not `Source_insufficient_balance`. The `Overflow` explainer detects this and says so.
- The net balance change of the account updates must equal minus the creation fees of the accounts the transaction creates (1 MINA each). A payment to a new address without `fundNewAccount` fails with `Invalid_fee_excess`.
- `Bool` and `Field` both have `toBoolean()`; `UInt32` has no `toBigInt()`. Both tripped the generic converter in `util.ts`.
- o1js `Actions` is not exported; use `Reducer.initialActionState`.
- If the competing transaction comes from the same fee payer, a stale transaction fails with both the fee payer nonce failure and the appState failure. That is correct, not a bug.

**Known gaps (not done, on purpose or not reachable)**
1. **Custom tokens (PRD R5):** reported as `unsupported`. Needs token id re-derivation for aliased owners, and creating token accounts in the mirror.
2. **Real zkApp account from the chain:** only plain mainnet accounts were verified live. There was no real zkApp address (devnet faucet failed, none found on mainnet). The seed path for appState / permissions / VK is verified on a local proof-enabled chain only.
3. **Not verified end to end:** timing (vesting), delegate to another account, `actionState` / `provedState` / `receiptChainHash` preconditions beyond the unit level, and about 25 less common codes.
4. **Fixtures are generated at test time** from a local chain, not recorded JSON files. Recorded real-transaction fixtures belong to Phase 4.
5. **Not checked:** fee payer `validUntil`, transaction size limits (segments / events / actions; o1js does not export that check).
6. **Assumed:** account creation fee is the default 1 MINA, not fetched from the network. The receipt chain hash semantics (only compared when the nonce was not incremented earlier in the same transaction) are my reading of the protocol, unverified.
7. **Labels** are `AU #n (key)`: the transaction JSON does not contain contract method names.

**Left for the next phases:** Phase 2 CLI (`premortem check`, `--json`, exit codes 0/1/2; map `unsupported` and network errors to exit 2). Items 1-3 above before the Phase 4 conformance run.

### Phase 2 (2026-12-17)

**Done.** `@premortem/cli`, binary `premortem`: `premortem check <file|-> --network <mainnet|devnet|url> [--json] [--verbose] [--no-color]`, `--help`, `--version`.

- **Exit codes:** 0 success, 1 would fail, 2 tool error **or no verdict**. `unsupported` (e.g. custom tokens) and network errors exit 2 so a pipeline never goes green on "don't know".
- **`--json`:** one versioned envelope (`schemaVersion`, `status`, `exitCode`, `result`, `error`) for every outcome, errors included (on stdout, nothing on stderr in this mode).
- **Human output:** verdict, each failure with summary / expected / actual / likely cause / fix, `Cancelled` grouped under the real failure, account update table, what would change, every normalization with how it was checked, assumptions, limitations. No color when piped or `NO_COLOR`.
- **Build:** `pnpm build` (`tsc -b`) emits `packages/*/dist`. Packages expose a `development` export condition so tests and typechecking run on `src` without building; the binary runs on `dist`.
- **Tests:** 43 CLI tests (formatting, every exit code, stdin, JSON envelope, color, the real core behind the CLI for success and a stale transaction, and the built binary run as a child process). Whole repo: 116 offline tests green.
- **Verified live:** the built binary against mainnet with a real account: valid payment exits 0 with an exact balance diff, stale nonce exits 1, unreachable network exits 2 (text and JSON), bad stdin exits 2.
- **CI:** `examples/github-actions/premortem.yml` (fails the job on 1 and on 2, writes the report to the job summary, uploads the JSON) and `run-locally.sh` that runs the same step locally.

**Found and fixed on the way**
- `InMemorySource` needed explicit return types for declaration output.
- A bug in my first formatter deleted the `actual` line (a stray `pop()`); caught by reading the first real output, now covered by a test.
- The ledger may bump `permissions.*.txnVersion` on an account it touches (seen on a real mainnet receiver). I cannot confirm the real chain does the same, so it is not hidden: the human report folds such fields into one dim line and `--verbose` and `--json` show them.

**Not done / caveats**
1. The GitHub workflow has not run on GitHub; only its simulate step was reproduced locally. The example builds premortem from the repo because the packages are not published to npm (and `premortem` / `@premortem` availability on npm is unchecked).
2. `devnet` is flaky (Minascan node answered 3 of 4 probes earlier) so a devnet job can exit 2 on a network error. A retry option is not implemented.
3. The optional "machine-readable result" step in the example runs the simulation a second time.
4. Phase 1 gaps still apply: custom tokens, real zkApp account from the chain, timing/delegate end to end, fee payer `validUntil`, size limits.
5. Version is `0.0.0` and the packages are private.

### Phase 3 (2026-12-17)

**Done.** `@premortem/web` (Next.js 16 App Router, React 19): paste a tx, pick a network, see the verdict. Every state of the design exists: input, invalid input, running, failed (one or several causes), success with the diff, no verdict, network error, unexpected error; light and dark; mobile layout under 900 px.

- **Server:** `POST /api/simulate` streams NDJSON (`stage`, then `result` or `error`), so the running screen shows the real stages. No logging of the transaction, `Cache-Control: no-store`, body limit 1 MB, at most 6 simulations running or waiting (more get 429). o1js loads fine in the production build (`serverExternalPackages`).
- **Custom GraphQL URL is off on a hosted server** (SSRF) unless `PREMORTEM_ALLOW_CUSTOM_URL=1`; on in `next dev`. Even then names are resolved and private, loopback, link-local and metadata addresses are refused unless `PREMORTEM_ALLOW_PRIVATE_ENDPOINTS=1` (also on in dev).
- **Examples** run on a built-in demo chain (deterministic accounts, no proofs), labeled "demo chain". Four of them: would succeed, stale app state, not enough permission, several problems (nonce + stale state + creation fee + permission). `pnpm --filter @premortem/web examples` regenerates them.
- **Design implemented as drawn:** verdict banner with the ECG trace, failure cards with expected vs actual and the JSON snippet that points at the cause, "Also cancelled" chips, account update tree with folding and per-row details, failure ⇄ tree jump and flash, transparency panel, tabs (pre-flight checks, raw JSON with copy and download), sidebar call tree and problems list, right rail. The design's CSS was ported as is; no Tailwind.
- **Motion:** buttons lift on hover and press on click, icon buttons and sidebar nodes react, rows highlight on hover and flash when jumped to, content settles in block by block, the verdict trace is drawn left to right with the failed steps popping in, menus and details open with a short drop-in, the theme fades instead of snapping. All of it is off under `prefers-reduced-motion`. The transaction input's focus ring sits on the whole box (it was clipped by the box); boxes that clip get inset rings.
- **Tests:** 208 offline tests pass in total (web: client helpers, endpoint policy, handler including the four examples simulated for real on the demo chain). Production build run and the API exercised with curl (all four examples, live mainnet, error paths, headers). The failed-with-four-problems screen was looked at in a real browser in light, dark and a narrow window.

**Bug found by the examples and fixed in core (a Phase 1 gap)**
A signed update on an account that is not the fee payer is protected against replay by "increment nonce + nonce precondition". Pre-flight used to remove the nonce precondition, so the ledger reported a false `Zkapp_command_replay_check_failed`. Now the precondition is checked in pre-flight and moved to the mirror's nonce (reported as a normalization). Two regression tests.

**Not done / caveats**
1. **UI components have no automated tests** (no DOM test environment). Only the helpers behind them are unit tested. In the browser I checked the failed screen only; success, no verdict, network error, unexpected error and the running screen were not looked at (the data paths behind them are tested).
2. Not shown on **devnet**.
3. Cancel stops the browser stream; the server keeps working on that simulation until it finishes. There is no per-IP rate limit and no overall timeout, only the in-flight cap. A hosted deployment needs both, plus egress filtering (a DNS answer that changes between the check and the fetch is not covered).
4. Keyboard: ⌘/Ctrl+N may be reserved by some browsers; the button stays the main path. The mobile check ran at a 487 px viewport (Chrome's minimum window), not 390.
5. `next build` downloads Google Fonts, so it needs network. Not packaged for deployment (no Dockerfile, no hosting decision).
6. The demo chain's private keys are in the repo on purpose (public throwaway keys, hold nothing).
7. Phase 1 gaps still apply: custom tokens (`unsupported`), real zkApp account from a live chain, timing/delegate end to end, fee payer `validUntil`, size limits.

### Phase 4 (2026-12-17)

**The PRD metric was not met, and cannot be measured today.** "95%+ agreement with the chain on real mainnet transactions" needs each transaction and the account state at the moment it was sent. The mainnet node held 1 zkApp command in its 14-hour window, the devnet node was down, a node serves only current state, and the archive endpoints did not answer. I did not invent a number for it (details and the options to close the gap are in `docs/CONFORMANCE.md`).

**What was measured instead: differential conformance against the Mina ledger** (`packages/core/test/conformance/`). Seeded random scenarios, each run twice: the ledger applies the signed transaction natively to real accounts (reference), and `simulate()` gets the unsigned JSON plus a snapshot. Over **1000 scenarios** (seeds 1-1000):

| | Agreement |
|---|---|
| verdict | **100%** (1000/1000) |
| root failure codes | **99.9%** (999/1000; 1 known difference, below) |
| diff, when both succeed | **100%** (178/178) |

21 of the 46 known failure codes were produced and matched (preconditions of every kind, every `Update_not_permitted_*` that can be drawn without proofs or tokens, `Overflow`, `Invalid_fee_excess`, network and `validWhile`). Scenario families: payments (new accounts with and without the creation fee, underfunded), app state edits, signature / none / impossible / proof permission variants, vesting accounts, delegate, permissions, uri / symbol / votingFor, nonce increment, state/nonce/balance changed by someone else before the snapshot, fee payer that cannot pay.

**The harness found four bugs in premortem** (all fixed, each now covered):
1. A stale fee payer nonce was reported as `Incorrect_nonce`; the ledger says `Account_nonce_precondition_unsatisfied`. Renamed, explainer title adapts ("Fee payer nonce is wrong").
2. When the fee payer cannot pay the fee (and some other fee payer phase failures) the ledger throws an OCaml s-expression (`("Error: File ...: [[0,[[\"Overflow\"]]]]")`), which the parser did not understand, so `simulate()` answered "no verdict". Parser fixed, tested with the real message.
3. `receiptChainHash` precondition after a nonce increment of the same account in the same transaction: pre-flight said "not evaluated" and removed it, so a transaction the chain rejects was passed. Now left to the ledger copy.
4. `provedState` precondition after an earlier state edit in the same transaction: same false pass. Now tracked through the transaction (signature edit makes it false, a proof that writes every field makes it true).

**Is the harness able to fail?** Yes: with the earlier replay-protection bug put back, 60 seeds gave verdict 50/60 and codes 38/60, naming `Zkapp_command_replay_check_failed`. The change was reverted.

**Known difference (documented in the report):** a `receiptChainHash` precondition after a nonce increment that is itself *rejected* (permission) is listed as failed too; the transaction fails anyway, so the verdict is right and one extra code appears.

**Limits of this evidence (read before quoting the numbers)**
- The reference is the same ledger code, reached through o1js 3.1.0. It shares any mistake that is in that code, and it is not mainnet: protocol or version differences to the deployed network are invisible here.
- The generator is mine. It cannot find what it does not draw: 25 of 46 codes were never produced (tokens, verification keys, `Cancelled`, signed-command and supply codes, creation-fee-in-token and others), nor proofs, actions/events, more than 4 account updates, real zkApp contracts.
- Fetching and real traffic are not exercised (Phase 1's live mainnet tests cover plain accounts only).
- 100% on 1000 seeds is a statement about these 1000 scenarios.

**To close the real-data gap** (any one): an archive node or provider with historical account state; our own mainnet node with an archive; or an observer that simulates pending transactions as they appear and records the on-chain outcome later (weeks of mainnet traffic at today's volume, or devnet with a funded account and a deployed zkApp).

**Regression guard:** `conformance.test.ts` replays seeds 1-40 and requires full agreement (about 30 s). Full report: `npx tsx packages/core/test/conformance/report.ts 1 1000 docs/CONFORMANCE.md` (about 7 min). One seed: `npx tsx packages/core/test/conformance/one.ts <seed>`.

**Grant application:** the PRD ties the application to the 95% real-data figure. That figure does not exist yet; the honest package is the demo, the repo and `docs/CONFORMANCE.md` as it is.

### Phase 4b: real data (2026-12-17)

Question asked: is the project finished, and can we test with real data? **Not finished:** Phase 5 (MCP) and Phase 6 (load by hash) are not built, and the PRD's real-data metric is still unmeasured. Real-data work done:

- **Real zkApp accounts mirror exactly.** Three real mainnet accounts (a plain one, two zkApps with verification keys, filled appState and `proof` / `either` / `impossible` permissions) and one real **token account that is itself a zkApp** were fetched through `GraphqlSource` and mirrored with **0 mismatches** on balance, appState, permissions, verification key hash, uri, symbol, delegate, timing, votingFor. This closes the Phase 1 gap "real zkApp account from a live chain".
- **A real mainnet zkApp transaction** (block 582372: two proof updates, a signed update, a custom token) goes through the whole pipeline. It uses a custom token, which exposed that the engine had to support them, so:
- **Custom tokens are supported** when the token is owned by an account that takes part in the transaction and its parent is the default token. The alias token id is `derive(alias owner)`; token accounts (fields, balance, permissions) are minted into the mirror by an owner-approved child update, before the owner's real permissions are set. Otherwise the result stays `unsupported` with the reason. Conformance now includes token transfers, mints, overdrafts and new token accounts with and without the creation fee (325 of 1000 scenarios): verdict 100%.
- **GraphQL command -> `tx.toJSON()` mapper** (`transactionFromGraphql`). The node's shape is almost identical, so this is small. It is the first half of PRD Phase 6; looking a transaction up by hash is not built.
- **Recorded real fixture**: `packages/core/test/fixtures/real/mainnet-token-tx.json` (the command plus the 5 raw node responses) and `real-data.test.ts` replay it offline through the real `GraphqlSource` parsing.

**What the real replay does and does not prove.** The transaction was applied on chain 148 blocks earlier, and the state has moved. Replaying it now correctly fails, for exactly the right reasons, each checked by hand: fee payer nonce 7 vs 8; its slot window `1058400..1058484` is past (chain at `1059078`); the token account's nonce moved on; the transaction paid the creation fee of a token account that exists now (`Invalid_fee_excess`); and the account it initialised now requires a proof (`Update_not_permitted_app_state`). That shows real data (proofs, tokens, zkApp accounts, real GraphQL responses) is handled without crashing or inventing results. It does **not** show agreement with the chain: the state at send time is unknown, so there is nothing to compare the verdict to.

**What real data told us about the network.** In 290 blocks (about 14 hours) mainnet had exactly one zkApp command. Real zkApp traffic is too thin to build a conformance set from mainnet; devnet (with a funded account and a deployed zkApp) or an archive source is needed.

**Conformance after tokens (1000 scenarios):** verdict 100%, root codes 99.8% (998/1000; the two differences are the documented `receiptChainHash` after a rejected nonce increment), diff 100% (153/153).

**Still open**
- Phase 5 (MCP), Phase 6 (by hash: node lookup of included transactions only reaches the ~14-hour frontier).
- PRD real-data metric (needs historical state or devnet traffic).
- Tokens whose owner is not in the transaction, or whose parent is not the default token; verification-key and some token codes in conformance; actions/events; hosting.

### Phases 6 and 5 (2026-12-17)

**Phase 6, load by hash: done.** `findTransaction(hash, endpoints)` asks the node's pending pool first and then the blocks it still holds (290, about 14 hours); `simulateByHash()` simulates what it found and records where it came from (`result.transaction`). If the transaction is already in a block, the result says it is replayed against today's state and why that fails. Available as `premortem check --hash <hash>` (or the hash as the argument), in the web app (paste a hash, the server looks it up and sends the transaction JSON along so the tree and snippets work) and as an MCP tool. Errors are specific: not a hash, not found (with the 14-hour reason and the archive limit), node unreachable. Tested offline with a stubbed node, including the real recorded mainnet transaction found by its hash; checked live on mainnet (the real transaction was still inside the window, 275 of 290 blocks old).

**Phase 5, MCP: done.** `@premortem/mcp`, bin `premortem-mcp`, stdio, official SDK pinned to 1.32.2. Tools: `simulate_transaction` (JSON or hash), `explain_failure` (a failure code in any spelling, no transaction needed; new `describeCode()` in core with a one-sentence meaning for every code), `get_transaction`. All read-only. A failing transaction is a normal result; only the tool's own failures are `isError`. `unsupported` is reported as "NO VERDICT ... NOT a success". Custom node URLs are refused unless the server owner sets `PREMORTEM_MCP_ALLOW_CUSTOM_URL=1`, because the caller is a model. Tests: 17 through a real MCP client in memory, 5 against the real server as a child process over stdio (the way Claude Code runs it), plus a manual live run: the real server called over stdio, with the real transaction hash, against mainnet, returned the right report.

**Not done / caveats**
- **Not added to your Claude Code.** `claude mcp add` changes your own configuration, so I did not run it; the command is in `packages/mcp/README.md`. "Callable from Claude Code" is shown with an MCP client over stdio, not from a Claude Code session.
- `explain_failure` without a transaction is generic by design; specific numbers come from `simulate_transaction`.
- Hash lookup cannot reach transactions older than about 14 hours (no archive source). The MCP tool and the CLI say so.
- A bug the compiler, not the tests, caught: a template string in the conformance report generator had unescaped backticks since an earlier commit (the file is not loaded by the test suite). Fixed in its own commit. Root typecheck now runs after every change to catch this class.
- Phases left: only the devnet run (deploy a zkApp, send transactions, compare) and the PRD metric that depends on it, then hosting.

### Devnet run (2026-12-18)

Deployed `MirrorTarget` to devnet and ran 15 cases: simulate first, send for real, compare with the chain. **Verdict 15/15, failure codes 6/6.** Details, method and caveats: `docs/DEVNET.md`.

- Found and fixed: `simulate()` left o1js' active network on the scratch chain (a later `tx.send()` went to the wrong chain); the node's `account: null` answers (`GraphqlSource` now confirms "not found" up to 3 times); the chain's `Account_app_state_<N>_...` spelling (`canonicalCode`).
- Gap found and closed: the node's pool refuses a fee below 0.001 MINA, which the ledger replay cannot see. New pre-flight code `Fee_below_pool_minimum`. That row agrees because the check was added after seeing it; the 999,999 vs 1,000,000 rows are the independent test of the threshold.
- Not proven: 15 cases and 6 ledger codes are not the PRD's 95% metric. The devnet node used comes from Auro's status page, not official docs, and was flaky.
- Still open: hosting prep, UI visual checks, 25/46 codes without conformance scenarios, npm names, mainnet endpoint confirmation, MCP not added to the user's Claude Code config.
