# Devnet end-to-end run

Date: 2026-12-18. Method: deploy a small zkApp to devnet, build each transaction, run `simulate()` **before** sending, send it for real, wait until the chain included it (or the node refused it), then compare. Harness: `spikes/s5-devnet-round.ts`; raw records (public hashes only): `spikes/devnet-results.json`; deploy: `spikes/s2-deploy-devnet.ts`.

## Result

**Verdict agreement 15/15. Failure-code agreement 6/6** (cases where the chain reported ledger codes).

| Case | premortem predicted | Chain did |
|---|---|---|
| transfer-ok | success | success |
| transfer-no-creation-fee | `Invalid_fee_excess` | `Invalid_fee_excess` |
| transfer-overdraft | `Overflow` | `Overflow` |
| fund-zkapp | success | success |
| state-edit-signature-ok | success | success |
| state-precondition-wrong | `Account_app_state_precondition_unsatisfied` | same (field 0) |
| zkapp-send-by-signature | `Update_not_permitted_balance` | same |
| set-permissions-denied | `Update_not_permitted_permissions` | same |
| proof-update-ok (real proof) | success | success |
| state-mover | success | success |
| proof-update-stale-state (real proof) | `Account_app_state_precondition_unsatisfied` | same |
| stale-nonce | `Account_nonce_precondition_unsatisfied` | pool refused (`Invalid_nonce`) |
| fee-below-minimum (100 nanomina) | `Fee_below_pool_minimum` | pool refused ("Insufficient fee") |
| fee-just-below-minimum (999,999) | `Fee_below_pool_minimum` | pool refused ("Insufficient fee") |
| fee-at-minimum (1,000,000) | success | success |

## How to read it

- **15 cases, 6 distinct ledger codes** (of 46 known). This is a sanity check on real data, not the PRD's "95% on real transactions" metric. That metric needs a large, varied set and is still open.
- **The pool is not the ledger.** A transaction can be refused by the node's pool before any block (stale nonce, fee too low). premortem's ledger replay does not model pool rules. Two are modelled by hand now: the fee payer nonce (pre-flight, already) and the minimum fee (`Fee_below_pool_minimum`, added after this run found the gap). Other pool rules (pool replacement fee, size limits) are not modelled. The pool names a stale nonce `Invalid_nonce`; the ledger name is `Account_nonce_precondition_unsatisfied`; the verdict is the same.
- **The fee rule was fitted to one observation.** `fee-below-minimum` first came out wrong (predicted success), and the check was added because of it, so that row agreeing now says little. The two threshold rows (999,999 refused, 1,000,000 accepted) were measured after the constant was chosen (0.001 MINA, the protocol minimum) and are the real test of it. Only devnet was measured.
- **Chain code names.** The chain spells indexed codes `Account_app_state_<N>_precondition_unsatisfied`; premortem uses one code plus the field index (`canonicalCode`). `failedOnChain` keeps the chain's own spelling.

## What the run found (all fixed, with tests)

1. `simulate()` left o1js' global active network on its scratch `LocalBlockchain`, so a caller that simulated and then called `tx.send()` in the same process sent to the scratch chain. It now restores the previous instance (also when the run throws). CLI, web and MCP never send, so they were not affected.
2. The node sometimes answers `account: null` for an account that exists. `GraphqlSource` now asks up to 3 times and reports "not found" only after identical answers. Errors are not retried there. Attempt-1 results that may have been hit by this are kept in the results file as `#attempt1` rows and are **not counted**. That this caused them is likely but **not proven**: the null answer did not recur in later runs.
3. Pool minimum fee (above).

## Caveats

- The devnet GraphQL node used (`mina-devnet-graphql.aurowallet.com`) comes from Auro's status page, **not** from official Mina / o1Labs docs. The user approved it on 2026-12-18. It was flaky during the run (502, "Could not obtain best chain", null accounts); the harness retries network errors and never counts them as a verdict. The Minascan devnet node was in bootstrap.
- A `502` on `sendZkapp` can still mean the transaction entered the pool. The harness checks the pool before re-sending.
- Results depend on node health and timing. The keys are throwaway (`spikes/.keys/devnet.json`, gitignored).
- Hash lookup still only reaches the last ~290 blocks (~14 h on mainnet).
