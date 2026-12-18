// S2 prerequisite: deploy MirrorTarget to devnet (funds a throwaway deployer via the faucet).
// Resumable: re-running skips finished stages. Keys live in spikes/.keys (gitignored).
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { Mina, PrivateKey, AccountUpdate, fetchAccount, initializeBindings } from 'o1js';
import { MirrorTarget, keysPath, useNetwork } from './lib.js';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const log = (...a: unknown[]) => console.log(new Date().toISOString(), ...a);

async function waitFor<T>(label: string, fn: () => Promise<T | undefined>, tries = 60, everyMs = 20_000) {
  for (let i = 1; i <= tries; i++) {
    try {
      const v = await fn();
      if (v !== undefined) return v;
    } catch (e) {
      log(`${label}: attempt ${i} error: ${(e as Error).message.slice(0, 120)}`);
    }
    log(`${label}: waiting (${i}/${tries})`);
    await sleep(everyMs);
  }
  throw new Error(`${label}: timed out`);
}

await initializeBindings();
useNetwork('devnet');

let keys: { deployer: string; zkapp: string };
if (existsSync(keysPath)) {
  keys = JSON.parse(readFileSync(keysPath, 'utf8'));
} else {
  keys = { deployer: PrivateKey.random().toBase58(), zkapp: PrivateKey.random().toBase58() };
  writeFileSync(keysPath, JSON.stringify(keys, null, 2), { mode: 0o600 });
  log('generated new throwaway devnet keys');
}
const deployerKey = PrivateKey.fromBase58(keys.deployer);
const zkappKey = PrivateKey.fromBase58(keys.zkapp);
const deployer = deployerKey.toPublicKey();
const zkappAddr = zkappKey.toPublicKey();
log('deployer :', deployer.toBase58());
log('zkApp    :', zkappAddr.toBase58());

// Stage 1: the deployer must already be funded (faucet or wallet transfer, done by hand).
// A network error must never be read as "no account": fail loudly instead.
const fetched = await fetchAccount({ publicKey: deployer });
if (!fetched.account) {
  throw new Error(
    `deployer ${deployer.toBase58()} not found (${fetched.error?.statusText ?? 'no error text'}). ` +
      'Fund it first; this script no longer calls the faucet.',
  );
}
const acct = fetched.account;
log('deployer balance (nanomina):', acct.balance.toString());

// Stage 2: deploy
const z = await fetchAccount({ publicKey: zkappAddr }).catch(() => ({ account: undefined }));
if (z.account) {
  log('zkApp already deployed, nothing to do');
} else {
  log('compiling MirrorTarget (this takes a while)');
  await MirrorTarget.compile();
  const app = new MirrorTarget(zkappAddr);
  const tx = await Mina.transaction({ sender: deployer, fee: 200_000_000 }, async () => {
    AccountUpdate.fundNewAccount(deployer);
    await app.deploy();
  });
  await tx.prove();
  const sent = await tx.sign([deployerKey, zkappKey]).send();
  log('sent deploy tx:', sent.hash);
  await waitFor('zkApp deployed', async () => {
    const r = await fetchAccount({ publicKey: zkappAddr });
    return r.account ? r.account : undefined;
  }, 60, 30_000);
}
const final = await fetchAccount({ publicKey: zkappAddr });
log('DONE. zkApp appState:', final.account?.zkapp?.appState.map((f) => f.toString()));
