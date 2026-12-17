# Phase 0 spike results

Date: 2026-12-17. o1js `3.1.0` (exact), Node `v24.9.0`, pnpm `11.22.0`.
Scripts live next to this file. Run with `npx tsx spikes/<file>.ts`.

## TL;DR

| Spike | Result |
|---|---|
| 0.2 API inspection | Done. PRD findings mostly confirmed, with corrections (below). |
| 0.3 Endpoints | Devnet node documented but flaky. Mainnet node works but is **not found in official docs**. Archive unreachable. |
| **S1** signature check | **Approach A as written in the PRD does not work.** The OCaml layer verifies fee payer **and** account update signatures. This is the PRD's risk R1. |
| S2 mirroring | Plain Approach A blocked by S1. **A' (key aliasing) mirrors faithfully on a LocalBlockchain source.** Real-chain `fetchAccount` path untested; devnet deploy failed (faucet `broadcast-error` twice). |
| S3 failing txs | Partly done via A': `Account_app_state_precondition_unsatisfied`, `Account_nonce_precondition_unsatisfied`, `Cancelled`, `Update_not_permitted_*` all come back correctly. |
| S4 network state | **Pass.** |

**A' (key aliasing) works.** Per the user's rule ("try A', fall back to B if it fails"), the plan continues with A'. See the A' section at the bottom.

---

## 0.2 What the PRD got right and wrong

Verified against the installed package (`node_modules/o1js`).

| PRD claim | Verdict |
|---|---|
| `engines.node >=22.19.5` | Correct (also via `npm view`). |
| `LocalBlockchain` can't load full account state | Correct. |
| `Ledger` exported from the main package with `create`, `addAccount`, `applyJsonTransaction`, `getAccount` | Correct at runtime and in `.d.ts`. **Two caveats:** (1) `Ledger` is `undefined` until `await initializeBindings()` has run. (2) There is also a static `Ledger.migrateAccount(hardforkSlot, accountJson)` (Berkeley -> Mesa account JSON). It does not insert into a ledger. |
| No direct write API for appState/permissions/VK | Confirmed. The ledger instance exposes only `getAccount`, `addAccount`, `applyJsonTransaction`. |
| Two-layer validation (JS `verifyAccountUpdate`, then OCaml `applyJsonTransaction`) | Confirmed in `local-blockchain.js`. Note the JS layer skips accounts that do not exist yet (its own TODO). |
| "Whether the OCaml layer verifies signatures is unknown" | **Answered: it does** (S1). |
| `defaultNetworkState` in `transaction-validation.js` | Exists. `fetchLastBlock` returns an object that serialises to the same shape (S4). |
| Error codes extracted from `errors.js` | **Wrong source.** The codes are defined in the compiled OCaml bindings (`bindings/compiled/node_bindings/o1js_node.bc.cjs`). `errors.js` only has a special formatter for `Invalid_fee_excess`. |
| 39 error codes | All 39 PRD codes exist in the bindings. **At least 6 more transaction failure codes exist:** `Global_supply_increase_overflow`, `Local_supply_increase_overflow`, `Receiver_not_present`, `Signed_command_on_zkapp_account`, `Source_not_present`, `Zkapp_account_not_present`. The PRD target "100% of known codes" and the "39 explainers" milestone need updating. (Found by scanning one region of the bindings, so the list may still be incomplete. Also found: a lowercase `update_not_permitted_delegate` string.) |
| `fetchAccount`, `setGraphqlEndpoint`, `setArchiveGraphqlEndpoint`, `Transaction.fromJSON` | Exist. Also `setGraphqlEndpoints([...])` with fallbacks. |

Additional findings:

- `verifyTransactionLimits` (segment / event / action limits) is JS-only. It is a pre-flight candidate.
- o1js `package.json` `exports` exposes only the root, so internal helpers like `Ml.fromPublicKey` cannot be imported. `spikes/lib.ts` re-implements `mlPublicKey` / `mlTokenId` (`MlPublicKey = [0, x, isOdd ? 1 : 0]`).
- Error output of `applyJsonTransaction` is JSON: `[[], [["Failure_a"], ["Failure_b"]]]`. First list is for the fee payer, then one list per account update, each holding that update's failure codes. Signature failures are plain strings, not this JSON.

## 0.3 Network endpoints (`config/networks.json`)

| Endpoint | Source | Probe result (2026-12-17) |
|---|---|---|
| devnet node `https://api.minascan.io/node/devnet/v1/graphql` | o1js 3.1.0 JSDoc, o1Labs deployment guide | 3 of 4 probes OK (~0.3s), others time out |
| devnet archive `https://api.minascan.io/archive/devnet/v1/graphql` | o1Labs deployment guide | no response in 3 probes |
| mainnet node `https://api.minascan.io/node/mainnet/v1/graphql` | **Not found in official docs.** Pattern-derived. | HTTP 200 in ~0.3s, real data returned |

A Mina docs PR also reports these Minascan endpoints as unreliable and suggests o1Labs-run hosts, which another PR says are not a public offering. **User decision needed:** accept the Minascan mainnet URL, or point me to the official one.

## S1: does `applyJsonTransaction` verify signatures?

Script: `s1-signature-check.ts`. One zkapp command built on `LocalBlockchain`, variants applied to a separate raw `Ledger` (JS layer bypassed).

| Variant | Result |
|---|---|
| control, valid signatures | ACCEPTED, appState[0] = 5 |
| fee payer fake signature | REJECTED `Check signature: Invalid signature on fee payer for key ...` |
| fee payer null signature | REJECTED (error object without message) |
| fee payer valid, **account update fake signature** | REJECTED `Check signature: Invalid signature on account_update 0 for key ...` |
| fee payer valid, account update null signature | REJECTED `Assert_failure ... zkapp_command_logic.ml:1357:17` |
| account update `None_given` on an existing account | REJECTED `Update_not_permitted_app_state` (permission check still runs) |
| seed-style: set permissions + appState with fake signature | REJECTED (signature check) |
| account does not exist, `None_given`, set permissions + appState | REJECTED `Update_not_permitted_permissions`, `Update_not_permitted_app_state` (no free pass for new accounts) |

Conclusions:

1. **Both fee payer and account update signatures are verified.** The PRD's "prank" idea (fake signatures on a seed transaction) fails.
2. Accounts added with `addAccount` have default permissions with `Signature` required (e.g. `editState`). We do not hold the private keys of real accounts, so the seed cannot edit them.
3. Side effect: **an unsigned real transaction cannot be applied either.** `tx.toJSON()` before signing has null signatures, which fails with the cryptic `Assert_failure` above. Any approach using the OCaml ledger must re-sign.
4. The permission and precondition checks themselves work and return proper error codes (S4 too), so the OCaml rules are still the right thing to reuse if we can feed them signatures.

## S2: full mirroring

Blocked by S1, the seed transaction cannot be authorised. Not attempted.

Devnet deploy (needed as the mirror target): `s2-deploy-devnet.ts` generates throwaway keys (`spikes/.keys/`, gitignored), asks the faucet for funds, then deploys `MirrorTarget` (4 state fields, non-default permissions). First attempt: `Mina.faucet` failed with `{"status":"broadcast-error"}` (faucet side, likely devnet node flakiness). A retry failed with the same `broadcast-error`, so I stopped retrying. **The devnet zkApp is not deployed.** Throwaway deployer address (needs test MINA from the web faucet or Discord): `B62qj5K7rxK2hLEnHCuigzxvCbGQhVvFtSwojr6RB3xb8qf44wHksLe`. The script resumes from the funding check.

## S3: failing transactions

Not run as specified (needs a mirrored ledger). Already shown on raw ledgers: `Update_not_permitted_app_state`, `Update_not_permitted_permissions`, `Invalid_fee_excess`, `Protocol_state_precondition_unsatisfied`, `Valid_while_precondition_unsatisfied` come back as expected. Not yet seen: how `Cancelled` appears when one account update fails among several.

## S4: network state

Script: `s4-network-state.ts`. `fetchLastBlock(mainnet node)` -> `JSON.stringify` -> passed as `networkState`.

| Case | Result |
|---|---|
| `blockchainLength` in [0,10] | REJECTED `Protocol_state_precondition_unsatisfied` |
| `blockchainLength` around the real value | ACCEPTED |
| `validWhile` slot in [0,10] | REJECTED `Valid_while_precondition_unsatisfied` |
| `validWhile` slot around the real slot | ACCEPTED |

Pass. Real chain values (block 582508, slot 1058832) work directly.

---

## A/B decision: options (as written before the A' spike)

**Approach A as written is dead (R1 happened).** Options:

1. **A' key aliasing (untested, my suggested next spike).** Map each real public key in the transaction to a throwaway keypair we control, rewrite the JSON, mirror state through a seed transaction we can sign for real, then re-sign the rewritten real transaction. Keeps the real OCaml rules (best fidelity). Open questions that need a ~1 day spike: (a) does `applyJsonTransaction` verify proofs? If not, proof account updates with changed keys still pass; (b) custom token ids are derived from the owner key, so they must be re-derived consistently; (c) the tx content shown to the user must be mapped back to real keys; (d) every rewrite must be reported as a normalization.
2. **B: reimplement the rules in JS.** No signature problem, full control, but drift from real Mina logic, and `apply.js` in o1js is incomplete. About +1 week as the PRD estimated.
3. **B-lite: pre-flight only (no ledger).** Compare preconditions with fetched chain state in JS. Cheap and fast, covers the most common failures, but misses permission and account-creation logic.

**Recommendation:** spend about a day on A' before committing to B. If it fails, go to B and grow it from the pre-flight layer, which is needed in every option. S4 results and the error format carry over unchanged.


---

## A' spike: key aliasing (follow-up, same day)

Script: `a-prime-aliasing.ts`. "Real chain" = a proof-enabled `LocalBlockchain` (not devnet: the faucet failed, and this gives a real proof account update). Each real key is replaced by a throwaway key; state is mirrored by seed transactions signed by the alias keys; the real tx JSON is rewritten, re-signed and applied with `LocalBlockchain.applyJsonTransaction` (no JS verification layer).

| Question | Result |
|---|---|
| Q1: are proofs verified by `applyJsonTransaction`? | **No.** A proof account update whose keys were rewritten (so its proof no longer matches) was ACCEPTED. Proof validity is out of scope as the PRD assumed. The verification key hash is still checked by the ledger (`Unexpected_verification_key_hash`), so a VK mismatch is catchable. |
| Q2: is state mirrored faithfully? | Yes for balance, **all 32 appState fields**, permissions, verification key hash, zkappUri, tokenSymbol. Nonce differs (seed transactions bump it), as expected. |
| Q3: does a stale tx fail with the right code? | **Yes.** Same tx on unchanged state: ACCEPTED, appState[0] becomes 99. After a competing tx changed the state: REJECTED `[[],[["Account_app_state_precondition_unsatisfied",0]]]`. |
| Q4: are permissions enforced on the mirror? | Yes. A signed `setPermissions` on a mirrored `impossible` permission is REJECTED `Update_not_permitted_permissions`. |
| Signed account updates | Re-signing works. A payment (fee payer + signed AU + receiver) moved the right balances. |
| Nonce preconditions | **Need normalization.** Real nonces differ from the alias's. Un-normalized: REJECTED `Account_nonce_precondition_unsatisfied` (a false positive) followed by `Cancelled` on the next update. Shifting the precondition by the fee payer nonce offset: ACCEPTED. Every such shift must be reported. |

How re-signing works without private keys of real accounts: all signatures are made with alias keys. Recipe that worked: `Transaction.fromJSON(json)`, set `lazyAuthorization = { kind: 'lazy-signature' }` on the fee payer and on every account update whose `authorizationKind.isSigned` is true, then `tx.sign([aliasKeys])`. `transactionCommitments` is not exported, so we cannot sign JSON directly.

### New facts learned

- **appState has 32 fields in o1js 3.1.0** (Mesa), not 8 as in the PRD. Check every place that assumes 8.
- Failure output is `[[feePayerFailures], [au0Failures], [au1Failures], ...]` and entries can carry an index: `["Account_app_state_precondition_unsatisfied", 0]` = appState field 0. The explainer can name the exact field from this.
- `Cancelled` shows up as the failure of later account updates after the first real failure (`[[],[["Account_nonce_precondition_unsatisfied"]],[["Cancelled"]]]`), as the PRD expected.
- Class-based zkApps run under `tsx` only with `"useDefineForClassFields": false` in tsconfig (set at repo root).
- Seed transactions can be built with `AccountUpdate.createSigned(alias)` on a scratch `LocalBlockchain`; permissions must go in a **second** seed transaction, after the fields.

### Not tested yet (carry into Phase 1)

1. **Real chain data.** `fetchAccount` from devnet/mainnet was not used as the source: no devnet account (faucet error), and mainnet had no zkApp commands in the pool or the last 30 blocks, so I found no real zkApp address and did not invent one. The typed `Account` object is the same class, so the seed code should carry over, but fields like `provedState = true`, `receiptChainHash`, `timing`, `delegate` other than self and `actionState` are unverified.
2. **Custom tokens (PRD R5).** Token ids are derived from the owner key, so they must be re-derived for aliased owners (`TokenId.derive`). The owner is knowable from the account update tree (parent with `mayUseToken`), but this is untested.
3. **Non-fee-payer nonce preconditions** and `actionState` / `provedState` / `receiptChainHash` preconditions: need pre-flight (compare with real chain, then neutralise on the copy and report). Only the fee payer offset case was exercised.
4. **Delegates, timing, votingFor** pointing at other real accounts: keys must be mapped too (the rewrite already replaces every matching string, but only two keys were exercised).
5. **Accounts that do not exist on chain** (the tx creates them): they must not be pre-added to the mirror.
6. **Reporting.** The rewrite adds keys and values the user never wrote. Output must map aliases back to real keys and list every normalization.

### Decision

A' passes its core questions, so per the agreed rule we do **not** fall back to B. B-lite (pre-flight) is still built, it is needed for the unmirrorable preconditions anyway. Suggested first Phase 1 task: repeat S2 against a real fetched account (fund the devnet deployer, or use a real zkApp address if the user has one).
