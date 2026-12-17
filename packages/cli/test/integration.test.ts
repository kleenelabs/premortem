// The real core behind the CLI, with a proof-enabled local chain standing in for mainnet.
import { beforeAll, describe, expect, it } from 'vitest';
import { simulate } from '@premortem/core';
import { runCli } from '../src/run.js';
import { World, buildUpdate, createWorld, sendUpdate } from '../../core/test/scenarios.js';
import { makeIO } from './helpers.js';

let w: World;
beforeAll(async () => {
  w = await createWorld();
});

async function check(tx: object, extra: string[] = []) {
  const c = makeIO({ files: { 'tx.json': JSON.stringify(tx) } });
  const code = await runCli(['check', 'tx.json', '--network', 'devnet', ...extra], c.io, {
    simulate: (text) => simulate(text, { source: w.snapshot() }),
  });
  return { code, out: c.out(), err: c.err() };
}

describe('CLI with the real core', () => {
  it('exit 0 and a diff for a transaction that would succeed', async () => {
    const r = await check(await buildUpdate(w, 99));
    expect(r.code).toBe(0);
    expect(r.out).toContain('SUCCESS');
    expect(r.out).toMatch(/appState\[0\]\s+11 → 99/);
  });

  it('exit 1 and a readable explanation for a stale transaction', async () => {
    const stale = await buildUpdate(w, 99);
    await sendUpdate(w, 55, w.Q);
    const r = await check(stale);
    expect(r.code).toBe(1);
    expect(r.out).toContain('Account_app_state_precondition_unsatisfied');
    expect(r.out).toMatch(/expected\s+appState\[0\] = 11/);
    expect(r.out).toMatch(/actual\s+appState\[0\] = 55/);
    expect(r.out).toMatch(/fix\s+Rebuild/);
  });

  it('--json carries the same verdict and no throwaway key', async () => {
    const r = await check(await buildUpdate(w, 7), ['--json']);
    const d = JSON.parse(r.out);
    expect(d.exitCode).toBe(r.code);
    const real = new Set([w.P, w.Q, w.Z].map((k) => k.toBase58()));
    const keys: string[] = JSON.stringify(d).match(/B62q[1-9A-HJ-NP-Za-km-z]{51}/g) ?? [];
    expect(keys.filter((k) => !real.has(k))).toEqual([]);
  });
});
