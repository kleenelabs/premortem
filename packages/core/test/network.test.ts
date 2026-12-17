// Tests against the live mainnet node. Off by default (flaky by nature): PREMORTEM_NETWORK_TESTS=1 pnpm test
import { beforeAll, describe, expect, it } from 'vitest';
import { AccountUpdate, Mina, PrivateKey, initializeBindings } from 'o1js';
import { GraphqlSource, resolveEndpoints, simulate } from '../src/index.js';

const enabled = process.env.PREMORTEM_NETWORK_TESTS === '1';
const TOKEN = 'wSHV2S4qX9jFsLjQo8r1BsMLH2ZRKsZx6EJd1sbozGPieEC4Jf';

async function recentBlockCreators(endpoint: string, n = 10): Promise<string[]> {
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ query: `{ bestChain(maxLength: ${n}) { creator } }` }),
  });
  const body: any = await res.json();
  return [...new Set<string>(body.data.bestChain.map((b: any) => b.creator))];
}

describe.skipIf(!enabled)('live mainnet (GraphqlSource)', () => {
  const endpoints = enabled ? resolveEndpoints('mainnet') : [];
  const src = new GraphqlSource(endpoints);
  let senderPk = '';
  let receiverPk = '';

  beforeAll(async () => {
    await initializeBindings();
    const creators = await recentBlockCreators(endpoints[0]!);
    expect(creators.length).toBeGreaterThanOrEqual(2);
    [senderPk, receiverPk] = creators as [string, string];
  });

  it('fetches an existing account and reports a missing one as undefined', async () => {
    const real = await src.getAccount(senderPk, TOKEN);
    expect(real).toBeDefined();
    const missing = await src.getAccount(PrivateKey.random().toPublicKey().toBase58(), TOKEN);
    expect(missing).toBeUndefined();
  });

  it('fetches the network state', async () => {
    const ns = await src.getNetworkState();
    expect(Number(ns.blockchainLength.toString())).toBeGreaterThan(500000);
  });

  async function paymentJson(nonce: string) {
    const L: any = await Mina.LocalBlockchain({ proofsEnabled: false });
    Mina.setActiveInstance(L);
    const [a, b] = L.testAccounts;
    const tx = await Mina.transaction({ sender: a, fee: 100_000_000 }, async () => {
      const au = AccountUpdate.createSigned(a);
      au.send({ to: b, amount: 1_000_000_000 });
    });
    let json = tx.toJSON().split(a.toBase58()).join(senderPk).split(b.toBase58()).join(receiverPk);
    const obj = JSON.parse(json);
    obj.feePayer.body.nonce = nonce;
    return obj;
  }

  it('simulates a real payment against real mainnet state', async () => {
    const real: any = await src.getAccount(senderPk, TOKEN);
    const tx = await paymentJson(real.nonce.toString());
    const r = await simulate(tx, { source: src });
    expect(r.failures.map((f) => f.code)).toEqual([]);
    expect(r.status).toBe('success');
    expect(r.limitations).toEqual([]); // the mirror matched the real account exactly
    const sender = r.diff.find((d) => d.publicKey === senderPk)!;
    const bal = sender.changes.find((c) => c.field === 'balance')!;
    expect(BigInt(bal.before!) - BigInt(bal.after!)).toBe(1_100_000_000n); // amount + fee
    expect(r.meta.blockchainLength).toMatch(/^\d+$/);
  });

  it('flags a stale nonce on a real account', async () => {
    const real: any = await src.getAccount(senderPk, TOKEN);
    const tx = await paymentJson((BigInt(real.nonce.toString()) + 5n).toString());
    const r = await simulate(tx, { source: src });
    expect(r.status).toBe('failed');
    expect(r.failures.map((f) => f.code)).toContain('Account_nonce_precondition_unsatisfied');
  });

  it('reports an unreachable network as a network error, not a verdict', async () => {
    const bad = new GraphqlSource(['http://127.0.0.1:9/graphql'], 2000);
    const tx = await paymentJson('0');
    await expect(simulate(tx, { source: bad })).rejects.toMatchObject({ kind: 'network' });
  });
});
