import { describe, expect, it } from 'vitest';
import { ALL_CODES, EXTRA_CODES, PRD_CODES, registeredCodes } from '../src/explain/index.js';
import { explainFailure } from '../src/explain/index.js';

const K = 'B62qpVMpzoXj6ZcvdfNCb32SJRgva5UaCaaeju5GWWmUdZk9q8PR8h7';
const tx: any = {
  feePayer: { body: { publicKey: K, fee: '1', validUntil: null, nonce: '0' }, authorization: null },
  accountUpdates: [],
  memo: '',
};
const au = {
  body: {
    publicKey: K,
    tokenId: 'wSHV2S4qX9jFsLjQo8r1BsMLH2ZRKsZx6EJd1sbozGPieEC4Jf',
    balanceChange: { magnitude: '5', sgn: 'Negative' },
    authorizationKind: { isSigned: true, isProved: false, verificationKeyHash: '1' },
    preconditions: { account: { state: Array(32).fill(null), nonce: null }, network: {}, validWhile: null },
  },
};

describe('explainers', () => {
  it('covers the 39 PRD codes, the extra codes found in Phase 0 and the pre-flight code', () => {
    expect(PRD_CODES).toHaveLength(39);
    expect(EXTRA_CODES).toHaveLength(6);
    const have = new Set(registeredCodes());
    expect(ALL_CODES.filter((c) => !have.has(c))).toEqual([]);
  });

  it.each([...ALL_CODES])('%s explains itself on a bare context without failing', (code) => {
    const f = explainFailure(
      { code, accountUpdate: 0, origin: 'ledger' },
      { tx: { ...tx, accountUpdates: [au] }, au, account: undefined, network: {} as any, checks: [] }
    );
    expect(f.title.length).toBeGreaterThan(0);
    expect(f.explanation.summary).not.toMatch(/could not be built/);
    expect(f.explanation.summary.length).toBeGreaterThan(10);
    expect(f.explanation.likelyCause.length).toBeGreaterThan(5);
    expect(f.explanation.fix.length).toBeGreaterThan(5);
  });

  it('gives an honest fallback for an unknown code', () => {
    const f = explainFailure({ code: 'Brand_new_failure', accountUpdate: 'fee-payer', origin: 'ledger' }, { tx, network: {} as any, checks: [] });
    expect(f.explanation.summary).toContain('Brand_new_failure');
    expect(f.explanation.summary).toContain('no explanation');
  });
});
