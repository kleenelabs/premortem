import { describe, expect, it } from 'vitest';
import { PremortemError } from '@premortem/core';
import { EXAMPLES, DEMO_ADDRESSES } from '../lib/examples.generated';
import { currentInFlight, handleSimulate, HandlerDeps, LIMITS, WireEvent } from '../lib/server/handler';
import { getDemoSource } from '../lib/server/demo-chain';

const env = { NODE_ENV: 'production' };
const post = (body: unknown) => new Request('http://x/api/simulate', { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body) });
const deps = (over: Partial<HandlerDeps> = {}): HandlerDeps => ({ env, getDemoSource, ...over });

async function events(res: Response): Promise<WireEvent[]> {
  const text = await res.text();
  return text.split('\n').filter(Boolean).map((l) => JSON.parse(l));
}
const last = <T,>(a: T[]) => a[a.length - 1]!;

describe('request validation', () => {
  it('refuses a body that is not JSON', async () => {
    const r = await handleSimulate(post('nope'), deps());
    expect(r.status).toBe(400);
    expect(await r.json()).toMatchObject({ type: 'error', kind: 'usage' });
  });
  it.each([
    [{ network: { kind: 'mainnet' } }, 'tx'],
    [{ tx: '   ', network: { kind: 'mainnet' } }, 'tx'],
    [{ tx: '{}' }, 'network'],
    [{ tx: '{}', network: { kind: 'solana' } }, 'network'],
    [{ tx: '{}', network: 'mainnet' }, 'network'],
  ])('refuses %j', async (body, word) => {
    const r = await handleSimulate(post(body), deps());
    expect(r.status).toBe(400);
    expect(((await r.json()) as { message: string }).message).toContain(word);
  });
  it('refuses a body over the limit', async () => {
    const r = await handleSimulate(post({ tx: 'x'.repeat(LIMITS.bodyBytes), network: { kind: 'mainnet' } }), deps());
    expect(r.status).toBe(413);
  });
});

describe('custom endpoints', () => {
  it('are refused when disabled', async () => {
    const r = await handleSimulate(post({ tx: '{}', network: { kind: 'custom', url: 'https://example.com/graphql' } }), deps());
    expect(r.status).toBe(403);
    expect(((await r.json()) as { message: string }).message).toMatch(/disabled/);
  });
  it('are refused when they point inside', async () => {
    const r = await handleSimulate(post({ tx: '{}', network: { kind: 'custom', url: 'https://169.254.169.254/x' } }), deps({ env: { NODE_ENV: 'production', PREMORTEM_ALLOW_CUSTOM_URL: '1' } }));
    expect(r.status).toBe(403);
  });
  it('are passed through as the only endpoint when allowed', async () => {
    let seen: unknown;
    const r = await handleSimulate(
      post({ tx: '{}', network: { kind: 'custom', url: 'https://node.example.com/graphql' } }),
      deps({
        env: { NODE_ENV: 'production', PREMORTEM_ALLOW_CUSTOM_URL: '1' },
        resolve: async () => ['93.184.216.34'],
        simulate: async (_tx, o) => ((seen = o.network), { status: 'success' }),
      })
    );
    expect(r.status).toBe(200);
    await r.text();
    expect(seen).toEqual({ graphql: ['https://node.example.com/graphql'] });
  });
});

describe('streaming', () => {
  it('sends stages, then the result, as NDJSON', async () => {
    const r = await handleSimulate(
      post({ tx: '{}', network: { kind: 'mainnet' } }),
      deps({
        simulate: async (_t, o) => {
          o.onProgress?.('fetch');
          o.onProgress?.('mirror');
          o.onProgress?.('apply');
          return { status: 'success' };
        },
      })
    );
    expect(r.headers.get('content-type')).toContain('application/x-ndjson');
    expect(r.headers.get('cache-control')).toBe('no-store');
    expect(await events(r)).toEqual([
      { type: 'stage', stage: 'fetch' },
      { type: 'stage', stage: 'mirror' },
      { type: 'stage', stage: 'apply' },
      { type: 'result', result: { status: 'success' } },
    ]);
  });
  it('reports a network failure with the endpoints that were tried', async () => {
    const r = await handleSimulate(
      post({ tx: '{}', network: { kind: 'mainnet' } }),
      deps({
        simulate: async () => {
          throw new PremortemError('Could not fetch the last block (x)', 'network');
        },
      })
    );
    const e = last(await events(r));
    expect(e).toMatchObject({ type: 'error', kind: 'network' });
    expect((e as { endpoints: string[] }).endpoints.length).toBeGreaterThan(0);
  });
  it('reports bad input as invalid-input', async () => {
    const r = await handleSimulate(
      post({ tx: 'nope', network: { kind: 'mainnet' } }),
      deps({
        simulate: async () => {
          throw new PremortemError('not valid JSON', 'invalid-input');
        },
      })
    );
    expect(last(await events(r))).toMatchObject({ type: 'error', kind: 'invalid-input', message: 'not valid JSON' });
  });
  it('turns a crash into an internal error without a stack trace', async () => {
    const r = await handleSimulate(
      post({ tx: '{}', network: { kind: 'mainnet' } }),
      deps({
        simulate: async () => {
          throw new TypeError("Cannot read properties of undefined (reading 'zkapp')");
        },
      })
    );
    const e = last(await events(r)) as { kind: string; message: string };
    expect(e.kind).toBe('internal');
    expect(e.message).toContain('TypeError');
    expect(e.message).not.toMatch(/\n\s+at /);
  });
  it('lets go of its slot when it is done, also after an error', async () => {
    const before = currentInFlight();
    await (await handleSimulate(post({ tx: '{}', network: { kind: 'mainnet' } }), deps({ simulate: async () => ({}) }))).text();
    await (
      await handleSimulate(
        post({ tx: '{}', network: { kind: 'mainnet' } }),
        deps({
          simulate: async () => {
            throw new Error('x');
          },
        })
      )
    ).text();
    expect(currentInFlight()).toBe(before);
  });
  it('turns work away instead of queueing it without end', async () => {
    const release: (() => void)[] = [];
    const slow = deps({ simulate: () => new Promise((res) => release.push(() => res({ status: 'success' }))) });
    const running = await Promise.all(Array.from({ length: LIMITS.inFlight }, () => handleSimulate(post({ tx: '{}', network: { kind: 'mainnet' } }), slow)));
    const busy = await handleSimulate(post({ tx: '{}', network: { kind: 'mainnet' } }), slow);
    expect(busy.status).toBe(429);
    expect(((await busy.json()) as { kind: string }).kind).toBe('busy');
    release.forEach((r) => r());
    await Promise.all(running.map((r) => r.text()));
    expect(currentInFlight()).toBe(0);
  });
});

describe('the examples against the built-in demo chain (real simulations)', () => {
  const run = async (id: string) => {
    const ex = EXAMPLES.find((e) => e.id === id)!;
    const evs = await events(await handleSimulate(post({ tx: ex.tx, network: { kind: 'demo' } }), deps()));
    return { evs, final: last(evs) };
  };
  const resultOf = (e: WireEvent) => (e as { type: 'result'; result: any }).result;

  it('ships four examples', () => expect(EXAMPLES.map((e) => e.id)).toEqual(['succeed', 'stale', 'permission', 'several']));

  it('"Would succeed" succeeds and shows what changes', async () => {
    const { evs, final } = await run('succeed');
    expect(evs.filter((e) => e.type === 'stage').map((e) => (e as { stage: string }).stage)).toEqual(['fetch', 'mirror', 'apply']);
    const r = resultOf(final);
    expect(r.status).toBe('success');
    expect(r.diff.find((d: any) => d.publicKey === DEMO_ADDRESSES.receiver).changes.find((c: any) => c.field === 'balance').after).toBe('6000000000');
  });
  it('"Stale app state": expected 11, the chain has 55', async () => {
    const r = resultOf((await run('stale')).final);
    expect(r.status).toBe('failed');
    expect(r.failures.map((f: any) => f.code)).toEqual(['Account_app_state_precondition_unsatisfied']);
    expect(r.failures[0].detail).toBe(0);
    expect(r.failures[0].explanation.expected).toContain('11');
    expect(r.failures[0].explanation.actual).toContain('55');
  });
  it('"Not enough permission": the forbidden edit fails, the payment is cancelled', async () => {
    const r = resultOf((await run('permission')).final);
    expect(r.failures.map((f: any) => f.code)).toEqual(['Update_not_permitted_app_state']);
    expect(r.failures[0].cancelledAccountUpdates.length).toBeGreaterThan(0);
  });
  it('"Several problems" shows several different causes', async () => {
    const r = resultOf((await run('several')).final);
    const codes = r.failures.map((f: any) => f.code);
    expect(codes).toContain('Account_nonce_precondition_unsatisfied');
    expect(codes).toContain('Account_app_state_precondition_unsatisfied');
    expect(codes).toContain('Update_not_permitted_app_state');
    expect(r.failures.length).toBeGreaterThanOrEqual(3);
  });
  it('never leaks a throwaway key', async () => {
    const known = new Set<string>([...Object.values(DEMO_ADDRESSES)]);
    for (const ex of EXAMPLES) {
      const text = JSON.stringify(resultOf((await run(ex.id)).final));
      const keys: string[] = text.match(/B62q[1-9A-HJ-NP-Za-km-z]{51}/g) ?? [];
      const txKeys = new Set<string>(ex.tx.match(/B62q[1-9A-HJ-NP-Za-km-z]{51}/g) ?? []);
      expect(keys.filter((k) => !known.has(k) && !txKeys.has(k)), ex.id).toEqual([]);
    }
  });
});
