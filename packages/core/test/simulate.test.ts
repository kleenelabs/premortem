import { beforeAll, describe, expect, it } from 'vitest';
import { Field, Mina, UInt32 } from 'o1js';
import { PremortemError, simulate } from '../src/index.js';
import {
  World,
  buildNetworkPrecondition,
  buildPayment,
  buildPaymentFromOther,
  buildPaymentThenForbiddenEdit,
  buildPaymentToNewAccount,
  buildTokenTransfer,
  buildUpdate,
  createWorld,
  customTokenId,
  sendUpdate,
  setupToken,
} from './scenarios.js';

let w: World;
beforeAll(async () => {
  w = await createWorld();
});

const fee = 100_000_000;
const codes = (r: { failures: { code: string }[] }) => r.failures.map((f) => f.code);

describe('simulate: success path', () => {
  it('passes a proof transaction on unchanged state and shows the diff in real keys', async () => {
    const tx = await buildUpdate(w, 99);
    const r = await simulate(tx, { source: w.snapshot() });
    expect(r.status).toBe('success');
    expect(r.failures).toEqual([]);
    const z = r.diff.find((d) => d.publicKey === w.Z.toBase58());
    expect(z?.changes).toContainEqual({ field: 'appState[0]', before: '11', after: '99' });
    // the fee payer pays the fee and its nonce moves by exactly one (real nonce -> real nonce + 1)
    const p = r.diff.find((d) => d.publicKey === w.P.toBase58())!;
    const nonce = p.changes.find((c) => c.field === 'nonce')!;
    expect(BigInt(nonce.after!) - BigInt(nonce.before!)).toBe(1n);
    const bal = p.changes.find((c) => c.field === 'balance')!;
    expect(BigInt(bal.before!) - BigInt(bal.after!)).toBe(100_000_000n);
    expect(r.accountUpdates.every((a) => a.status === 'ok')).toBe(true);
  });

  it('never hides what it changed or assumed', async () => {
    const r = await simulate(await buildUpdate(w, 99), { source: w.snapshot() });
    const kinds = r.normalizations.map((n) => n.kind);
    expect(kinds).toContain('alias-keys');
    expect(kinds).toContain('fee-payer-nonce');
    expect(kinds).toContain('network-state');
    expect(r.assumptions.join(' ')).toMatch(/Proofs are not verified/);
    expect(r.assumptions.join(' ')).toMatch(/Signatures are not verified/);
  });

  it('moves money in a payment and reports the balance diff', async () => {
    const r = await simulate(await buildPayment(w), { source: w.snapshot() });
    expect(r.status).toBe('success');
    const q = r.diff.find((d) => d.publicKey === w.Q.toBase58());
    const change = q?.changes.find((c) => c.field === 'balance');
    expect(BigInt(change!.after!) - BigInt(change!.before!)).toBe(1_000_000_000n);
  });

  it('reports no real alias key anywhere in the output', async () => {
    const r = await simulate(await buildUpdate(w, 99), { source: w.snapshot() });
    const real = new Set([w.P, w.Q, w.Z].map((k) => k.toBase58()));
    const found = JSON.stringify(r).match(/B62q[1-9A-HJ-NP-Za-km-z]{51}/g) ?? [];
    expect(found.filter((k) => !real.has(k))).toEqual([]);
  });
});

describe('simulate: failures are explained', () => {
  it('stale appState precondition: names the field, expected and actual value', async () => {
    const stale = await buildUpdate(w, 99); // built against appState[0] = 11
    await sendUpdate(w, 55, w.Q); // somebody else (not the fee payer) moves it to 55
    const r = await simulate(stale, { source: w.snapshot() });
    expect(r.status).toBe('failed');
    expect(codes(r)).toEqual(['Account_app_state_precondition_unsatisfied']);
    const f = r.failures[0]!;
    expect(f.origin).toBe('ledger');
    expect(f.detail).toBe(0);
    expect(f.explanation.summary).toContain('appState[0]');
    expect(f.explanation.expected).toContain('11');
    expect(f.explanation.actual).toContain('55');
    expect(f.explanation.fix).toMatch(/Rebuild/);
    expect(r.diff).toEqual([]); // no diff for a failed simulation
    // no throwaway key may leak into a failure report either
    const real = new Set([w.P, w.Q, w.Z].map((k) => k.toBase58()));
    const found = JSON.stringify(r).match(/B62q[1-9A-HJ-NP-Za-km-z]{51}/g) ?? [];
    expect(found.filter((k) => !real.has(k))).toEqual([]);
  });

  it('stale fee payer nonce is found by pre-flight', async () => {
    const stale = await buildUpdate(w, 7);
    await sendUpdate(w, 8);
    await sendUpdate(w, 9);
    const r = await simulate(stale, { source: w.snapshot() });
    expect(r.status).toBe('failed');
    expect(codes(r)).toContain('Account_nonce_precondition_unsatisfied');
    const f = r.failures.find((x) => x.code === 'Account_nonce_precondition_unsatisfied')!;
    expect(f.origin).toBe('preflight');
    expect(f.accountUpdate).toBe('fee-payer');
    expect(r.preflight.find((c) => c.kind === 'fee payer nonce')?.passed).toBe(false);
  });

  it('stale account nonce precondition is found by pre-flight and reported as a normalization', async () => {
    const stale = await buildPayment(w, { noncePrecondition: true });
    await sendUpdate(w, 12);
    const r = await simulate(stale, { source: w.snapshot() });
    expect(codes(r)).toContain('Account_nonce_precondition_unsatisfied');
    const n = r.normalizations.find((x) => x.kind === 'account-nonce-precondition');
    expect(n?.checkedIn).toBe('pre-flight');
    expect(n?.before).toContain('lower');
  });

  it('a signed update on an account that is not the fee payer is not flagged as a replay (regression)', async () => {
    // its replay protection is "increment nonce + nonce precondition"; removing the precondition broke it
    const tx = await buildPaymentFromOther(w);
    const au = tx.accountUpdates.find((a: any) => a.body.incrementNonce);
    expect(au.body.preconditions.account.nonce).not.toBeNull();
    const r = await simulate(tx, { source: w.snapshot() });
    expect(r.failures.map((f) => f.code)).toEqual([]);
    expect(r.status).toBe('success');
    const n = r.normalizations.find((x) => x.kind === 'account-nonce-precondition')!;
    expect(n.checkedIn).toBe('pre-flight');
    expect(n.after).not.toBe('null'); // moved to the mirror's nonce, not removed
  });

  it('a stale nonce precondition on such an update is reported once, by pre-flight', async () => {
    const tx = await buildPaymentFromOther(w);
    await w.onSource(async () => {
      const t = await Mina.transaction({ sender: w.Q, fee }, async () => {
        await w.app.update(Field(77));
      });
      await t.prove();
      await t.sign([w.Q.key]).send(); // Q's nonce moves on
    });
    const r = await simulate(tx, { source: w.snapshot() });
    expect(r.status).toBe('failed');
    expect(r.failures.map((f) => f.code)).toEqual(['Account_nonce_precondition_unsatisfied']);
    expect(r.failures[0]!.origin).toBe('preflight');
  });

  it('a nonce precondition that still holds passes', async () => {
    const r = await simulate(await buildPayment(w, { noncePrecondition: true }), { source: w.snapshot() });
    expect(r.status).toBe('success');
    expect(r.preflight.find((c) => c.kind === 'account nonce precondition')?.passed).toBe(true);
  });

  it('permission: explains what the account requires and what the update used', async () => {
    const r = await simulate(await buildPaymentThenForbiddenEdit(w), { source: w.snapshot() });
    expect(r.status).toBe('failed');
    const f = r.failures.find((x) => x.code === 'Update_not_permitted_app_state')!;
    expect(f).toBeDefined();
    expect(f.explanation.summary).toMatch(/proof or signature/);
    expect(f.explanation.summary).toMatch(/authorized with none/);
  });

  it('groups Cancelled account updates under the real failure', async () => {
    const r = await simulate(await buildPaymentThenForbiddenEdit(w), { source: w.snapshot() });
    expect(codes(r)).not.toContain('Cancelled');
    const f = r.failures.find((x) => x.code === 'Update_not_permitted_app_state')!;
    expect(f.cancelledAccountUpdates.length).toBeGreaterThan(0);
    expect(r.accountUpdates.filter((a) => a.status === 'cancelled').map((a) => a.index)).toEqual(f.cancelledAccountUpdates);
  });

  it('insufficient balance', async () => {
    const r = await simulate(await buildPayment(w, { amount: 999_000_000_000_000 }), { source: w.snapshot() });
    expect(r.status).toBe('failed');
    // for zkApp account updates the ledger reports an underfunded sender as Overflow
    expect(codes(r)).toContain('Overflow');
    const f = r.failures.find((x) => x.code === 'Overflow')!;
    expect(f.explanation.summary).toMatch(/only holds/);
    expect(f.explanation.expected).toMatch(/balance >=/);
  });

  it('network state: blockchainLength out of range', async () => {
    await w.onSource(() => w.Source.setBlockchainLength(UInt32.from(1000)));
    const r = await simulate(await buildNetworkPrecondition(w, 'length'), { source: w.snapshot() });
    expect(codes(r)).toContain('Protocol_state_precondition_unsatisfied');
    expect(r.failures[0]!.explanation.summary).toContain('blockchainLength');
  });

  it('network state: validWhile out of range', async () => {
    await w.onSource(() => w.Source.setGlobalSlot(500));
    const r = await simulate(await buildNetworkPrecondition(w, 'validWhile'), { source: w.snapshot() });
    expect(codes(r)).toContain('Valid_while_precondition_unsatisfied');
    expect(r.failures[0]!.explanation.summary).toMatch(/slot 500/);
  });

  it('fee payer that does not exist on the network', async () => {
    const tx = await buildUpdate(w, 5);
    const r = await simulate(tx, { source: w.snapshot({ without: [w.P] }) });
    expect(r.status).toBe('failed');
    expect(codes(r)).toEqual(['Fee_payer_not_found']);
    expect(r.limitations.join(' ')).toMatch(/not applied to the ledger/);
  });
});

describe('simulate: accounts created by the transaction', () => {
  it('creates the receiver when the creation fee is paid', async () => {
    const { json, fresh } = await buildPaymentToNewAccount(w, { fundFee: true });
    const r = await simulate(json, { source: w.snapshot() });
    expect(r.failures.map((f) => f.code)).toEqual([]);
    expect(r.status).toBe('success');
    const d = r.diff.find((x) => x.publicKey === fresh.toBase58())!;
    expect(d.created).toBe(true);
    expect(d.changes.find((c) => c.field === 'balance')!.after).toBe('5000000000');
  });

  it('fails when nobody pays the account creation fee', async () => {
    const { json } = await buildPaymentToNewAccount(w, { fundFee: false });
    const r = await simulate(json, { source: w.snapshot() });
    expect(r.status).toBe('failed');
    expect(r.failures.map((f) => f.code)).toEqual(['Invalid_fee_excess']);
    const f = r.failures[0]!;
    expect(f.explanation.summary).toMatch(/creates 1 new account/);
    expect(f.explanation.summary).toMatch(/creation fee/);
    expect(f.explanation.fix).toMatch(/fundNewAccount/);
  });

  it('gives the same verdict for a payment smaller than the creation fee', async () => {
    const { json } = await buildPaymentToNewAccount(w, { fundFee: false, amount: 100_000_000 });
    const r = await simulate(json, { source: w.snapshot() });
    expect(r.status).toBe('failed');
    expect(r.failures[0]!.code).toBe('Invalid_fee_excess');
  });
});

describe('simulate: custom tokens', () => {
  it('simulates a token transfer, and shows the real token id and keys in the diff', async () => {
    const { tokenId, id58 } = await setupToken(w);
    const tx = await buildTokenTransfer(w, tokenId, 300);
    const r = await simulate(tx, { source: w.snapshot() });
    expect(r.failures.map((f) => f.code)).toEqual([]);
    expect(r.status).toBe('success');
    const q = r.diff.find((d) => d.publicKey === w.Q.toBase58() && d.tokenId === id58)!;
    expect(q.changes.find((c) => c.field === 'balance')).toMatchObject({ before: '1000', after: '700' });
    const p = r.diff.find((d) => d.publicKey === w.P.toBase58() && d.tokenId === id58)!;
    expect(p.created).toBe(true);
    expect(p.changes.find((c) => c.field === 'balance')!.after).toBe('300');
    // only the default token and the real token id may appear, never the alias token id
    const seen: string[] = JSON.stringify(r).match(/\b[wx][A-Za-z0-9]{50}\b/g) ?? [];
    expect(seen.filter((t) => t !== id58 && t !== 'wSHV2S4qX9jFsLjQo8r1BsMLH2ZRKsZx6EJd1sbozGPieEC4Jf')).toEqual([]);
  });

  it('fails when more tokens are sent than the account holds', async () => {
    const { tokenId } = await setupToken(w);
    const r = await simulate(await buildTokenTransfer(w, tokenId, 5000), { source: w.snapshot() });
    expect(r.status).toBe('failed');
    expect(r.failures.length).toBeGreaterThan(0);
    expect(r.failures.every((f) => f.explanation.summary.length > 0)).toBe(true);
  });

  it('fails when nobody pays the creation fee of the new token account', async () => {
    const { tokenId } = await setupToken(w);
    const r = await simulate(await buildTokenTransfer(w, tokenId, 100, { fundNew: false }), { source: w.snapshot() });
    expect(r.status).toBe('failed');
  });

  it('says "no verdict" when the token owner takes no part in the transaction', async () => {
    const { tokenId } = await setupToken(w);
    const tx = await buildTokenTransfer(w, tokenId, 100);
    tx.accountUpdates = tx.accountUpdates.filter((a: any) => a.body.tokenId !== 'wSHV2S4qX9jFsLjQo8r1BsMLH2ZRKsZx6EJd1sbozGPieEC4Jf' || a.body.publicKey !== w.Z.toBase58());
    const r = await simulate(tx, { source: w.snapshot() });
    expect(r.status).toBe('unsupported');
    expect(r.limitations.join(' ')).toMatch(/custom token/);
  });
});

describe('simulate: honest about what it cannot judge', () => {
  it('returns "unsupported", never "success", for custom tokens', async () => {
    const tx = await buildPayment(w);
    tx.accountUpdates[0].body.tokenId = customTokenId(w);
    const r = await simulate(tx, { source: w.snapshot() });
    expect(r.status).toBe('unsupported');
    expect(r.limitations.join(' ')).toMatch(/custom token/);
  });

  it('rejects input that is not a transaction', async () => {
    await expect(simulate('nope', { source: w.snapshot() })).rejects.toBeInstanceOf(PremortemError);
  });

  it('needs a network or a source', async () => {
    await expect(simulate(await buildUpdate(w, 1))).rejects.toThrowError(/network.*source/);
  });
});

describe('simulate: progress', () => {
  it('reports the stages in order', async () => {
    const stages: string[] = [];
    await simulate(await buildUpdate(w, 31), { source: w.snapshot(), onProgress: (s) => stages.push(s) });
    expect(stages).toEqual(['fetch', 'mirror', 'apply']);
  });
  it('stops reporting where the work stops', async () => {
    const stages: string[] = [];
    await simulate(await buildUpdate(w, 32), { source: w.snapshot({ without: [w.P] }), onProgress: (s) => stages.push(s) });
    expect(stages).toEqual(['fetch']);
  });
});

describe('simulate: serialization', () => {
  it('runs overlapping calls one after the other', async () => {
    const tx = await buildUpdate(w, 21);
    const src = w.snapshot();
    const [a, b] = await Promise.all([simulate(tx, { source: src }), simulate(tx, { source: src })]);
    expect(a.status).toBe(b.status);
  });
});


describe('simulate: leaves the global o1js network alone', () => {
  // simulate() runs on a scratch LocalBlockchain. If it stayed the active instance, a caller that simulates and then
  // calls tx.send() in the same process would send to the scratch chain instead of the real network.
  it('restores the active instance after a successful run', async () => {
    const before = Mina.activeInstance;
    const r = await simulate(await buildPayment(w), { source: w.snapshot() });
    expect(r.status).toBe('success');
    expect(Mina.activeInstance).toBe(before);
  });

  it('restores the active instance after a run that finds a failure', async () => {
    const before = Mina.activeInstance;
    const { json } = await buildPaymentToNewAccount(w, { fundFee: false });
    const r = await simulate(json, { source: w.snapshot() });
    expect(r.status).toBe('failed');
    expect(Mina.activeInstance).toBe(before);
  });

  it('restores the active instance when the run throws', async () => {
    const before = Mina.activeInstance;
    await expect(simulate('{"not":"a transaction"}', { source: w.snapshot() })).rejects.toBeInstanceOf(PremortemError);
    expect(Mina.activeInstance).toBe(before);
  });
});


describe('simulate: pool minimum fee', () => {
  // The node's transaction pool refuses a fee below the minimum before the ledger sees the transaction (seen on
  // devnet: 100 nanomina -> "Insufficient fee"). The ledger replay alone would call such a transaction a success.
  const withFee = async (fee: string) => {
    const tx: any = structuredClone(await buildPayment(w));
    tx.feePayer.body.fee = fee;
    return tx;
  };

  it('fails a fee below the pool minimum with its own code, as a pre-flight finding', async () => {
    const r = await simulate(await withFee('100'), { source: w.snapshot() });
    expect(r.status).toBe('failed');
    const f = r.failures.find((x) => x.code === 'Fee_below_pool_minimum')!;
    expect(f).toBeDefined();
    expect(f.origin).toBe('preflight');
    expect(f.accountUpdate).toBe('fee-payer');
    expect(f.explanation.summary).toMatch(/Insufficient fee/);
    expect(r.preflight.find((c) => c.kind === 'fee minimum')?.passed).toBe(false);
  });

  it('accepts a fee exactly at the minimum', async () => {
    const r = await simulate(await withFee('1000000'), { source: w.snapshot() });
    expect(r.status).toBe('success');
    expect(r.preflight.find((c) => c.kind === 'fee minimum')?.passed).toBe(true);
  });

  it('one nanomina below the minimum fails', async () => {
    const r = await simulate(await withFee('999999'), { source: w.snapshot() });
    expect(r.failures.map((f) => f.code)).toContain('Fee_below_pool_minimum');
  });

  it('is reported even when the fee payer does not exist on the network', async () => {
    const r = await simulate(await withFee('0'), { source: w.snapshot({ without: [w.P] }) });
    expect(r.failures.map((f) => f.code)).toEqual(expect.arrayContaining(['Fee_below_pool_minimum', 'Fee_payer_not_found']));
  });
});
