// Writes two tx.toJSON() files built from real mainnet accounts: one valid, one with a stale nonce.
// Usage: npx tsx spikes/make-mainnet-tx.ts <outDir>
import { writeFileSync } from 'node:fs';
import { AccountUpdate, Mina, initializeBindings } from 'o1js';
import { GraphqlSource, resolveEndpoints } from '../packages/core/src/index.js';

await initializeBindings();
const out = process.argv[2]!;
const ep = resolveEndpoints('mainnet');
const res: any = await (await fetch(ep[0]!, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ query: '{ bestChain(maxLength: 10) { creator } }' }) })).json();
const [sender, receiver] = [...new Set<string>(res.data.bestChain.map((b: any) => b.creator))] as [string, string];
const acct: any = await new GraphqlSource(ep).getAccount(sender, 'wSHV2S4qX9jFsLjQo8r1BsMLH2ZRKsZx6EJd1sbozGPieEC4Jf');

const L: any = await Mina.LocalBlockchain({ proofsEnabled: false });
Mina.setActiveInstance(L);
const [a, b] = L.testAccounts;
const tx = await Mina.transaction({ sender: a, fee: 100_000_000 }, async () => {
  const au = AccountUpdate.createSigned(a);
  au.send({ to: b, amount: 1_000_000_000 });
});
const base = JSON.parse(tx.toJSON().split(a.toBase58()).join(sender).split(b.toBase58()).join(receiver));
for (const [name, nonce] of [['ok', BigInt(acct.nonce.toString())], ['stale', BigInt(acct.nonce.toString()) + 5n]] as const) {
  const j = structuredClone(base);
  j.feePayer.body.nonce = nonce.toString();
  writeFileSync(`${out}/${name}.json`, JSON.stringify(j));
}
console.log('wrote ok.json and stale.json for', sender);
process.exit(0);
