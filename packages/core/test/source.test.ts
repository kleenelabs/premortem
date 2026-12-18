import { describe, expect, it } from 'vitest';
import { GraphqlSource } from '../src/source.js';
import type { ChainAccount } from '../src/types.js';

const ACCOUNT = { balance: '1' } as unknown as ChainAccount;

/** A GraphqlSource whose node answers are scripted, one per ask. */
class Scripted extends GraphqlSource {
  calls = 0;
  constructor(private script: (ChainAccount | undefined | Error)[], checks = 3) {
    super(['http://node.invalid/graphql'], 1000, checks, 0);
  }
  protected override async fetchOnce(): Promise<ChainAccount | undefined> {
    const next = this.script[Math.min(this.calls++, this.script.length - 1)];
    if (next instanceof Error) throw next;
    return next;
  }
}

describe('GraphqlSource: "account not found" is confirmed before it is believed', () => {
  it('returns the account when the node first says "not found" and then has it', async () => {
    const s = new Scripted([undefined, ACCOUNT]);
    expect(await s.getAccount('B62q', '1')).toBe(ACCOUNT);
    expect(s.calls).toBe(2);
  });

  it('returns the account on the third ask too', async () => {
    const s = new Scripted([undefined, undefined, ACCOUNT]);
    expect(await s.getAccount('B62q', '1')).toBe(ACCOUNT);
    expect(s.calls).toBe(3);
  });

  it('asks only once when the account is there', async () => {
    const s = new Scripted([ACCOUNT]);
    expect(await s.getAccount('B62q', '1')).toBe(ACCOUNT);
    expect(s.calls).toBe(1);
  });

  it('believes "not found" after the configured number of identical answers', async () => {
    const s = new Scripted([undefined]);
    expect(await s.getAccount('B62q', '1')).toBeUndefined();
    expect(s.calls).toBe(3);
  });

  it('can be told to believe the first answer', async () => {
    const s = new Scripted([undefined], 1);
    expect(await s.getAccount('B62q', '1')).toBeUndefined();
    expect(s.calls).toBe(1);
  });

  it('does not retry errors: they stay errors', async () => {
    const s = new Scripted([new Error('502 Bad Gateway')]);
    await expect(s.getAccount('B62q', '1')).rejects.toThrow('502');
    expect(s.calls).toBe(1);
  });
});
