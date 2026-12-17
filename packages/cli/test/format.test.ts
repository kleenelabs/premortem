import { describe, expect, it } from 'vitest';
import { palette } from '../src/ansi.js';
import { formatHuman } from '../src/format.js';
import { failedResult, fakeResult } from './helpers.js';

const plain = palette(false);

describe('formatHuman', () => {
  it('prints no escape codes when color is off', () => {
    expect(formatHuman(failedResult(), plain, { verbose: false })).not.toMatch(/\u001b\[/);
  });
  it('prints escape codes when color is on', () => {
    expect(formatHuman(failedResult(), palette(true), { verbose: false })).toMatch(/\u001b\[/);
  });

  it('shows summary, expected, actual, likely cause and fix of a failure', () => {
    const t = formatHuman(failedResult(), plain, { verbose: false });
    expect(t).toContain('FAILED');
    expect(t).toContain('Account_app_state_precondition_unsatisfied');
    expect(t).toContain('expected appState[0] to be 11, but the chain has 55');
    expect(t).toMatch(/expected\s+appState\[0\] = 11/);
    expect(t).toMatch(/actual\s+appState\[0\] = 55/);
    expect(t).toContain('likely cause');
    expect(t).toContain('fix');
  });

  it('groups cancelled account updates under the failure', () => {
    const t = formatHuman(failedResult(), plain, { verbose: false });
    expect(t).toMatch(/also cancelled\s+AU #0/);
    expect(t).toMatch(/AU #0 .*cancelled/);
  });

  it('says a success is a success, and still shows assumptions', () => {
    const t = formatHuman(fakeResult(), plain, { verbose: false });
    expect(t).toContain('SUCCESS');
    expect(t).toContain('Assumptions');
    expect(t).toContain('Proofs are not verified');
  });

  it('lists every normalization with how it was checked', () => {
    const r = fakeResult({
      normalizations: [
        { kind: 'fee-payer-nonce', accountUpdate: 'fee-payer', description: 'nonce replaced', checkedIn: 'pre-flight' },
        { kind: 'network-state', description: 'state set', checkedIn: 'not-checked' },
      ],
    });
    const t = formatHuman(r, plain, { verbose: false });
    expect(t).toContain('nothing is hidden');
    expect(t).toMatch(/fee payer: nonce replaced \[checked in pre-flight\]/);
    expect(t).toMatch(/state set \[not checked\]/);
  });

  it('never presents "no verdict" as a success', () => {
    const t = formatHuman(fakeResult({ status: 'unsupported', limitations: ['custom tokens are not supported'] }), plain, { verbose: false });
    expect(t).toContain('NO VERDICT');
    expect(t).toContain('not a success');
    expect(t).not.toContain('SUCCESS');
    expect(t).toContain('Limitations');
    expect(t).toContain('custom tokens are not supported');
  });

  it('explains "ok" when only pre-flight found the problem', () => {
    const r = failedResult();
    r.failures[0]!.origin = 'preflight';
    r.accountUpdates[0]!.status = 'ok';
    expect(formatHuman(r, plain, { verbose: false })).toContain("found by premortem's own check");
  });

  it('collapses internal version fields unless --verbose', () => {
    const r = fakeResult({
      diff: [
        {
          publicKey: 'B62qpVMpzoXj6ZcvdfNCb32SJRgva5UaCaaeju5GWWmUdZk9q8PR8h7',
          tokenId: 'x',
          created: false,
          changes: [
            { field: 'balance', before: '1000000000', after: '2000000000' },
            { field: 'permissions.setVerificationKey.txnVersion', before: '2', after: '4' },
          ],
        },
      ],
    });
    const quiet = formatHuman(r, plain, { verbose: false });
    expect(quiet).toMatch(/balance\s+1 MINA → 2 MINA/);
    expect(quiet).not.toContain('txnVersion');
    expect(quiet).toContain('1 internal protocol version field also changed');
    expect(formatHuman(r, plain, { verbose: true })).toContain('txnVersion');
  });

  it('keeps lines readable', () => {
    const r = fakeResult({ assumptions: ['x '.repeat(200)] });
    const longest = Math.max(...formatHuman(r, plain, { verbose: false }).split('\n').map((l) => l.length));
    expect(longest).toBeLessThanOrEqual(110);
  });
});
