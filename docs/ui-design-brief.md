# Prompt for Claude Design: premortem web UI

Paste everything below the line into Claude Design. When it gives you the design back, send me: the code or exported files, screenshots of every state, and the token list (see "What I need back").

---

You are designing the web UI of **premortem**, a developer tool for the Mina blockchain. Design it as a real product a developer would trust, not a landing page.

## 1. What the product does

A developer builds a Mina zkApp transaction in code, calls `tx.toJSON()`, and pastes that JSON into premortem. premortem simulates the transaction against the **real current state of mainnet or devnet** before it is sent, and answers:

1. Would it succeed or fail?
2. If it fails: which account update, which field, what was expected, what the chain actually has, the likely cause, and how to fix it.
3. If it succeeds: exactly what would change (balances, app state, nonce, permissions) per account.

The idea is the same as Tenderly's transaction simulator for Ethereum. A "pre-mortem": find out why it would fail before it fails.

Users: zkApp developers (primary), security auditors reading what a transaction would do, Mina ecosystem teams. They know what an account update, a precondition and a permission are. They are impatient, technical, and have just lost minutes to an opaque error code. Expect desktop use, often next to a code editor.

## 2. Principles that decide design trade-offs

1. **Honesty over reassurance.** The tool takes shortcuts (it does not verify proofs or signatures, it swaps keys, it checks some preconditions itself). The UI must never hide that. A green "success" always carries, right next to it, a visible line that proofs and signatures are not verified. A result the tool cannot judge ("no verdict") must look clearly different from success and must never be green.
2. **The reason comes first.** On failure, the first thing on screen is the root-cause explanation, not a table of data.
3. **Calm, precise, technical.** No crypto hype, no gradients-and-glow, no mascots, no emojis. Think Linear, Vercel, Foundry docs, Tenderly. Dense but readable.
4. **No account, no history.** No login, no wallet connect, no saved transactions. The transaction is processed in memory and not stored; say so near the input.
5. **Status is never color alone.** Every status has an icon and a text label. WCAG 2.1 AA contrast, full keyboard use, visible focus.

## 3. Screens and states to design

Design **desktop (1440 wide)** and **mobile (390 wide)**, **light and dark**. One page; the states below replace each other.

### A. Input (empty)
- Product name and one-line promise: "Simulate a Mina transaction against real chain state before you send it."
- Large JSON input (paste or drop a `.json` file) with inline validation: valid / not valid JSON / valid JSON but not a zkApp transaction, with a precise message.
- Network selector: `mainnet`, `devnet`, `custom GraphQL URL` (URL field appears for custom).
- Primary button "Simulate". Disabled until the input is valid. Keyboard shortcut Cmd/Ctrl+Enter, shown on the button.
- "Try an example" menu with 3 examples: *Would succeed*, *Stale app state*, *Not enough permission*.
- Privacy line: "Your transaction is processed in memory and is not stored."
- A short "How to get the JSON" snippet: `console.log(tx.toJSON())`.

### B. Running
Takes about 1-3 seconds. Show stages with a clear current one: "Fetching accounts and network state", "Mirroring state", "Applying transaction". Keep the input visible but locked. Cancel button.

### C. Result: failed (the most important screen)
Layout, top to bottom:
1. **Verdict banner**: "This transaction would be rejected", count of problems, network + block + slot + duration, and buttons "Edit transaction" and "Simulate again".
2. **Failure cards**, one per root cause (usually 1, sometimes up to ~5). Each card:
   - Mono error code (`Account_app_state_precondition_unsatisfied`) and a human title.
   - Origin tag: `Ledger` or `premortem check` (tooltip: "found by premortem's own check, not the Mina ledger").
   - The summary sentence, with the account update and key as a clickable reference.
   - **Expected vs actual** as a two-column comparison (mono values; highlight the difference).
   - "Likely cause" and "Fix" as separate labelled blocks. Fix is visually the most actionable.
   - "Also cancelled: AU #0, AU #2" chips (those account updates only failed because of this one). Clicking a chip or the AU reference scrolls to and highlights that row in the tree, and vice versa.
3. **Account update tree**: see section 4.
4. **Transparency panel** (collapsed by default but its header always shows counts): see section 5.
5. Tabs at the bottom or side: *Pre-flight checks*, *Raw result JSON* (copy, download).

### D. Result: success
Same structure, with: verdict banner "This transaction would be applied" **plus the persistent line "Proofs and signatures are not verified"**; then **"What would change"** as the main content: per account a before → after table (balance shown in MINA, nonce, appState[i], permissions.*, verification key hash); accounts the transaction creates get a "created" badge. Only changed fields are listed; fields beyond 8 collapse with "show N more". Internal protocol-version fields (names ending in `.txnVersion`) collapse into one muted line.

### E. Result: no verdict
The tool cannot judge this transaction (for example it uses custom tokens, or the ledger failed in an unexpected way). Use a neutral/amber, clearly non-green treatment, the heading "No verdict", the words "This is not a success", and the list of limitations as the main content.

### F. Errors (not a result)
- Invalid input (not JSON / not a zkApp transaction): show the exact message next to the input.
- Network error (endpoint unreachable): message, which endpoint, "Try again", "Use another network".
- Unexpected error: message plus "Copy details".

## 4. Account update tree

A transaction has a fee payer plus a flat list of account updates that form a call tree (each update has a `callDepth`, usually 0-3, up to ~30 updates). Design rows that work as a tree:
- Fee payer row at the top (fee in MINA, nonce).
- Each row: index (`#2`), indentation by call depth, truncated key `B62qkA…G82U` (mono, copy button, full key on hover), token (default token is shown as "MINA"; custom tokens as a shortened id with a "custom token" tag), authorization chip (`signature` | `proof` | `none`), balance change (`-1 MINA` / `+1 MINA`), status chip (`ok` | `failed` | `cancelled` | `not run`).
- Expand a row for detail: preconditions that are set (account and network), fields it updates, permissions it changes, events/actions count.
- Failed and cancelled rows are visibly distinct (and cancelled rows are visually linked to the failed one).
- Works for 1 row and for 30 rows (sticky header, collapse subtrees).

## 5. Transparency panel (core to the product, not a footnote)

Three labelled lists:
- **Changed on the ledger copy** (each item: description, and a chip `checked in pre-flight` or `not checked`). Example items: "2 public keys replaced by throwaway keys we control, because the ledger verifies signatures"; "Fee payer nonce replaced by the nonce of the mirrored account"; "Nonce precondition of B62q…G82U removed on the ledger copy". Expandable "before → after" for items that have them.
- **Assumptions** (always shown): proofs are not verified; signatures are not verified; some preconditions were checked by premortem itself.
- **Limitations** (only when present, amber): reasons the result may be incomplete.

## 6. Real data the UI will receive

The UI gets the original transaction JSON and this result object (TypeScript, all values are already strings or plain data; amounts are already formatted like `"-1 MINA"` in account update rows, but `diff` balances are raw nanomina strings that the UI formats):

```ts
type SimulationResult = {
  status: 'success' | 'failed' | 'unsupported';
  failures: {
    code: string; title: string;
    accountUpdate: number | 'fee-payer';
    account?: { publicKey: string; tokenId: string };
    detail?: number | string;            // e.g. the appState index
    origin: 'ledger' | 'preflight';
    explanation: { summary: string; expected?: string; actual?: string; likelyCause: string; fix: string };
    cancelledAccountUpdates: number[];
  }[];
  accountUpdates: { index: number; publicKey: string; tokenId: string;
    authorization: 'signature' | 'proof' | 'none'; balanceChange: string;
    status: 'ok' | 'failed' | 'cancelled' | 'not-run' }[];
  feePayer: { publicKey: string; fee: string; nonce: string };
  diff: { publicKey: string; tokenId: string; created: boolean;
    changes: { field: string; before?: string; after?: string }[] }[];
  preflight: { kind: string; accountUpdate: number | 'fee-payer'; passed: boolean; expected: string; actual: string }[];
  normalizations: { kind: string; accountUpdate?: number | 'fee-payer'; description: string;
    before?: string; after?: string; checkedIn: 'pre-flight' | 'not-checked' }[];
  assumptions: string[];
  limitations: string[];
  meta: { source: string; blockchainLength: string; globalSlotSinceGenesis: string; o1js: string; durationMs: number };
};
```

Use this realistic content in your mockups:

**Failed, stale state**
- code `Account_app_state_precondition_unsatisfied`, origin `ledger`, account update #1, detail `0`
- summary: "AU #1 (B62qrS…dWjH) expected appState[0] to be 11, but the chain has 55."
- expected `appState[0] = 11`, actual `appState[0] = 55`
- likely cause: "Another transaction may have changed this account after you built your transaction. The usual reason is that the state moved between building the transaction and now."
- fix: "Rebuild the transaction against the current chain state, or relax the precondition."
- cancelled: AU #0. Rows: fee payer `B62qkA…G82U` fee 0.1 MINA nonce 3; AU #0 `B62qkA…G82U` signature -1 MINA cancelled; AU #1 `B62qrS…dWjH` proof 0 MINA failed.

**Failed, found by premortem's own check**
- code `Account_nonce_precondition_unsatisfied`, origin `preflight`, fee payer (title "Fee payer nonce is wrong"): "The fee payer B62qkA…G82U used nonce 5, but the account is at nonce 0." expected `5`, actual `0`. Fix: "Rebuild and re-sign the transaction with the account's current nonce."

**Failed, permission**
- code `Update_not_permitted_app_state`: "AU #2 (B62qrS…dWjH) edits the app state, but the account's editState permission requires proof or signature and the update was authorized with none." expected `editState: proof or signature`, actual `authorized with none`.

**Failed, new account fee**
- code `Invalid_fee_excess`: "The transaction creates 1 new account(s), which costs 1 MINA in creation fees, but no account update pays it (the balance changes add up to 0 MINA, they must add up to -1 MINA)." Fix: "Add AccountUpdate.fundNewAccount(feePayer) before the payment so the fee payer covers the creation fee."

**Success diff**
- `B62qkA…G82U`: balance `6.5 MINA → 5.4 MINA`, nonce `0 → 1`; `B62qop…Tbas`: balance `0.219366805 MINA → 1.219366805 MINA`; one account `created` with balance `5 MINA`. A zkApp account: `appState[0] 11 → 99`.

**No verdict**
- limitations: "This transaction uses 1 custom token id(s). Custom tokens are not supported yet, so no verdict is given."

**Normalizations**
- "2 public key(s) replaced by throwaway keys we control, because the ledger verifies signatures. Output is mapped back to the real keys." (not checked)
- "Fee payer nonce replaced by the nonce of the mirrored account (the real nonce was compared in pre-flight)." (checked in pre-flight)
- "Ledger network state set to the latest block of the selected network." (not checked)

**Assumptions**
- "Proofs are not verified; they are assumed valid."
- "Signatures are not verified; the transaction is re-signed with throwaway keys (every real key is replaced by one)."
- "Nonce, actionState, provedState and receiptChainHash preconditions were checked by premortem itself (pre-flight), not by the ledger."

**Meta**: `https://api.minascan.io/node/mainnet/v1/graphql`, block `582518`, slot `1058855`, `1243 ms`.

## 7. Visual direction

- Neutral, restrained palette; one accent colour. Semantic colours for failed (red), success (green), no verdict/limitations (amber), cancelled (muted), each always paired with icon and label.
- Typography: a clean sans (Inter) for text, a monospace (JetBrains Mono) for keys, codes, values and JSON. Define a type scale.
- Keys and hashes are always mono, truncated in the middle, copyable. Error codes are mono.
- Do not use Mina's official logo or brand colours; the product is independent.
- Generous but not wasteful spacing; content max width about 1100-1200 px; sticky verdict banner optional.
- Motion: minimal. Subtle transitions on expand/collapse, stage progress, and the highlight link between a failure and its tree row. Respect `prefers-reduced-motion`.

## 8. Out of scope (do not design)

Login, wallet connect, saved or shared transactions, history, settings pages, AI chat or "ask why" (comes later), step-by-step debugger, pricing, marketing sections.

## 9. What I need back

1. Every state above at desktop and mobile, light and dark (at least: A, B, C failed with one failure, C failed with several failures including a cancelled update, D success, E no verdict, F network error).
2. A **design token list**: colours (semantic roles with hex for light and dark), type scale, spacing scale, radii, shadows.
3. A **component inventory** with variants and states: `TxInput`, `NetworkSelect`, `StageProgress`, `VerdictBanner`, `FailureCard`, `ExpectedActual`, `AccountUpdateTree` / `AccountUpdateRow`, `AuthChip`, `StatusChip`, `KeyChip` (truncate + copy), `DiffTable`, `TransparencyPanel`, `ErrorState`, `EmptyState`.
4. Short interaction notes: the failure ⇄ tree highlight link, expand/collapse behaviour, keyboard shortcuts, focus order.
5. If you can produce code: **React + TypeScript + Tailwind CSS** components with props typed exactly as `SimulationResult` above, static (no data fetching), so I can wire them to a Next.js App Router app. Otherwise exported HTML/CSS is fine.
