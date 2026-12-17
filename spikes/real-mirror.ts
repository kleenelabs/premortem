// Real data: fetch the accounts of a real mainnet zkApp command and check the mirror reproduces them.
import { GraphqlSource, resolveEndpoints } from '../packages/core/src/index.js';
import { AliasMap } from '../packages/core/src/alias.js';
import { buildMirror } from '../packages/core/src/mirror.js';
import { plain } from '../packages/core/src/util.js';

const DEFAULT = 'wSHV2S4qX9jFsLjQo8r1BsMLH2ZRKsZx6EJd1sbozGPieEC4Jf';
const keys = process.argv.slice(2);
const src = new GraphqlSource(resolveEndpoints('mainnet'));
const accounts = new Map<string, any>();
for (const k of keys) {
  const a: any = await src.getAccount(k, DEFAULT);
  if (!a) { console.log(k.slice(0, 10), '→ not found'); continue; }
  accounts.set(`${k}:${DEFAULT}`, a);
  const z = a.zkapp;
  const p = plain(a.permissions);
  const authName = (x: any) => { const c = x?.auth ?? x; return c ? (c.constant ? (c.signatureNecessary ? 'impossible' : 'none') : c.signatureNecessary ? 'signature' : c.signatureSufficient ? 'either' : 'proof') : '?'; };
  console.log(`\n${k.slice(0, 12)}…  balance ${a.balance.toString()}  nonce ${a.nonce.toString()}  zkApp: ${!!z}`);
  if (z) {
    console.log('  appState non-zero fields:', z.appState.map((f: any, i: number) => (f.toString() === '0' ? null : `[${i}]=${f.toString().slice(0, 12)}`)).filter(Boolean).join(' ') || '(all zero)');
    console.log('  provedState:', z.provedState.toBoolean(), '| verification key:', z.verificationKey ? z.verificationKey.hash.toString().slice(0, 14) + '…' : 'none', '| uri:', z.zkappUri || '(none)', '| actionState[0]:', z.actionState[0].toString().slice(0, 12));
  }
  console.log('  permissions:', Object.entries(p).map(([n, v]) => `${n}=${authName(v)}`).join(' '));
  console.log('  delegate:', a.delegate?.toBase58().slice(0, 12) ?? 'none', '| timed:', a.timing?.isTimed.toBoolean(), '| symbol:', a.tokenSymbol || '(none)');
}
const aliases = new AliasMap();
const m = await buildMirror(accounts, aliases);
console.log(`\nmirror built for ${accounts.size} real account(s). Fields that could not be mirrored exactly: ${m.mismatches.length}`);
m.mismatches.forEach((x) => console.log('  -', x));
process.exit(0);
