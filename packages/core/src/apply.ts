import { Mina, PublicKey } from 'o1js';
import { AliasMap } from './alias.js';
import { RawFailure } from './failures.js';
import type { Mirror } from './mirror.js';
import type { ZkappCommandJson } from './parse.js';
import type { NonceFixup } from './preflight.js';
import { NetworkState, Normalization } from './types.js';

export interface ApplyOutput {
  /** Root causes reported by the ledger (`Cancelled` entries excluded). */
  failures: RawFailure[];
  /** Account update indices that only got `Cancelled`. */
  cancelled: number[];
  normalizations: Normalization[];
  /** Set when the ledger failed in a way that is not a normal failure list (a bug or a re-signing problem). */
  internalError?: string;
}

/**
 * Parse what `applyJsonTransaction` throws. Shape: `[[feePayerFailures], [au0Failures], [au1Failures], ...]`,
 * each failure being `["Code"]` or `["Code", detail]`.
 */
export function parseLedgerError(e: unknown): { failures: RawFailure[]; cancelled: number[] } | { internal: string } {
  let msg = String((e as Error)?.message ?? (typeof e === 'string' ? e : JSON.stringify(e)));
  // the fee payer phase throws an OCaml s-expression: ("Error: File \"x.ml\", line 1: [[0,[[\"Overflow\"]]]]")
  if (msg.startsWith('("') && msg.endsWith('")')) {
    try {
      msg = JSON.parse(msg.slice(1, -1)) as string;
    } catch {
      /* keep the raw message */
    }
  }
  let outer: unknown;
  try {
    outer = JSON.parse(msg);
  } catch {
    // the fee payer phase throws an OCaml exception whose message ends in the failure list
    const at = msg.indexOf('[[');
    try {
      outer = at >= 0 ? JSON.parse(msg.slice(at)) : undefined;
    } catch {
      return { internal: msg.slice(0, 300) };
    }
  }
  if (!Array.isArray(outer)) return { internal: msg.slice(0, 300) };
  const failures: RawFailure[] = [];
  const cancelled: number[] = [];
  outer.forEach((item, k) => {
    // two shapes: `[feePayer, au0, au1, ...]` (one list each) and, from the fee payer phase, `[[index, [[code]]]]`
    const pair = Array.isArray(item) && typeof item[0] === 'number' && Array.isArray(item[1]);
    const list = pair ? (item as unknown[])[1] : item;
    const at = pair ? (item as number[])[0]! : k;
    if (!Array.isArray(list)) return;
    const ref = at === 0 ? ('fee-payer' as const) : at - 1;
    let onlyCancelled = list.length > 0;
    for (const entry of list) {
      const [code, detail] = Array.isArray(entry) ? entry : [entry];
      if (typeof code !== 'string') continue;
      if (code === 'Cancelled') continue;
      onlyCancelled = false;
      failures.push({ accountUpdate: ref, code, detail: detail as number | string | undefined, origin: 'ledger' });
    }
    if (onlyCancelled && typeof ref === 'number') cancelled.push(ref);
  });
  return { failures, cancelled };
}

/**
 * Rewrite the (already pre-flight-neutralized) transaction to alias keys, re-sign it with them,
 * set the real network state and apply it to the mirror.
 */
export function applyOnMirror(
  mirror: Mirror,
  neutralized: ZkappCommandJson,
  aliases: AliasMap,
  networkState: NetworkState,
  nonceFixups: NonceFixup[] = []
): ApplyOutput {
  const { M } = mirror;
  Mina.setActiveInstance(M);
  const normalizations: Normalization[] = [];

  const json: ZkappCommandJson = aliases.rewrite(neutralized);
  normalizations.push({
    kind: 'alias-keys',
    description: `${aliases.count()} public key(s) replaced by throwaway keys we control, because the ledger verifies signatures. Output is mapped back to the real keys.`,
    checkedIn: 'not-checked',
  });

  // the fee payer nonce was checked in pre-flight; the mirror account has its own nonce
  const aliasFeePayer = json.feePayer.body.publicKey;
  const mirrorNonce = Mina.getAccount(PublicKey.fromBase58(aliasFeePayer)).nonce.toString();
  normalizations.push({
    kind: 'fee-payer-nonce',
    accountUpdate: 'fee-payer',
    description: 'Fee payer nonce replaced by the nonce of the mirrored account (the real nonce was compared in pre-flight).',
    before: json.feePayer.body.nonce,
    after: mirrorNonce,
    checkedIn: 'pre-flight',
  });
  json.feePayer.body.nonce = mirrorNonce;

  // nonce preconditions: same relation to the account's nonce as on the real chain, but the mirror's nonce
  const MAX = 4294967295n;
  for (const fx of nonceFixups) {
    const mirrorAcct: any = mirror.baseline.get(fx.ref);
    if (!mirrorAcct) continue;
    const delta = BigInt(mirrorAcct.nonce.toString()) - fx.chainNonce;
    const clamp = (v: bigint) => (v < 0n ? 0n : v > MAX ? MAX : v);
    const mirrorExpected = fx.expected + delta;
    // a precondition that passed keeps its shape; one that failed is reported by pre-flight and must not fail twice
    const next = fx.passed ? { lower: clamp(fx.lower + delta), upper: clamp(fx.upper + delta) } : { lower: mirrorExpected, upper: mirrorExpected };
    const pre = json.accountUpdates[fx.accountUpdate]!.body.preconditions.account;
    const before = JSON.stringify(neutralized.accountUpdates[fx.accountUpdate]!.body.preconditions.account.nonce);
    pre.nonce = { lower: next.lower.toString(), upper: next.upper.toString() };
    normalizations.push({
      kind: 'account-nonce-precondition',
      accountUpdate: fx.accountUpdate,
      description: `Nonce precondition of AU #${fx.accountUpdate} moved to the nonce of the mirrored account (the real nonce was compared in pre-flight${fx.passed ? '' : ', and failed there'}).`,
      before,
      after: JSON.stringify(pre.nonce),
      checkedIn: 'pre-flight',
    });
  }

  Object.assign(M.getNetworkState(), networkState);
  normalizations.push({
    kind: 'network-state',
    description: 'Ledger network state set to the latest block of the selected network.',
    checkedIn: 'not-checked',
  });

  // re-sign: mark every signed update as lazily signed, then let o1js compute the commitments
  const tx: any = Mina.Transaction.fromJSON(JSON.stringify(json));
  tx.transaction.feePayer.lazyAuthorization = { kind: 'lazy-signature' };
  tx.transaction.accountUpdates.forEach((au: any) => {
    if (au.body.authorizationKind.isSigned.toBoolean()) au.lazyAuthorization = { kind: 'lazy-signature' };
  });
  const signed = tx.sign(aliases.allKeys());

  try {
    M.applyJsonTransaction(signed.toJSON());
    return { failures: [], cancelled: [], normalizations };
  } catch (e) {
    const parsed = parseLedgerError(e);
    if ('internal' in parsed) return { failures: [], cancelled: [], normalizations, internalError: aliases.humanize(parsed.internal) };
    return { failures: parsed.failures, cancelled: parsed.cancelled, normalizations };
  }
}
