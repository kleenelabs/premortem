// A': key aliasing.
//
// Idea: signatures cannot be faked (S1), so every real public key in the tx is replaced by a
// throwaway key we control. State is mirrored with a seed tx we can sign for real, and the rewritten
// real tx is re-signed with the alias keys.
//
// "Real chain" here is a proof-enabled LocalBlockchain (Source). That keeps this spike independent of
// the flaky devnet and gives us a real proof account update.
//
// Questions:
//   Q1  does applyJsonTransaction verify proofs? (rewritten keys invalidate the original proof)
//   Q2  can appState / permissions / VK / uri / symbol be mirrored faithfully?
//   Q3  does a stale tx fail with the right code on the mirror? (the product's main use case)
//   Q4  are permissions really enforced on the mirror?
import {
  AccountUpdate, Bool, Field, Mina, Permissions, PrivateKey, PublicKey, initializeBindings,
} from 'o1js';
import { MirrorTarget } from './lib.js';

await initializeBindings();
const log = (...a: unknown[]) => console.log(...a);
const fee = 100_000_000;

// ---------- utils ------------------------------------------------------------------------------
function plain(x: any): any {
  if (x === null || x === undefined) return x;
  if (typeof x === 'bigint') return x.toString();
  if (typeof x.toBoolean === 'function' && typeof x.toField !== 'function') return x.toBoolean();
  if (typeof x.toBase58 === 'function') return x.toBase58();
  if (typeof x.toBigInt === 'function') return x.toBigInt().toString();
  if (Array.isArray(x)) return x.map(plain);
  if (typeof x === 'object') return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, plain(v)]));
  return x;
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Replace every JSON string that equals a key in `map` (deep). Returns the new value and a log of replacements. */
function rewriteStrings(node: any, map: Map<string, string>, hits: Map<string, number>): any {
  if (typeof node === 'string') {
    const to = map.get(node);
    if (to !== undefined) {
      hits.set(node, (hits.get(node) ?? 0) + 1);
      return to;
    }
    return node;
  }
  if (Array.isArray(node)) return node.map((n) => rewriteStrings(n, map, hits));
  if (node && typeof node === 'object') {
    return Object.fromEntries(Object.entries(node).map(([k, v]) => [k, rewriteStrings(v, map, hits)]));
  }
  return node;
}

function parseApplyError(e: unknown): string {
  const msg = (e as Error)?.message ?? (typeof e === 'string' ? e : JSON.stringify(e));
  return String(msg).slice(0, 400);
}

// ---------- 1. the "real chain" -------------------------------------------------------------------
log('compiling MirrorTarget ...');
await MirrorTarget.compile();

const Source: any = await Mina.LocalBlockchain({ proofsEnabled: true });
Mina.setActiveInstance(Source);
const P = Source.testAccounts[0] as PublicKey & { key: PrivateKey };
const zKey = PrivateKey.random();
const Z = zKey.toPublicKey();
const app = new MirrorTarget(Z);

const deploy = await Mina.transaction({ sender: P, fee }, async () => {
  AccountUpdate.fundNewAccount(P);
  await app.deploy();
});
await deploy.prove();
await deploy.sign([P.key, zKey]).send();
log('source: deployed MirrorTarget, appState =', Mina.getAccount(Z).zkapp!.appState.map(String));

// the user's tx, built against state a=11 (never signed: this is what tx.toJSON() gives a CLI)
const staleTx = await Mina.transaction({ sender: P, fee }, async () => {
  await app.update(Field(99));
});
await staleTx.prove();
const staleJson = JSON.parse(staleTx.toJSON());

// snapshot of "chain state" at the time the user built the tx
const snapBefore = { Z: Mina.getAccount(Z), P: Mina.getAccount(P) };

// somebody else changes the state afterwards
const other = await Mina.transaction({ sender: P, fee }, async () => {
  await app.update(Field(55));
});
await other.prove();
await other.sign([P.key]).send();
const snapAfter = { Z: Mina.getAccount(Z), P: Mina.getAccount(P) };
log('source: after the competing tx, appState[0] =', snapAfter.Z.zkapp!.appState[0]!.toString());

// ---------- 2. mirror with aliasing --------------------------------------------------------------------
type Snap = { Z: any; P: any };
async function buildMirror(snap: Snap) {
  const M: any = await Mina.LocalBlockchain({ proofsEnabled: false });
  Mina.setActiveInstance(M);
  const seeder = M.testAccounts[0] as PublicKey & { key: PrivateKey };
  const zAlias = PrivateKey.random();
  const pAlias = PrivateKey.random();
  M.addAccount(zAlias.toPublicKey(), snap.Z.balance.toString());
  M.addAccount(pAlias.toPublicKey(), snap.P.balance.toString());

  const z = snap.Z;
  const vk = z.zkapp?.verificationKey;
  // seed tx 1: everything except permissions
  const seed1 = await Mina.transaction({ sender: seeder, fee: 0 }, async () => {
    const au = AccountUpdate.createSigned(zAlias.toPublicKey());
    if (vk) au.account.verificationKey.set(vk);
    z.zkapp.appState.forEach((f: Field, i: number) => {
      au.body.update.appState[i] = { isSome: Bool(true), value: f };
    });
    if (z.zkapp.zkappUri) au.account.zkappUri.set(z.zkapp.zkappUri);
    if (z.tokenSymbol) au.account.tokenSymbol.set(z.tokenSymbol);
    if (!z.votingFor.equals(Field(0)).toBoolean()) au.account.votingFor.set(z.votingFor);
  });
  await seed1.sign([seeder.key, zAlias]).send();
  // seed tx 2: permissions last
  const seed2 = await Mina.transaction({ sender: seeder, fee: 0 }, async () => {
    const au = AccountUpdate.createSigned(zAlias.toPublicKey());
    au.account.permissions.set(z.permissions);
  });
  await seed2.sign([seeder.key, zAlias]).send();
  return { M, zAlias, pAlias, seeder };
}

function compare(label: string, source: any, mirrored: any) {
  const rows: [string, unknown, unknown][] = [
    ['balance', source.balance.toString(), mirrored.balance.toString()],
    ['appState', source.zkapp.appState.map(String), mirrored.zkapp?.appState.map(String)],
    ['permissions', plain(source.permissions), plain(mirrored.permissions)],
    ['verificationKey.hash', source.zkapp.verificationKey?.hash.toString(), mirrored.zkapp?.verificationKey?.hash.toString()],
    ['zkappUri', source.zkapp.zkappUri, mirrored.zkapp?.zkappUri],
    ['tokenSymbol', source.tokenSymbol, mirrored.tokenSymbol],
    ['nonce (expected to differ)', source.nonce.toString(), mirrored.nonce.toString()],
    ['provedState (expected to differ)', source.zkapp.provedState.toBoolean(), mirrored.zkapp?.provedState.toBoolean()],
    ['actionState[0] (expected to differ)', source.zkapp.actionState[0]?.toString(), mirrored.zkapp?.actionState[0]?.toString()],
  ];
  log(`\n--- mirror fidelity: ${label}`);
  for (const [name, a, b] of rows) log(`  ${same(a, b) ? 'same   ' : 'DIFFERS'} ${name}${same(a, b) ? '' : `   source=${JSON.stringify(a)} mirror=${JSON.stringify(b)}`}`);
}

/** Rewrite the real tx for the mirror, re-sign it, apply it. */
async function simulate(label: string, mirror: Awaited<ReturnType<typeof buildMirror>>, realJson: any) {
  const { M, zAlias, pAlias } = mirror;
  Mina.setActiveInstance(M);
  const map = new Map<string, string>([
    [Z.toBase58(), zAlias.toPublicKey().toBase58()],
    [P.toBase58(), pAlias.toPublicKey().toBase58()],
  ]);
  const hits = new Map<string, number>();
  const json = rewriteStrings(structuredClone(realJson), map, hits);

  // normalization: fee payer nonce (real chain nonce != mirror nonce). MUST be reported to the user.
  const mirrorNonce = Mina.getAccount(pAlias.toPublicKey()).nonce.toString();
  const normalizations = [`feePayer.nonce ${json.feePayer.body.nonce} -> ${mirrorNonce}`];
  json.feePayer.body.nonce = mirrorNonce;

  const tx: any = Mina.Transaction.fromJSON(JSON.stringify(json));
  tx.transaction.feePayer.lazyAuthorization = { kind: 'lazy-signature' };
  tx.transaction.accountUpdates.forEach((au: any) => {
    if (au.body.authorizationKind.isSigned.toBoolean()) au.lazyAuthorization = { kind: 'lazy-signature' };
  });
  const signed = tx.sign([pAlias, zAlias]);

  let outcome = 'ACCEPTED';
  try {
    M.applyJsonTransaction(signed.toJSON());
  } catch (e) {
    outcome = 'REJECTED ' + parseApplyError(e);
  }
  const z = Mina.getAccount(zAlias.toPublicKey());
  log(`\n[${label}]`);
  log('  outcome       :', outcome);
  log('  normalizations:', normalizations.join('; '));
  log('  keys rewritten:', [...hits.entries()].map(([k, n]) => `${k.slice(0, 8)}…x${n}`).join(', '));
  log('  mirror appState[0] afterwards:', z.zkapp!.appState[0]!.toString());
}

// Case 1: mirror taken BEFORE the competing tx -> the stale tx should still pass (also answers Q1: proofs)
log('\n===== Case 1: state unchanged since the tx was built =====');
const m1 = await buildMirror(snapBefore);
compare('before competing tx', snapBefore.Z, Mina.getAccount(m1.zAlias.toPublicKey()));
await simulate('stale tx on UNCHANGED state (expect ACCEPTED, appState[0] = 99)', m1, staleJson);

// Case 2: mirror taken AFTER the competing tx -> precondition fails
log('\n===== Case 2: somebody changed the state after the tx was built =====');
const m2 = await buildMirror(snapAfter);
compare('after competing tx', snapAfter.Z, Mina.getAccount(m2.zAlias.toPublicKey()));
await simulate('stale tx on CHANGED state (expect Account_app_state_precondition_unsatisfied)', m2, staleJson);

// Case 3: permissions are enforced on the mirror
log('\n===== Case 3: permissions enforced on the mirror =====');
{
  const { M, zAlias, seeder } = m2;
  Mina.setActiveInstance(M);
  // a signed edit of appState: allowed (editState = proofOrSignature)
  // a signed permission change: setPermissions = impossible on the source -> must fail
  const t = await Mina.transaction({ sender: seeder, fee: 0 }, async () => {
    const au = AccountUpdate.createSigned(zAlias.toPublicKey());
    au.account.permissions.set({ ...Permissions.default() });
  });
  const signed: any = t.sign([seeder.key, zAlias]);
  try {
    M.applyJsonTransaction(signed.toJSON());
    log('  setPermissions with signature: ACCEPTED  <-- permissions were NOT mirrored faithfully');
  } catch (e) {
    log('  setPermissions with signature: REJECTED', parseApplyError(e), ' (expected Update_not_permitted_permissions)');
  }
}

// Case 4: a plain payment. Exercises (a) signed account updates that must be re-signed and
// (b) nonce preconditions, which cannot be mirrored (nonce is not writable).
log('\n===== Case 4: payment with a signed account update + nonce precondition =====');
{
  Mina.setActiveInstance(Source);
  const Q = Source.testAccounts[1] as PublicKey & { key: PrivateKey };
  const payTx = await Mina.transaction({ sender: P, fee }, async () => {
    const au = AccountUpdate.createSigned(P);
    au.send({ to: Q, amount: 1_000_000_000 });
    // explicit nonce precondition: the value the account will have after the fee payer step
    au.account.nonce.requireEquals(Mina.getAccount(P).nonce.add(1));
  });
  const payJson = JSON.parse(payTx.toJSON());
  const origFeeNonce = BigInt(payJson.feePayer.body.nonce);
  const auPre = payJson.accountUpdates[0].body.preconditions.account.nonce;
  log('  real tx: feePayer.nonce =', origFeeNonce.toString(), '| AU[0] nonce precondition =', JSON.stringify(auPre),
    '| AU[0] auth kind =', JSON.stringify(payJson.accountUpdates[0].body.authorizationKind));
  const snapP = Mina.getAccount(P);
  const snapQ = Mina.getAccount(Q);

  async function payVariant(label: string, normalizeAuNonce: boolean) {
    const M: any = await Mina.LocalBlockchain({ proofsEnabled: false });
    Mina.setActiveInstance(M);
    const pA = PrivateKey.random();
    const qA = PrivateKey.random();
    M.addAccount(pA.toPublicKey(), snapP.balance.toString());
    M.addAccount(qA.toPublicKey(), snapQ.balance.toString());
    const map = new Map([
      [P.toBase58(), pA.toPublicKey().toBase58()],
      [Q.toBase58(), qA.toPublicKey().toBase58()],
    ]);
    const json = rewriteStrings(structuredClone(payJson), map, new Map());
    const notes: string[] = [];
    const mirrorFeeNonce = BigInt(Mina.getAccount(pA.toPublicKey()).nonce.toString());
    json.feePayer.body.nonce = mirrorFeeNonce.toString();
    notes.push(`feePayer.nonce ${origFeeNonce} -> ${mirrorFeeNonce}`);
    if (normalizeAuNonce) {
      const au = json.accountUpdates[0];
      const n = au.body.preconditions.account.nonce;
      if (n) {
        const shift = (v: string) => (BigInt(v) - origFeeNonce + mirrorFeeNonce).toString();
        au.body.preconditions.account.nonce = { lower: shift(n.lower), upper: shift(n.upper) };
        notes.push(`AU[0] nonce precondition ${JSON.stringify(n)} -> ${JSON.stringify(au.body.preconditions.account.nonce)}`);
      }
    }
    const tx: any = Mina.Transaction.fromJSON(JSON.stringify(json));
    tx.transaction.feePayer.lazyAuthorization = { kind: 'lazy-signature' };
    tx.transaction.accountUpdates.forEach((au: any) => {
      if (au.body.authorizationKind.isSigned.toBoolean()) au.lazyAuthorization = { kind: 'lazy-signature' };
    });
    const signed = tx.sign([pA, qA]);
    let outcome = 'ACCEPTED';
    try {
      M.applyJsonTransaction(signed.toJSON());
    } catch (e) {
      outcome = 'REJECTED ' + parseApplyError(e);
    }
    log(`\n[${label}]`);
    log('  outcome       :', outcome);
    log('  normalizations:', notes.join('; '));
    log('  balances      : sender', Mina.getAccount(pA.toPublicKey()).balance.toString(), '| receiver', Mina.getAccount(qA.toPublicKey()).balance.toString());
  }
  await payVariant('payment, nonce precondition NOT normalized', false);
  await payVariant('payment, nonce precondition normalized (offset kept)', true);
}
