// Regression guard for the differential conformance run (see docs/CONFORMANCE.md for the full report).
// Fixed seeds, so a failure names the seed to replay: npx tsx packages/core/test/conformance/run-some.ts <seed> <seed>
import { beforeAll, describe, expect, it } from 'vitest';
import { CaseResult, runCase } from './conformance/cases.js';

const N = Number(process.env.CONFORMANCE_N ?? 40);

const describeCase = (r: CaseResult) =>
  `seed ${r.seed} [${r.families.join(',')}] ledger=${r.truth.ok ? 'success' : r.truth.codes.join('+') || r.truth.internal} premortem=${r.sim.status}${r.sim.codes.length ? ':' + r.sim.codes.join('+') : ''}${r.sim.error ? ' ' + r.sim.error : ''}${r.diffNotes.length ? ' diff: ' + r.diffNotes.join('; ') : ''}`;

describe('conformance with the Mina ledger (differential)', () => {
  const results: CaseResult[] = [];
  beforeAll(async () => {
    for (let s = 1; s <= N; s++) results.push(await runCase(s));
  }, 900_000);

  it(`agrees on verdict, failure codes and diff for seeds 1..${N}`, () => {
    const evaluated = results.filter((r) => !r.skipped);
    expect(evaluated.length).toBeGreaterThan(N * 0.8); // the generator must not mostly fail to build
    const bad = evaluated.filter((r) => !r.verdictAgrees || !r.codesAgree || r.diffAgrees === false);
    expect(bad.map(describeCase)).toEqual([]);
  });

  it('exercises both outcomes and several failure codes (the test would be empty otherwise)', () => {
    const ok = results.filter((r) => r.truth.ok).length;
    const codes = new Set(results.flatMap((r) => r.truth.codes));
    expect(ok).toBeGreaterThan(0);
    expect(results.length - ok).toBeGreaterThan(0);
    expect(codes.size).toBeGreaterThanOrEqual(4);
  });
});
