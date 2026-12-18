import { Reducer } from 'o1js';
import { RawFailure, PREFLIGHT_CODES } from './failures.js';
import type { ZkappCommandJson } from './parse.js';
import { AccountUpdateRef, ChainAccount, DEFAULT_TOKEN_ID, Normalization, PreflightCheck } from './types.js';
import { shortKey } from './util.js';

/**
 * Minimum fee a node's transaction pool accepts: the protocol's minimum user command fee, 0.001 MINA. Pool
 * admission is not a ledger rule, so the ledger replay cannot see it. Measured on devnet: 100 nanomina is
 * refused ("Insufficient fee"); the exact threshold is checked by spikes/s5-devnet-round.ts (fee cases).
 */
export const MIN_POOL_FEE = 1_000_000n;

/**
 * A nonce precondition of the real transaction. It is checked in pre-flight against the real nonce, and the
 * ledger copy gets the same precondition moved to the mirror's nonce (see apply.ts). It must not be removed:
 * for a signed update of an account other than the fee payer, "nonce precondition + nonce increment" IS the
 * replay protection, and the ledger rejects the update without it.
 */
export interface NonceFixup {
  accountUpdate: number;
  ref: string; // `publicKey:tokenId`
  chainNonce: bigint;
  /** the nonce the account has when this update runs, on the real chain */
  expected: bigint;
  lower: bigint;
  upper: bigint;
  passed: boolean;
}

export interface PreflightOutput {
  checks: PreflightCheck[];
  nonceFixups: NonceFixup[];
  failures: RawFailure[];
  normalizations: Normalization[];
  limitations: string[];
  /** Copy of the transaction with the unmirrorable preconditions neutralized. The input is not modified. */
  neutralized: ZkappCommandJson;
  feePayerMissing: boolean;
}


/**
 * F4: preconditions the mirror cannot reproduce (nonce, actionState, provedState, receiptChainHash)
 * are checked here against the real chain state and then neutralized on the copy given to the ledger.
 * Every neutralization is reported.
 */
export function runPreflight(tx: ZkappCommandJson, accounts: Map<string, ChainAccount>): PreflightOutput {
  const json: ZkappCommandJson = structuredClone(tx);
  const checks: PreflightCheck[] = [];
  const failures: RawFailure[] = [];
  const normalizations: Normalization[] = [];
  const limitations: string[] = [];
  const nonceFixups: NonceFixup[] = [];

  const feePayerKey = json.feePayer.body.publicKey;

  // --- pool admission: a fee below the pool minimum is refused on submission, whatever the ledger would do
  const fee = BigInt(json.feePayer.body.fee);
  const feeOk = fee >= MIN_POOL_FEE;
  checks.push({
    kind: 'fee minimum',
    accountUpdate: 'fee-payer',
    account: { publicKey: feePayerKey, tokenId: DEFAULT_TOKEN_ID },
    passed: feeOk,
    expected: `>= ${MIN_POOL_FEE} nanomina`,
    actual: `${fee} nanomina`,
  });
  if (!feeOk) failures.push({ accountUpdate: 'fee-payer', code: PREFLIGHT_CODES.FEE_BELOW_POOL_MINIMUM, origin: 'preflight' });

  const feePayerAcct = accounts.get(`${feePayerKey}:${DEFAULT_TOKEN_ID}`) as any;
  if (!feePayerAcct) {
    failures.push({ accountUpdate: 'fee-payer', code: PREFLIGHT_CODES.FEE_PAYER_NOT_FOUND, origin: 'preflight' });
    checks.push({
      kind: 'fee payer exists',
      accountUpdate: 'fee-payer',
      account: { publicKey: feePayerKey, tokenId: DEFAULT_TOKEN_ID },
      passed: false,
      expected: 'an account on chain',
      actual: 'account not found',
    });
    return { checks, nonceFixups: [], failures, normalizations, limitations, neutralized: json, feePayerMissing: true };
  }

  // --- fee payer nonce: must equal the chain nonce exactly
  const chainNonce = BigInt(feePayerAcct.nonce.toString());
  const txNonce = BigInt(json.feePayer.body.nonce);
  const nonceOk = chainNonce === txNonce;
  checks.push({
    kind: 'fee payer nonce',
    accountUpdate: 'fee-payer',
    account: { publicKey: feePayerKey, tokenId: DEFAULT_TOKEN_ID },
    passed: nonceOk,
    expected: txNonce.toString(),
    actual: chainNonce.toString(),
  });
  if (!nonceOk) failures.push({ accountUpdate: 'fee-payer', code: PREFLIGHT_CODES.FEE_PAYER_NONCE_MISMATCH, origin: 'preflight' });

  // --- account update preconditions
  const nonceIncrements = new Map<string, bigint>(); // account -> increments applied so far in this tx
  nonceIncrements.set(`${feePayerKey}:${DEFAULT_TOKEN_ID}`, 1n); // the fee payer step increments its nonce
  // provedState as it is when each account update runs: an earlier update that edits the state by signature (or
  // without a proof) makes it false; a proof that writes every field makes it true (confirmed in test/conformance)
  const proved = new Map<string, boolean>();
  const touched = new Map<string, { actions: boolean; state: boolean; nonce: boolean }>();
  touched.set(`${feePayerKey}:${DEFAULT_TOKEN_ID}`, { actions: false, state: false, nonce: true });

  json.accountUpdates.forEach((au: any, i: number) => {
    const b = au.body;
    const ref = `${b.publicKey}:${b.tokenId}`;
    const acct = accounts.get(ref) as any;
    const acc = { publicKey: b.publicKey, tokenId: b.tokenId };
    const pre = b.preconditions.account;
    const who = `${shortKey(b.publicKey)}`;
    const before = touched.get(ref) ?? { actions: false, state: false, nonce: false };

    if (acct) {
      // nonce
      if (pre.nonce) {
        const expected = BigInt(acct.nonce.toString()) + (nonceIncrements.get(ref) ?? 0n);
        const lo = BigInt(pre.nonce.lower);
        const hi = BigInt(pre.nonce.upper);
        const ok = lo <= expected && expected <= hi;
        checks.push({
          kind: 'account nonce precondition',
          accountUpdate: i,
          account: acc,
          passed: ok,
          expected: lo === hi ? lo.toString() : `${lo}..${hi}`,
          actual: expected.toString(),
        });
        if (!ok) failures.push({ accountUpdate: i, code: 'Account_nonce_precondition_unsatisfied', origin: 'preflight' });
        nonceFixups.push({ accountUpdate: i, ref, chainNonce: BigInt(acct.nonce.toString()), expected, lower: lo, upper: hi, passed: ok });
      }
      const z = acct.zkapp;
      // actionState
      if (pre.actionState !== null && pre.actionState !== undefined) {
        const states: string[] = z ? z.actionState.map((f: any) => f.toString()) : Array(5).fill(Reducer.initialActionState.toString());
        if (before.actions) {
          limitations.push(`AU #${i}: actionState precondition of ${who} not evaluated, an earlier account update in this transaction dispatches actions on it.`);
        } else {
          const ok = states.includes(pre.actionState);
          checks.push({
            kind: 'action state precondition',
            accountUpdate: i,
            account: acc,
            passed: ok,
            expected: pre.actionState,
            actual: `one of [${states.join(', ')}]`,
          });
          if (!ok) failures.push({ accountUpdate: i, code: 'Account_action_state_precondition_unsatisfied', origin: 'preflight' });
        }
        normalizations.push({
          kind: 'action-state-precondition',
          accountUpdate: i,
          description: `actionState precondition of ${who} removed on the ledger copy (action state cannot be written to a mirror).`,
          before: String(pre.actionState),
          after: 'null',
          checkedIn: before.actions ? 'not-checked' : 'pre-flight',
        });
        pre.actionState = null;
      }
      // provedState
      if (pre.provedState !== null && pre.provedState !== undefined) {
        const actual = proved.get(ref) ?? (z ? z.provedState.toBoolean() : false);
        const ok = actual === pre.provedState;
        checks.push({
          kind: 'proved state precondition',
          accountUpdate: i,
          account: acc,
          passed: ok,
          expected: String(pre.provedState),
          actual: String(actual),
        });
        if (!ok) failures.push({ accountUpdate: i, code: 'Account_proved_state_precondition_unsatisfied', origin: 'preflight' });
        normalizations.push({
          kind: 'proved-state-precondition',
          accountUpdate: i,
          description: `provedState precondition of ${who} removed on the ledger copy (provedState cannot be written to a mirror).`,
          before: String(pre.provedState),
          after: 'null',
          checkedIn: 'pre-flight',
        });
        pre.provedState = null;
      }
      // receiptChainHash
      if (pre.receiptChainHash !== null && pre.receiptChainHash !== undefined) {
        if (before.nonce) {
          // The ledger updates an account's receipt chain hash whenever its nonce is incremented, so after an earlier
          // increment in this same transaction a precondition on the old hash cannot hold (confirmed against the
          // ledger in test/conformance). We leave the precondition on the ledger copy: the mirror's hash is
          // updated the same way and is not the real one, so the ledger copy fails it like the real chain does.
          limitations.push(
            `AU #${i}: the receiptChainHash precondition of ${who} comes after a nonce increment of that account in this transaction. The ledger changes the hash on every nonce increment, so it can only hold if the transaction was built around the updated hash. It was left to the ledger copy, which has its own hash.`
          );
        } else {
          const actual = acct.receiptChainHash.toString();
          const ok = actual === pre.receiptChainHash;
          checks.push({
            kind: 'receipt chain hash precondition',
            accountUpdate: i,
            account: acc,
            passed: ok,
            expected: pre.receiptChainHash,
            actual,
          });
          if (!ok) failures.push({ accountUpdate: i, code: 'Account_receipt_chain_hash_precondition_unsatisfied', origin: 'preflight' });
          normalizations.push({
            kind: 'receipt-chain-hash-precondition',
            accountUpdate: i,
            description: `receiptChainHash precondition of ${who} removed on the ledger copy (cannot be written to a mirror).`,
            before: String(pre.receiptChainHash),
            after: 'null',
            checkedIn: 'pre-flight',
          });
          pre.receiptChainHash = null;
        }
      }
    }

    // bookkeeping for later account updates in the same transaction
    const t = before;
    if (b.incrementNonce) {
      nonceIncrements.set(ref, (nonceIncrements.get(ref) ?? 0n) + 1n);
      t.nonce = true;
    }
    if (b.actions && b.actions.length > 0) t.actions = true;
    const edited: any[] = b.update?.appState ?? [];
    if (edited.some((s: any) => s !== null && (s.isSome === undefined || s.isSome))) {
      t.state = true;
      if (acct) {
        const cur = proved.get(ref) ?? (acct.zkapp ? acct.zkapp.provedState.toBoolean() : false);
        if (b.authorizationKind?.isProved) proved.set(ref, edited.length > 0 && edited.every((x: any) => x !== null) ? true : cur);
        else proved.set(ref, false);
      }
    }
    touched.set(ref, t);
  });

  return { checks, nonceFixups, failures, normalizations, limitations, neutralized: json, feePayerMissing: false };
}

export function refLabel(ref: AccountUpdateRef): string {
  return ref === 'fee-payer' ? 'the fee payer' : `AU #${ref}`;
}
