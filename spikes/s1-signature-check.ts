// S1: does Ledger.applyJsonTransaction verify signatures?
//
// We build one tx on a LocalBlockchain (only to get a well-formed zkapp command JSON),
// then apply variants of it to a *separate*, raw Ledger, bypassing the JS verifyAccountUpdate layer.
//
// Variants:
//   control    valid signatures
//   fake-sig   well-formed signature from an unrelated key, over an unrelated message
//   null-sig   signature fields set to null
//   no-auth    account update authorizationKind = None_given (permission check should still fire)
import {
  AccountUpdate, Bool, Field, Ledger, Mina, Permissions, PrivateKey, PublicKey, Signature,
  initializeBindings,
} from 'o1js';
import { mlPublicKey, mlTokenId } from './lib.js';

await initializeBindings();

// ---- helpers ---------------------------------------------------------------
const toMlPublicKey = async (pk: PublicKey) => mlPublicKey(pk);
const toMlTokenId = async (f: Field) => mlTokenId(f);

const ACCOUNT_CREATION_FEE = '1000000000';
const FEE = 100_000_000;

// ---- 1. build a well-formed tx on LocalBlockchain ------------------------
const Local = await Mina.LocalBlockchain({ proofsEnabled: false });
Mina.setActiveInstance(Local);
const [feePayer, target] = Local.testAccounts;
const feePayerKey = feePayer!.key;
const targetKey = target!.key;
const networkStateJson = JSON.stringify(Local.getNetworkState());

async function buildTx(opts: { setPermissions?: boolean; noAuth?: boolean } = {}) {
  const tx = await Mina.transaction({ sender: feePayer!, fee: FEE }, async () => {
    const au = opts.noAuth ? AccountUpdate.create(target!) : AccountUpdate.createSigned(target!);
    au.body.update.appState[0] = { isSome: Bool(true), value: Field(5) };
    if (opts.setPermissions) {
      au.account.permissions.set({ ...Permissions.default(), editState: Permissions.impossible() });
    }
  });
  await tx.prove();
  return tx.sign([feePayerKey, targetKey]);
}

// ---- 2. a fresh raw ledger per variant ----------------------------------------
async function freshLedger() {
  const ledger = Ledger.create();
  const feePayerMl = await toMlPublicKey(feePayer!);
  const targetMl = await toMlPublicKey(target!);
  ledger.addAccount(feePayerMl, '1000000000000'); // 1000 MINA
  ledger.addAccount(targetMl, '1000000000'); //        1 MINA
  return { ledger, targetMl };
}

const defaultToken = await toMlTokenId(Field(1));

async function run(label: string, json: any) {
  const { ledger, targetMl } = await freshLedger();
  let outcome = 'ACCEPTED';
  let detail = '';
  try {
    ledger.applyJsonTransaction(JSON.stringify(json), ACCOUNT_CREATION_FEE, networkStateJson);
  } catch (e) {
    outcome = 'REJECTED';
    detail = ((e as Error)?.message ?? (typeof e === 'string' ? e : JSON.stringify(e)) ?? String(e)).slice(0, 400);
  }
  const acct: any = ledger.getAccount(targetMl, defaultToken);
  const state0 = acct?.zkapp?.appState?.[0] ?? '(no zkapp state)';
  const editState = acct?.permissions?.editState;
  console.log(`\n[${label}] ${outcome}`);
  if (detail) console.log('  error  :', detail);
  console.log('  target appState[0]:', state0, '| permissions.editState:', JSON.stringify(editState));
}

// ---- 3. variants ----------------------------------------------------------------
const otherKey = PrivateKey.random();
const fakeSig = Signature.create(otherKey, [Field(123)]).toBase58();

const control = (await buildTx()).toJSON();
await run('control (valid sigs)', JSON.parse(control));

const fake = JSON.parse((await buildTx()).toJSON());
fake.feePayer.authorization = fakeSig;
for (const u of fake.accountUpdates) if (u.authorization?.signature) u.authorization.signature = fakeSig;
await run('fake-sig (wrong key, wrong message)', fake);

const nul = JSON.parse((await buildTx()).toJSON());
nul.feePayer.authorization = null;
for (const u of nul.accountUpdates) if (u.authorization) u.authorization.signature = null;
await run('null-sig (signature fields null)', nul);

const noAuthTx = JSON.parse((await buildTx({ noAuth: true })).toJSON());
await run('no-auth (authorizationKind None_given)', noAuthTx);

// seed-style permission rewrite with a fake signature
const permTx = JSON.parse((await buildTx({ setPermissions: true })).toJSON());
permTx.feePayer.authorization = fakeSig;
for (const u of permTx.accountUpdates) if (u.authorization?.signature) u.authorization.signature = fakeSig;
await run('seed-style: set permissions + appState with FAKE sig', permTx);

// ---- isolate the account-update signature: fee payer stays VALID --------------------
console.log('\n===== isolating account-update signatures (fee payer signature valid) =====');

const auFake = JSON.parse((await buildTx()).toJSON());
for (const u of auFake.accountUpdates) if (u.authorization?.signature) u.authorization.signature = fakeSig;
await run('AU fake-sig, fee payer VALID', auFake);

const auNull = JSON.parse((await buildTx()).toJSON());
for (const u of auNull.accountUpdates) if (u.authorization) u.authorization.signature = null;
await run('AU null-sig, fee payer VALID', auNull);

const auPerm = JSON.parse((await buildTx({ setPermissions: true })).toJSON());
for (const u of auPerm.accountUpdates) if (u.authorization?.signature) u.authorization.signature = fakeSig;
await run('seed-style: set permissions + appState, AU FAKE sig, fee payer VALID', auPerm);

// ---- alternative: create the account inside the tx (target NOT pre-added to the ledger) ---
console.log('\n===== target account does not exist in the ledger beforehand =====');
async function runNoTarget(label: string, json: any) {
  const ledger = Ledger.create();
  ledger.addAccount(mlPublicKey(feePayer!), '1000000000000');
  let outcome = 'ACCEPTED';
  let detail = '';
  try {
    ledger.applyJsonTransaction(JSON.stringify(json), ACCOUNT_CREATION_FEE, networkStateJson);
  } catch (e) {
    outcome = 'REJECTED';
    detail = ((e as Error)?.message ?? JSON.stringify(e)).slice(0, 300);
  }
  const acct: any = ledger.getAccount(mlPublicKey(target!), mlTokenId(Field(1)));
  console.log(`\n[${label}] ${outcome}`);
  if (detail) console.log('  error  :', detail);
  console.log('  exists:', !!acct, '| appState[0]:', acct?.zkapp?.appState?.[0], '| editState:', JSON.stringify(acct?.permissions?.editState));
}
const newNoAuth = JSON.parse((await buildTx({ noAuth: true, setPermissions: true })).toJSON());
await runNoTarget('new account, None_given, set appState + permissions, no sig', newNoAuth);
const newSigned = JSON.parse((await buildTx()).toJSON());
await runNoTarget('new account, valid signature (control for creation)', newSigned);
