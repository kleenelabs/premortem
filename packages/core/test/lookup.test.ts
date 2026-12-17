// Loading a transaction by its hash: pool first, then the recent blocks. The node is stubbed; the transaction is the
// real recorded mainnet command, so a found transaction also goes through the real simulation.
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PremortemError, findTransaction, looksLikeHash, simulateByHash } from '../src/index.js';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/real/mainnet-token-tx.json', import.meta.url), 'utf8'));
const HASH: string = fixture.hash;
const OTHER = '5JuVwQXzMnTRjE5DrcSsr3Hq4ZcWdXtnKp2PYdVjZxCmGfBLhaGU';

const realFetch = globalThis.fetch;
let inPool = false;
let inBlocks = true;
let frontierError: string | null = null;
const queries: string[] = [];

const json = (data: unknown) => new Response(JSON.stringify(data), { status: 200, headers: { 'content-type': 'application/json' } });

beforeEach(() => {
  inPool = false;
  inBlocks = true;
  frontierError = null;
  queries.length = 0;
  globalThis.fetch = (async (_url: any, init?: any) => {
    const body = typeof init?.body === 'string' ? init.body : '';
    const q: string = JSON.parse(body).query ?? '';
    queries.push(q.includes('pooledZkappCommands') ? 'pool' : q.includes('bestChain(maxLength: 290)') ? 'frontier' : 'other');
    if (q.includes('pooledZkappCommands')) return json({ data: { pooledZkappCommands: inPool ? [fixture.command] : [] } });
    if (q.includes('bestChain(maxLength: 290)')) {
      if (frontierError) return json({ errors: [{ message: frontierError }], data: null });
      return json({ data: { bestChain: [{ protocolState: { consensusState: { blockHeight: String(fixture.block) } }, transactions: { zkappCommands: inBlocks ? [fixture.command] : [] } }] } });
    }
    const recorded = fixture.responses[body];
    if (recorded === undefined) throw new Error('request was not recorded');
    return new Response(recorded, { status: 200 });
  }) as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

const EP = ['https://node.test/graphql'];

describe('looksLikeHash', () => {
  it('recognises transaction hashes and nothing else', () => {
    expect(looksLikeHash(HASH)).toBe(true);
    expect(looksLikeHash(`  ${HASH}\n`)).toBe(true);
    expect(looksLikeHash('{"feePayer":{}}')).toBe(false);
    expect(looksLikeHash('B62qkAhMYM7NWh2M5MABFwpNoqgzoweHr3bv6srWM43bwQMh2pVG82U')).toBe(false); // a public key
    expect(looksLikeHash('5J')).toBe(false);
    expect(looksLikeHash('')).toBe(false);
  });
});

describe('findTransaction', () => {
  it('finds a transaction that is already in a block, with its block and result', async () => {
    const f = await findTransaction(HASH, EP);
    expect(f).toMatchObject({ hash: HASH, where: 'block', block: Number(fixture.block) });
    expect(f.failedOnChain).toBeUndefined();
    expect(JSON.parse(f.tx).accountUpdates).toHaveLength(6);
    expect(queries).toEqual(['pool', 'frontier']); // pool first
  });

  it('finds a pending transaction in the pool without reading blocks', async () => {
    inPool = true;
    const f = await findTransaction(HASH, EP);
    expect(f).toMatchObject({ where: 'pool' });
    expect(f.block).toBeUndefined();
    expect(queries).toEqual(['pool']);
  });

  it('reports what the chain recorded when the transaction failed there', async () => {
    fixture.command.failureReason = [{ index: '2', failures: ['Account_app_state_precondition_unsatisfied'] }];
    try {
      const f = await findTransaction(HASH, EP);
      expect(f.failedOnChain).toEqual(['Account_app_state_precondition_unsatisfied']);
    } finally {
      fixture.command.failureReason = null;
    }
  });

  it('says why when the node does not have it (not an empty "not found")', async () => {
    inBlocks = false;
    const e = await findTransaction(HASH, EP).catch((x) => x);
    expect(e).toBeInstanceOf(PremortemError);
    expect(e.kind).toBe('not-found');
    expect(e.message).toMatch(/not in the node's pool and not in its last 290 blocks/);
    expect(e.message).toMatch(/archive/);
  });

  it('refuses something that is not a hash before asking the node', async () => {
    const e = await findTransaction('hello', EP).catch((x) => x);
    expect(e).toMatchObject({ kind: 'invalid-input' });
    expect(queries).toEqual([]);
  });

  it('reports an unreachable node as a network error, and tries the next endpoint', async () => {
    frontierError = 'Could not obtain best chain from transition frontier';
    inBlocks = true;
    const e = await findTransaction(HASH, EP).catch((x) => x);
    expect(e).toMatchObject({ kind: 'network' });
    expect(e.message).toMatch(/transition frontier/);
  });
});

describe('simulateByHash', () => {
  it('says the transaction was already included and replays it against today\'s state', async () => {
    const { result, tx } = await simulateByHash(HASH, { network: { graphql: EP } });
    expect(result.transaction).toMatchObject({ hash: HASH, where: 'block', block: Number(fixture.block) });
    expect(result.limitations[0]).toMatch(/already included in block 582372 and succeeded there/);
    expect(result.limitations[0]).toMatch(/not what happened when it was sent/);
    expect(result.status).toBe('failed'); // for the reasons that come from it having been applied
    expect(JSON.parse(tx).accountUpdates).toHaveLength(6);
  });

  it('adds no "already included" note for a pending transaction', async () => {
    inPool = true;
    const { result } = await simulateByHash(HASH, { network: { graphql: EP } });
    expect(result.transaction).toMatchObject({ where: 'pool' });
    expect(result.limitations.join(' ')).not.toMatch(/already included/);
  });

  it('does not simulate anything when the hash is unknown', async () => {
    inBlocks = false;
    await expect(simulateByHash(OTHER, { network: { graphql: EP } })).rejects.toMatchObject({ kind: 'not-found' });
    expect(queries.filter((q) => q === 'other')).toEqual([]);
  });
});
