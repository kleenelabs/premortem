// A REAL mainnet zkApp transaction (block 582372: two proof updates, a custom token, a zkApp token account),
// replayed offline against the node responses recorded while it was simulated.
// The transaction was already applied on chain, so replaying it against later state must fail, and for
// specific reasons. This does not measure agreement with the chain (the state at send time is unknown); it
// checks that real data goes through the whole pipeline: GraphQL parsing, mirroring of real zkApp and token
// accounts, re-signing, applying, explaining.
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PremortemError, simulate, transactionFromGraphql } from '../src/index.js';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/real/mainnet-token-tx.json', import.meta.url), 'utf8'));
const DEFAULT = 'wSHV2S4qX9jFsLjQo8r1BsMLH2ZRKsZx6EJd1sbozGPieEC4Jf';

const realFetch = globalThis.fetch;
const unrecorded: string[] = [];
beforeAll(() => {
  globalThis.fetch = (async (_url: any, init?: any) => {
    const body = typeof init?.body === 'string' ? init.body : '';
    const text = fixture.responses[body];
    if (text === undefined) {
      unrecorded.push(body.slice(0, 80));
      throw new Error('request was not recorded');
    }
    return new Response(text, { status: 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
});
afterAll(() => {
  globalThis.fetch = realFetch;
});

describe('real mainnet zkApp transaction, replayed offline', () => {
  const tx = transactionFromGraphql(fixture.command);
  const parsed = JSON.parse(tx);

  it('is what we think it is: it succeeded on chain, uses proofs and a custom token', () => {
    expect(fixture.failureReasonOnChain).toBeNull();
    expect(parsed.accountUpdates).toHaveLength(6);
    expect(parsed.accountUpdates.filter((u: any) => u.body.authorizationKind.isProved)).toHaveLength(2);
    expect(parsed.accountUpdates.some((u: any) => u.body.tokenId !== DEFAULT)).toBe(true);
  });

  it('goes through the whole pipeline and finds why it cannot be applied again', async () => {
    const r = await simulate(tx, { network: 'mainnet' });
    expect(unrecorded).toEqual([]); // nothing but the recorded node answers was needed
    expect(r.status).toBe('failed');
    const got = r.failures.map((f) => `${f.code}@${f.accountUpdate}`).sort();
    expect(got).toEqual(
      [
        'Account_nonce_precondition_unsatisfied@fee-payer', // used nonce 7, the account is at 8
        'Protocol_state_precondition_unsatisfied@2', // its slot window has passed
        'Account_nonce_precondition_unsatisfied@5', // the token account's nonce moved on
        'Invalid_fee_excess@5', // it paid the creation fee of a token account that exists now
        'Update_not_permitted_app_state@5', // that account was initialised by this very transaction, and now needs a proof
      ].sort()
    );
  });

  it('mirrors the real zkApp accounts and the real token account exactly', async () => {
    const r = await simulate(tx, { network: 'mainnet' });
    expect(r.limitations).toEqual([]);
  });

  it('explains each failure with the real numbers', async () => {
    const r = await simulate(tx, { network: 'mainnet' });
    const by = (code: string, au: number | 'fee-payer') => r.failures.find((f) => f.code === code && f.accountUpdate === au)!;
    const fp = by('Account_nonce_precondition_unsatisfied', 'fee-payer');
    expect(fp.explanation.expected).toBe('7');
    expect(fp.explanation.actual).toBe('8');
    const slot = by('Protocol_state_precondition_unsatisfied', 2);
    expect(slot.explanation.summary).toMatch(/globalSlotSinceGenesis: needs 1058400 \.\. 1058484/);
    expect(by('Update_not_permitted_app_state', 5).explanation.summary).toMatch(/requires proof and the update was authorized with signature/);
  });

  it('shows real keys and the real token id, never the throwaway ones', async () => {
    const r = await simulate(tx, { network: 'mainnet' });
    const real = new Set<string>([parsed.feePayer.body.publicKey, ...parsed.accountUpdates.map((u: any) => u.body.publicKey)]);
    const keys: string[] = JSON.stringify(r).match(/B62q[1-9A-HJ-NP-Za-km-z]{51}/g) ?? [];
    expect(keys.filter((k) => !real.has(k))).toEqual([]);
    const tokens = new Set(parsed.accountUpdates.map((u: any) => u.body.tokenId));
    const seen: string[] = JSON.stringify(r).match(/\bw[A-Za-z0-9]{50}\b|\bx[A-Za-z0-9]{50}\b/g) ?? [];
    expect(seen.filter((t) => !tokens.has(t))).toEqual([]);
  });

  it('is deterministic: it gives what was recorded when the fixture was made', async () => {
    const r = await simulate(tx, { network: 'mainnet' });
    expect(r.failures.map((f) => f.code)).toEqual(fixture.simulated.codes);
  });
});

describe('transactionFromGraphql', () => {
  it('keeps what simulate() needs', () => {
    const parsed = JSON.parse(transactionFromGraphql(fixture.command));
    expect(Object.keys(parsed).sort()).toEqual(['accountUpdates', 'feePayer', 'memo']);
    expect(parsed.accountUpdates[2].authorization.proof).toEqual(expect.any(String));
    expect(parsed.accountUpdates[0].authorization.proof).toBeNull();
  });
  it('refuses something that is not a zkApp command', () => {
    expect(() => transactionFromGraphql({} as any)).toThrowError(PremortemError);
    expect(() => transactionFromGraphql({ zkappCommand: { feePayer: { body: {}, authorization: null } } } as any)).toThrowError(/accountUpdates/);
  });
});
