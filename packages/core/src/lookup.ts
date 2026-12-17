import { GraphqlZkappCommand, transactionFromGraphql, ZKAPP_COMMAND_FIELDS } from './graphql.js';
import { withEndpoints } from './source.js';
import { PremortemError } from './types.js';

/** How many recent blocks a public node still holds (its transition frontier). */
export const FRONTIER_BLOCKS = 290;

/** Mina transaction hashes are base58 strings of about 52 characters that start with "5". */
export const HASH_PATTERN = /^5[1-9A-HJ-NP-Za-km-z]{50,53}$/;
export const looksLikeHash = (s: string) => HASH_PATTERN.test(s.trim());

export interface FoundTransaction {
  hash: string;
  /** the transaction as `simulate()` takes it */
  tx: string;
  where: 'pool' | 'block';
  block?: number;
  /** failure codes the chain recorded, if the transaction was included and failed */
  failedOnChain?: string[];
}

async function graphql(url: string, query: string): Promise<any> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'user-agent': 'premortem' },
    body: JSON.stringify({ query }),
    signal: AbortSignal.timeout(45_000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const body: any = await res.json();
  if (body.errors?.length) throw new Error(String(body.errors[0].message).slice(0, 160));
  return body.data;
}

/**
 * Load a zkApp transaction by its hash from a Mina node: first the pending pool, then the blocks the node still
 * holds (see FRONTIER_BLOCKS). A node does not serve older transactions; that needs an archive source.
 */
export async function findTransaction(hash: string, endpoints: string[]): Promise<FoundTransaction> {
  const h = hash.trim();
  if (!HASH_PATTERN.test(h)) {
    throw new PremortemError(`"${h.slice(0, 60)}" does not look like a Mina transaction hash (base58, about 52 characters, starts with 5).`, 'invalid-input');
  }
  return withEndpoints(endpoints, `look up transaction ${h}`, async (url) => {
    const pool = await graphql(url, `{ pooledZkappCommands(hashes: ["${h}"]) { ${ZKAPP_COMMAND_FIELDS} } }`);
    const pending = (pool.pooledZkappCommands as GraphqlZkappCommand[] | null)?.[0];
    if (pending) return { hash: h, tx: transactionFromGraphql(pending), where: 'pool' as const };

    const chain = await graphql(url, `{ bestChain(maxLength: ${FRONTIER_BLOCKS}) { protocolState { consensusState { blockHeight } } transactions { zkappCommands { ${ZKAPP_COMMAND_FIELDS} } } } }`);
    for (const b of (chain.bestChain ?? []) as any[]) {
      for (const c of b.transactions?.zkappCommands ?? []) {
        if (c.hash !== h) continue;
        const failures = (c.failureReason as { failures: string[] }[] | null)?.flatMap((f) => f.failures) ?? [];
        return {
          hash: h,
          tx: transactionFromGraphql(c),
          where: 'block' as const,
          block: Number(b.protocolState.consensusState.blockHeight),
          failedOnChain: failures.length ? failures : undefined,
        };
      }
    }
    // an answer, not an error: do not try the next endpoint for a "not found"
    return { hash: h, tx: '', where: 'block' as const, block: -1 };
  }).then((f) => {
    if (f.block === -1 && f.tx === '') {
      throw new PremortemError(
        `Transaction ${h} is not in the node's pool and not in its last ${FRONTIER_BLOCKS} blocks (about 14 hours). Older transactions can only be loaded from an archive source, which is not available. Paste the transaction JSON instead.`,
        'not-found'
      );
    }
    return f;
  });
}
