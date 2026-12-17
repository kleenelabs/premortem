// quick look: npx tsx packages/core/test/conformance/run-some.ts 1 12
import { runCase } from './cases.js';
const [from, to] = [Number(process.argv[2] ?? 1), Number(process.argv[3] ?? 10)];
let v = 0, c = 0, n = 0;
for (let s = from; s <= to; s++) {
  const r = await runCase(s);
  n++;
  if (r.verdictAgrees) v++;
  if (r.codesAgree) c++;
  const mark = r.skipped ? 'skip' : r.verdictAgrees && r.codesAgree && r.diffAgrees !== false ? ' ok ' : 'DIFF';
  console.log(`${mark} #${s} [${r.families.join(',')}] truth=${r.truth.ok ? 'success' : r.truth.codes.join('+') || r.truth.internal} sim=${r.sim.status}${r.sim.codes.length ? ':' + r.sim.codes.join('+') : ''}${r.sim.error ? ' ERR ' + r.sim.error : ''}${r.diffNotes.length ? ' diff: ' + r.diffNotes.join('; ') : ''}`);
}
console.log(`verdict ${v}/${n}  codes ${c}/${n}`);
process.exit(0);
