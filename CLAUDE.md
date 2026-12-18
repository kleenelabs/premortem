# premortem

Pre-send transaction simulator for Mina zkApps. Simulates a `tx.toJSON()` against real mainnet/devnet account state **before** it is sent, and explains in plain language why it would fail (which account update, which field, expected vs actual). Think "Tenderly's simulator, for Mina".

Full spec: `docs/PRD.md`. Roadmap and progress: `steps.md`.

> Naming: the PRD calls the project `mina-sim` (working name). The project is now **premortem**. Map `@mina-sim/*` -> `@premortem/*`, CLI `mina-sim` -> `premortem`. Do not edit the PRD text itself.

## How we work

1. **Work phase by phase, following `steps.md`.** Tick items as they are done.
2. **Phase 0 (spikes) is done.** Approach A' was chosen under the user's rule "try A', fall back to B if it fails". Wait for the user's go-ahead before starting Phase 1.
3. **No UI work before Phase 3.** Core and tests first.
4. **At the end of every phase write a short summary**: what was done, what is left, problems met. Put it in `steps.md` under that phase.
5. Do not commit or push unless the user asks.

## Hard rules

- **Pin o1js to exactly `3.1.0`** (no `^`, no `~`). Node `>=22.19.5`, recorded in `.nvmrc`. Check the real `engines` field after install; if it differs from the PRD, tell the user.
- **Verify o1js assumptions yourself before writing code on top of them.** The PRD's o1js findings came from reading the package once. Read the real files under `node_modules/o1js/dist/node/lib/mina/v1/` (`local-blockchain.js`, `transaction-validation.js`, `errors.js`, `fetch.d.ts`) and the `Ledger` type definitions. Record any mismatch in `spikes/SPIKE_RESULTS.md`.
- **Never invent network endpoints.** Take mainnet/devnet GraphQL and archive URLs from official Mina / o1Labs docs, keep them in a config file, never hardcode them in logic. If you cannot find one, ask the user.
- The devnet GraphQL endpoint in `config/networks.json` (Auro) comes from Auro's status page, not official docs; the user approved it on 2026-12-18. Say so if asked. Devnet run and caveats: `docs/DEVNET.md`.
- **Never hide normalizations.** Anything changed on the copy applied to the ledger (nonce, actionState, provedState, receiptChainHash preconditions, etc.) must appear in the result report, marked as "checked in pre-flight". Same for "proofs are assumed valid, not verified".
- **User data is not stored.** Transaction JSON stays in memory for the duration of the request only.
- o1js 3.1.0 has **32** appState fields (not 8) and more than 39 failure codes; do not hardcode the PRD numbers.
- Mirrored-state fidelity matters more than speed. If a result might be misleading, flag it in the report instead of guessing.

## Architecture (see PRD Technical Plan §1, §4)

`@premortem/core` pipeline: `parse` -> `fetch` -> `mirror` -> `preflight` -> `apply` -> `explain` -> `diff`. Entry point `simulate(tx, opts)` returns a typed `SimulationResult`. CLI, web (server-side route handler, no WASM in the browser for MVP) and later MCP are thin layers over core.

- **Approach A' (adopted after Phase 0, see `spikes/SPIKE_RESULTS.md`):** the o1js OCaml ledger verifies signatures, so fake-signature seeding does not work. Instead every real public key in the tx is replaced by a throwaway key we control ("key aliasing"), state is mirrored with a seed tx signed by the alias keys (fields first, permissions in a second tx), and the rewritten real tx is re-signed and applied with `applyJsonTransaction`. Proofs are not verified by apply. Re-signing recipe: `Transaction.fromJSON`, set `lazyAuthorization = { kind: 'lazy-signature' }` on fee payer and signed account updates, then `tx.sign(aliasKeys)`.
- **Pre-flight layer (JS):** needed regardless: nonce, actionState, provedState, receiptChainHash preconditions cannot be mirrored.
- **Approach B (JS re-implementation) / C (Lightnet):** fallbacks, not needed so far.

The ledger reports an underfunded sender as `Overflow`, and a new account whose creation fee nobody pays as `Invalid_fee_excess`; explainers translate both. The pool is not the ledger: a fee below 0.001 MINA is refused by the node before any block, so pre-flight raises `Fee_below_pool_minimum` (found on devnet). Other pool rules are not modelled. `simulate()` restores o1js' previous active network instance when it finishes.

`simulate()` returns `status: 'unsupported'` (never `success`) when it cannot judge a transaction, e.g. a custom token whose owner does not take part in the transaction.

A stale fee payer nonce is `Account_nonce_precondition_unsatisfied` (what the ledger says), not `Incorrect_nonce`. The ledger throws an OCaml s-expression for fee payer phase failures; `parseLedgerError` handles it.

Everything the aliasing changes (keys, fee payer nonce, nonce preconditions, ...) must be listed in the result, and aliases mapped back to real keys in all output. Custom tokens: the alias token id is derived from the alias of the owner; token accounts are minted into the mirror by an owner-approved child update, before the owner's real permissions are set.

Design `SimulationResult` carefully early: CLI, web and MCP all consume it.

## Repo layout

```
packages/
  core/   src/{parse,fetch,mirror,preflight,apply,diff,index}.ts, src/explain/, test/fixtures/
  cli/
  web/
spikes/   spike scripts + SPIKE_RESULTS.md
docs/     PRD.md
steps.md
```

## Stack and commands

TypeScript (strict), pnpm workspaces, vitest, Next.js App Router for web (Phase 3). MIT license.

Commands:

- install: `pnpm install`
- test: `pnpm test` (offline, about 45 s because it compiles a zkApp and builds proofs); live mainnet tests: `PREMORTEM_NETWORK_TESTS=1 pnpm test`
- typecheck: `pnpm typecheck`
- build: `pnpm build` (emits `packages/*/dist`; tests and typecheck use `src` through the `development` export condition)
- conformance (differential, against the ledger): `npx tsx packages/core/test/conformance/report.ts 1 1000 docs/CONFORMANCE.md`; replay one seed with `.../one.ts <seed>`. Numbers from it are about premortem vs the ledger code, not vs mainnet.
- web: `pnpm --filter @premortem/web dev` (builds core first), `pnpm --filter @premortem/web build`; `next build` needs network for fonts. Server-side only: o1js never reaches the browser. Custom GraphQL URL needs `PREMORTEM_ALLOW_CUSTOM_URL=1` outside dev.
- MCP server: `pnpm premortem-mcp` (needs `pnpm build`); see `packages/mcp/README.md`. Its stdout is the protocol channel: never print to stdout there.
- run the CLI: `pnpm premortem check <file> --network devnet` (needs `pnpm build`)
- run a spike: `npx tsx spikes/<file>.ts` (call `await initializeBindings()` before using `Ledger`)

## CLI contract

`premortem check <file> --network <mainnet|devnet|url>`; exit code `0` success, `1` simulation failed, `2` tool error; `--json` for machine-readable output.

## Error explanation

Each of the 39 known error codes (list in PRD Technical Plan §3) gets an explainer `{ code, title, explain(ctx) -> { summary, expected, actual, likelyCause, fix } }`. `Cancelled` is what other account updates get when one fails: surface the root cause first and group the `Cancelled` ones under it.

## Testing

Fixtures that deliberately trigger each error code, golden tests on `simulate()` + explainer output, conformance tests against real devnet/mainnet transactions (target 95%+ agreement), full re-run on every o1js version bump.
