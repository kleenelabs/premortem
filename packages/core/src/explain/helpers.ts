import type { ZkappCommandJson } from '../parse.js';
import type { AccountUpdateRef, ChainAccount, NetworkState, PreflightCheck } from '../types.js';
import { formatMina, plain, shortKey } from '../util.js';

export interface ExplainContext {
  code: string;
  detail?: number | string;
  accountUpdate: AccountUpdateRef;
  /** The transaction as the user wrote it (real keys). */
  tx: ZkappCommandJson;
  /** The account update this failure belongs to (undefined for the fee payer). */
  au?: any;
  /** The account on chain, `undefined` if it does not exist. */
  account?: ChainAccount;
  network: NetworkState;
  checks: PreflightCheck[];
  /** `publicKey:tokenId` of every account the transaction touches that exists on chain. */
  existing?: Set<string>;
}

export function labelOf(ctx: ExplainContext): string {
  if (ctx.accountUpdate === 'fee-payer') return `The fee payer (${shortKey(ctx.tx.feePayer.body.publicKey)})`;
  const pk = ctx.au?.body?.publicKey;
  return `AU #${ctx.accountUpdate}${pk ? ` (${shortKey(pk)})` : ''}`;
}

/** Name of a permission as o1js `Permissions.*` would call it. */
export function authName(perm: any): string {
  const p = plain(perm?.auth ?? perm);
  if (!p) return 'unknown';
  const { constant, signatureNecessary, signatureSufficient } = p;
  if (constant && signatureNecessary && !signatureSufficient) return 'impossible';
  if (constant && !signatureNecessary && signatureSufficient) return 'none';
  if (!constant && signatureNecessary && signatureSufficient) return 'signature';
  if (!constant && !signatureNecessary && !signatureSufficient) return 'proof';
  if (!constant && !signatureNecessary && signatureSufficient) return 'proof or signature';
  return JSON.stringify(p);
}

export function auAuthorization(au: any): 'signature' | 'proof' | 'none' {
  const k = au?.body?.authorizationKind;
  if (k?.isProved) return 'proof';
  if (k?.isSigned) return 'signature';
  return 'none';
}

export function range(r: { lower: string; upper: string } | null | undefined, fmt: (s: string) => string = (s) => s): string {
  if (!r) return 'any';
  return r.lower === r.upper ? fmt(r.lower) : `${fmt(r.lower)} .. ${fmt(r.upper)}`;
}

export const mina = (s: string) => formatMina(s);

/** Signed balance change of an account update as a bigint (nanomina). */
export function balanceChangeOf(au: any): bigint {
  const bc = au?.body?.balanceChange;
  if (!bc) return 0n;
  const m = BigInt(bc.magnitude);
  return bc.sgn === 'Negative' ? -m : m;
}

export function inRange(v: bigint, r: { lower: string; upper: string } | null | undefined): boolean {
  if (!r) return true;
  return BigInt(r.lower) <= v && v <= BigInt(r.upper);
}
