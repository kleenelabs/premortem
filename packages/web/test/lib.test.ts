import { describe, expect, it } from 'vitest';
import type { Failure, SimulationResult } from '@premortem/core';
import { describeAccountUpdate } from '../lib/account-update';
import { formatMina, shortKey, tokenLabel } from '../lib/format';
import { formatJson } from '../lib/json';
import { snippetFor } from '../lib/snippet';
import { isShortValue, splitSummary, splitValue } from '../lib/summary';
import { buildTrace, groupSteps } from '../lib/trace';
import { ancestorsOf, buildRows, visibleRows } from '../lib/tree';
import { validateTx } from '../lib/validate';
import { HASH_PATTERN, looksLikeHash } from '../lib/hash';
import { HASH_PATTERN as CORE_HASH_PATTERN } from '../../core/src/lookup';

const K1 = 'B62qkAx7mNpR4vTqW9cLh2sYdE6uJfB3nZ8aGtV5rQwXoMiP1G82U';
const K2 = 'B62qrSb4Jw8eKpN2xHqT6mVcR9yLfD3aGzU7nWtE5sXoQiMv1dWjH';
const DEFAULT = 'wSHV2S4qX9jFsLjQo8r1BsMLH2ZRKsZx6EJd1sbozGPieEC4Jf';

describe('format', () => {
  it('formats MINA like the CLI', () => {
    expect(formatMina('1000000000')).toBe('1 MINA');
    expect(formatMina('-1100000000')).toBe('-1.1 MINA');
    expect(formatMina('219366805')).toBe('0.219366805 MINA');
    expect(formatMina(0n)).toBe('0 MINA');
  });
  it('shortens keys and labels tokens', () => {
    expect(shortKey(K1)).toBe('B62qkA…G82U');
    expect(tokenLabel(DEFAULT)).toBe('MINA');
    expect(tokenLabel('wXyZ1234abcdefghijklmnopqrstuvwxyz0000k9Qx')).toContain('custom token');
  });
});

describe('validateTx (F1 in the browser)', () => {
  it('says what it detected', () => {
    expect(validateTx('').state).toBe('empty');
    expect(validateTx('   ').state).toBe('empty');
    const bad = validateTx('{nope');
    expect(bad.state).toBe('bad');
    expect(bad.message).toMatch(/^Not valid JSON: /);
    const notTx = validateTx('{"kind":"payment"}');
    expect(notTx.state).toBe('not-zkapp');
    expect(notTx.message).toContain('missing feePayer and accountUpdates');
    expect(validateTx('{"feePayer":{}}').message).toContain('missing accountUpdates');
    const ok = validateTx('{"feePayer":{},"accountUpdates":[1,2]}');
    expect(ok).toMatchObject({ state: 'valid', accountUpdates: 2 });
    expect(ok.message).toContain('fee payer + 2 account update(s)');
  });
  it('does not mistake JSON that is not an object for a transaction', () => {
    expect(validateTx('[]').state).toBe('not-zkapp');
    expect(validateTx('null').state).toBe('not-zkapp');
    expect(validateTx('42').state).toBe('not-zkapp');
  });
});

describe('transaction hashes in the input', () => {
  const HASH = '5Jtgz9cWhDpNxhZmYM7GgemmiaUsCRgYrpJVzSbUur7vdRnEa1Jm';
  it('are recognised and say what will happen', () => {
    const c = validateTx(`  ${HASH}\n`);
    expect(c.state).toBe('hash');
    expect(c.message).toMatch(/looked up on the selected network/);
  });
  it('are not confused with JSON, keys or text', () => {
    expect(validateTx('B62qkAhMYM7NWh2M5MABFwpNoqgzoweHr3bv6srWM43bwQMh2pVG82U').state).toBe('bad');
    expect(validateTx('5J').state).toBe('bad');
    expect(looksLikeHash(HASH)).toBe(true);
  });
  it('use the same rule as the server (@premortem/core)', () => {
    expect(HASH_PATTERN.source).toBe(CORE_HASH_PATTERN.source);
  });
});

describe('formatJson', () => {
  const tx = { feePayer: { body: { nonce: '3' } }, accountUpdates: [{ body: { state: ['11', null, null], n: { lower: '0' } } }], memo: 'x' };
  it('keeps arrays of plain values on one line', () => {
    const { lines } = formatJson(tx);
    expect(lines.some((l) => l.includes('"state": ["11", null, null]'))).toBe(true);
  });
  it('is valid JSON when joined', () => {
    expect(JSON.parse(formatJson(tx).lines.join('\n'))).toEqual(tx);
  });
  it('remembers where every value sits', () => {
    const { lines, spans } = formatJson(tx);
    const s = spans.get('accountUpdates[0].body.state[0]')!;
    expect(lines[s.line]!.slice(s.start, s.end)).toBe('"11"');
    const n = spans.get('feePayer.body.nonce')!;
    expect(lines[n.line]!.slice(n.start, n.end)).toBe('"3"');
  });
  it('handles empty and big arrays and nested arrays of objects', () => {
    const v = { a: [], b: Array.from({ length: 50 }, (_, i) => i), c: [{ x: 1 }, { x: 2 }], d: {} };
    expect(JSON.parse(formatJson(v).lines.join('\n'))).toEqual(v);
  });
});

const failure = (over: Partial<Failure>): Failure => ({
  code: 'X',
  title: 'x',
  accountUpdate: 0,
  origin: 'ledger',
  explanation: { summary: 's', likelyCause: 'c', fix: 'f' },
  cancelledAccountUpdates: [],
  ...over,
});

describe('snippetFor', () => {
  const tx = {
    feePayer: { body: { publicKey: K1, fee: '1', nonce: '5' } },
    accountUpdates: [
      { body: { preconditions: { account: { state: [null, null], nonce: null } }, authorizationKind: { isSigned: true } } },
      { body: { preconditions: { account: { state: ['11', null], nonce: { lower: '3', upper: '3' } } }, authorizationKind: { isSigned: false, isProved: true } } },
    ],
  };
  it('points at the failing appState entry', () => {
    const s = snippetFor(failure({ code: 'Account_app_state_precondition_unsatisfied', accountUpdate: 1, detail: 0 }), tx)!;
    expect(s.where).toBe('tx.json · accountUpdates[1]');
    const bad = s.rows.find((r) => r.bad)!;
    expect(bad.text).toContain('"state": ["11", null]');
    expect(bad.text.slice(bad.hl![0], bad.hl![1])).toBe('"11"');
    expect(bad.no).toBe(s.line);
  });
  it('points at the fee payer nonce', () => {
    const s = snippetFor(failure({ code: 'Account_nonce_precondition_unsatisfied', accountUpdate: 'fee-payer' }), tx)!;
    expect(s.where).toBe('tx.json · feePayer');
    expect(s.rows.find((r) => r.bad)!.text).toContain('"nonce": "5"');
  });
  it('points permission failures at the authorization kind', () => {
    const s = snippetFor(failure({ code: 'Update_not_permitted_app_state', accountUpdate: 0 }), tx)!;
    expect(s.rows.find((r) => r.bad)!.text).toContain('"authorizationKind"');
  });
  it('gives up honestly when it cannot locate the cause', () => {
    expect(snippetFor(failure({ code: 'Invalid_fee_excess', accountUpdate: 1 }), tx)).toBeNull();
    expect(snippetFor(failure({ code: 'Account_app_state_precondition_unsatisfied', accountUpdate: 9, detail: 0 }), tx)).toBeNull();
  });
});

describe('splitSummary / splitValue', () => {
  it('finds the account update reference', () => {
    const s = splitSummary('AU #1 (B62qrS…dWjH) expected appState[0] to be 11, but the chain has 55.');
    expect(s).toMatchObject({ pre: '', ref: 'AU #1 (B62qrS…dWjH)', target: 1 });
    expect(s.post).toMatch(/^ expected appState\[0\]/);
  });
  it('finds the fee payer reference', () => {
    const a = splitSummary('The fee payer B62qkA…G82U used nonce 5, but the account is at nonce 0.');
    expect(a).toMatchObject({ pre: '', ref: 'The fee payer B62qkA…G82U', target: 'fee-payer' });
    const b = splitSummary('The fee payer (B62qkA…G82U) does something.');
    expect(b.ref).toBe('The fee payer (B62qkA…G82U)');
  });
  it('leaves a summary without a reference alone', () => {
    expect(splitSummary('An amount overflowed.')).toEqual({ pre: 'An amount overflowed.', ref: '', post: '', target: null });
  });
  it('splits expected and actual into label and value', () => {
    expect(splitValue('appState[0] = 11')).toEqual({ label: 'appState[0]', value: '11' });
    expect(splitValue('editState: proof or signature')).toEqual({ label: 'editState', value: 'proof or signature' });
    expect(splitValue('authorized with none')).toEqual({ label: 'authorized with', value: 'none' });
    expect(splitValue('balance >= 1 MINA')).toEqual({ label: 'balance ≥', value: '1 MINA' });
    expect(splitValue('5')).toEqual({ label: '', value: '5' });
    expect(splitValue(undefined)).toBeNull();
  });
  it('sizes short and long values', () => {
    expect(isShortValue('11')).toBe(true);
    expect(isShortValue('proof or signature')).toBe(false);
  });
});

describe('describeAccountUpdate', () => {
  it('reads the five groups out of the transaction JSON', () => {
    const au = {
      body: {
        balanceChange: { magnitude: '1000000000', sgn: 'Negative' },
        incrementNonce: true,
        events: [['1'], ['2']],
        actions: [],
        preconditions: { account: { state: ['11', null], nonce: { lower: '3', upper: '3' }, isNew: true }, network: { blockchainLength: { lower: '0', upper: '10' }, stakingEpochData: { seed: null } }, validWhile: { lower: '1', upper: '2' } },
        update: { appState: [null, '7'], permissions: {}, delegate: null },
      },
    };
    const g = Object.fromEntries(describeAccountUpdate(au).map((x) => [x.label, x.value]));
    expect(g['Account preconditions']).toBe('appState[0] = 11\nnonce = 3\nisNew = true');
    expect(g['Network preconditions']).toBe('blockchainLength = 0 .. 10\nvalidWhile = 1 .. 2');
    expect(g['Updates']).toBe('balance -1 MINA\nappState[1] → 7\nnonce +1');
    expect(g['Permission changes']).toBe('sets new permissions');
    expect(g['Events / actions']).toBe('2 events · 0 actions');
  });
  it('says "none" when nothing is set, and survives a missing update', () => {
    const g = Object.fromEntries(describeAccountUpdate({ body: { preconditions: { account: {}, network: {} }, update: {} } }).map((x) => [x.label, x.value]));
    expect(g['Account preconditions']).toBe('none set');
    expect(g['Updates']).toBe('no updates');
    expect(describeAccountUpdate(undefined)).toHaveLength(5);
  });
});

function result(over: Partial<SimulationResult>): SimulationResult {
  const au = (i: number, status: SimulationResult['accountUpdates'][number]['status'], bal = '0 MINA') => ({
    index: i, publicKey: i % 2 ? K2 : K1, tokenId: DEFAULT, authorization: 'signature' as const, balanceChange: bal, status,
  });
  return {
    status: 'failed',
    failures: [],
    accountUpdates: [au(0, 'cancelled', '-1 MINA'), au(1, 'failed'), au(2, 'ok', '1 MINA')],
    feePayer: { publicKey: K1, fee: '100000000', nonce: '3' },
    diff: [], preflight: [], normalizations: [], assumptions: [], limitations: [],
    meta: { source: 'x', blockchainLength: '1', globalSlotSinceGenesis: '2', o1js: '3.1.0', durationMs: 1 },
    ...over,
  };
}
const txOf = (depths: number[]) => ({ accountUpdates: depths.map((d) => ({ body: { callDepth: d, preconditions: { account: {}, network: {} }, update: {} } })) });

describe('buildRows', () => {
  const f1 = failure({ accountUpdate: 1, cancelledAccountUpdates: [0] });
  it('joins result and transaction: depth, links, signed balances', () => {
    const { rows, feePayer } = buildRows(result({ failures: [f1] }), txOf([0, 1, 1]));
    expect(rows.map((r) => r.depth)).toEqual([0, 1, 1]);
    expect(rows.map((r) => r.status)).toEqual(['cancelled', 'failed', 'ok']);
    expect(rows[0]!.link).toEqual({ kind: 'due', to: 1, label: 'due to #1' });
    expect(rows[1]!.link).toEqual({ kind: 'cause', failure: 0, label: 'see cause' });
    expect(rows.map((r) => r.balance)).toEqual(['-1 MINA', '0 MINA', '+1 MINA']);
    expect(feePayer).toMatchObject({ status: 'ok', balance: 'fee 0.1 MINA', nonce: '3' });
  });
  it('counts nested updates per row', () => {
    const { rows } = buildRows(result({ failures: [f1] }), txOf([0, 1, 1]));
    expect(rows.map((r) => r.kids)).toEqual([2, 0, 0]);
  });
  it('marks a row failed when pre-flight, not the ledger, found the problem', () => {
    const r = result({ accountUpdates: [{ index: 0, publicKey: K1, tokenId: DEFAULT, authorization: 'signature', balanceChange: '0 MINA', status: 'ok' }], failures: [failure({ accountUpdate: 0, origin: 'preflight' })] });
    expect(buildRows(r, txOf([0])).rows[0]!.status).toBe('failed');
  });
  it('marks the fee payer failed or not run', () => {
    expect(buildRows(result({ failures: [failure({ accountUpdate: 'fee-payer' })] }), txOf([0, 0, 0])).feePayer.status).toBe('failed');
    expect(buildRows(result({ status: 'unsupported' }), txOf([0, 0, 0])).feePayer.status).toBe('not run');
  });
  it('folds and unfolds subtrees', () => {
    const { rows } = buildRows(result({}), txOf([0, 1, 2]));
    expect(visibleRows(rows, new Set()).map((r) => r.index)).toEqual([0, 1, 2]);
    expect(visibleRows(rows, new Set([0])).map((r) => r.index)).toEqual([0]);
    expect(visibleRows(rows, new Set([1])).map((r) => r.index)).toEqual([0, 1]);
    expect(ancestorsOf(rows, 2)).toEqual([1, 0]);
    expect(ancestorsOf(rows, 0)).toEqual([]);
  });
});

describe('buildTrace (the ECG line)', () => {
  const n = (short: string, status: 'ok' | 'failed' | 'cancelled' | 'not run') => ({ short, name: short, status });
  it('is steady and green when everything passes', () => {
    const t = buildTrace([n('fee', 'ok'), n('#0', 'ok')], 'success');
    expect(t).toMatchObject({ colorA: 'ok', dashedA: false, dots: [], note: 'steady through 2 steps' });
    expect(t.pathA.startsWith('M0 30')).toBe(true);
  });
  it('goes flat at the first failure and dots every failed step', () => {
    const t = buildTrace([n('fee', 'ok'), n('#0', 'cancelled'), n('#1', 'failed'), n('#2', 'failed')], 'failed');
    expect(t.note).toBe('flatlined at #1');
    expect(t.dots).toHaveLength(2);
    expect(t.pathB.startsWith('M')).toBe(true);
    expect(t.labels.map((l) => l.failed)).toEqual([false, false, true, true]);
  });
  it('is dashed and amber with no signal when there is no verdict', () => {
    expect(buildTrace([n('fee', 'not run')], 'unsupported')).toMatchObject({ colorA: 'warn', dashedA: true, note: 'no signal' });
  });
  it('labels few steps with their status', () => {
    expect(buildTrace([n('fee', 'ok'), n('#0', 'failed')], 'failed').labels.map((l) => l.name)).toEqual(['fee · ok', '#0 · failed']);
  });
  it('groups long runs of passing updates into one beat', () => {
    const nodes = [n('fee', 'ok'), ...Array.from({ length: 10 }, (_, i) => n(`#${i}`, 'ok'))];
    const steps = groupSteps(nodes);
    expect(steps.length).toBeLessThan(nodes.length);
    expect(steps.some((s) => /^#\d+–\d+$/.test(s.label))).toBe(true);
    expect(groupSteps(nodes.slice(0, 5))).toHaveLength(5);
  });
  it('never merges a failed step into a group', () => {
    const nodes = [n('fee', 'ok'), ...Array.from({ length: 9 }, (_, i) => n(`#${i}`, i === 4 ? 'failed' : 'ok'))];
    expect(groupSteps(nodes).some((s) => s.status === 'failed' && s.label === '#4')).toBe(true);
  });
});
