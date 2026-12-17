import { Mina, PublicKey, TokenId } from 'o1js';
import { AliasMap } from './alias.js';
import { accountView } from './mirror.js';
import { AccountDiff, ChainAccount, DEFAULT_TOKEN_ID, FieldChange } from './types.js';
import { same } from './util.js';

function flatten(prefix: string, v: any, out: Map<string, string | undefined>) {
  if (v === undefined || v === null) {
    out.set(prefix, undefined);
  } else if (Array.isArray(v)) {
    v.forEach((x, i) => flatten(`${prefix}[${i}]`, x, out));
  } else if (typeof v === 'object') {
    for (const [k, x] of Object.entries(v)) flatten(prefix ? `${prefix}.${k}` : k, x, out);
  } else {
    out.set(prefix, String(v));
  }
}

function flat(view: Record<string, any>): Map<string, string | undefined> {
  const m = new Map<string, string | undefined>();
  for (const [k, v] of Object.entries(view)) flatten(k, v, m);
  return m;
}

/**
 * F6: before/after per touched account, expressed in real keys.
 * "Before" is the real chain account, "after" is the mirror after the transaction ran. Nonce is reported
 * as the real nonce plus the delta the transaction caused, because the mirror's own nonce is not real.
 */
export function computeDiff(
  touched: { publicKey: string; tokenId: string }[],
  chain: Map<string, ChainAccount>,
  baseline: Map<string, any>,
  aliases: AliasMap
): AccountDiff[] {
  const restore = (s: string) => aliases.realOf(s) ?? s;
  const diffs: AccountDiff[] = [];
  for (const t of touched) {
    const ref = `${t.publicKey}:${t.tokenId}`;
    let after: any;
    try {
      after = Mina.getAccount(PublicKey.fromBase58(aliases.aliasOf(t.publicKey)), t.tokenId === DEFAULT_TOKEN_ID ? undefined : TokenId.fromBase58(aliases.aliasTokenOf(t.tokenId)));
    } catch {
      continue; // account does not exist after the transaction
    }
    const chainAcct = chain.get(ref) as any;
    const base = baseline.get(ref);
    const afterView = accountView(after, restore);
    const beforeView = chainAcct ? accountView(chainAcct) : {};
    const a = flat(afterView);
    const b = flat(beforeView);
    const changes: FieldChange[] = [];
    for (const k of new Set([...a.keys(), ...b.keys()])) {
      if (!same(a.get(k), b.get(k))) changes.push({ field: k, before: b.get(k), after: a.get(k) });
    }
    const realNonce = chainAcct ? BigInt(chainAcct.nonce.toString()) : 0n;
    const delta = BigInt(after.nonce.toString()) - (base ? BigInt(base.nonce.toString()) : 0n);
    if (delta !== 0n) changes.push({ field: 'nonce', before: realNonce.toString(), after: (realNonce + delta).toString() });
    if (changes.length || !chainAcct) diffs.push({ publicKey: t.publicKey, tokenId: t.tokenId, created: !chainAcct, changes });
  }
  return diffs;
}
