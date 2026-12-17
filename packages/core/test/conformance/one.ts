import { runCase } from './cases.js';
const r = await runCase(Number(process.argv[2]));
console.log(JSON.stringify({ desc: r.desc, truth: r.truth, sim: r.sim }, null, 1));
process.exit(0);
