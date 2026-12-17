import { describe, expect, it } from 'vitest';
import { parseTransaction } from '../src/parse.js';
import { PremortemError } from '../src/types.js';

describe('parseTransaction (F1)', () => {
  it('rejects text that is not JSON with a clear message', () => {
    expect(() => parseTransaction('not json')).toThrowError(/not valid JSON/);
  });
  it('rejects JSON that is not a zkApp transaction', () => {
    expect(() => parseTransaction('{"a":1}')).toThrowError(/feePayer/);
    expect(() => parseTransaction('[]')).toThrowError(/JSON object/);
  });
  it('raises PremortemError of kind invalid-input', () => {
    try {
      parseTransaction('{}');
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(PremortemError);
      expect((e as PremortemError).kind).toBe('invalid-input');
    }
  });
  it('rejects an invalid fee payer key', () => {
    const bad = { feePayer: { body: { publicKey: 'nope', fee: '1', nonce: '0' } }, accountUpdates: [] };
    expect(() => parseTransaction(bad)).toThrowError(/valid base58/);
  });
});
