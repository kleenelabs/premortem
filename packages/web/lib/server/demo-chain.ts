// A tiny deterministic chain for the examples. Example transactions cannot exist on mainnet, so they
// are simulated against this one, and the UI says so ("demo chain").
import { AccountUpdate, Bool, Field, Mina, PrivateKey, PublicKey, UInt32, initializeBindings } from 'o1js';
import { InMemorySource, exclusive } from '@premortem/core';
import { DEMO_KEYS } from './demo-keys';

export const demoKey = (name: keyof typeof DEMO_KEYS) => PrivateKey.fromBase58(DEMO_KEYS[name]);
export const demoAddress = (name: keyof typeof DEMO_KEYS) => demoKey(name).toPublicKey().toBase58();

export const DEMO_BLOCK = 1_000;
export const DEMO_SLOT = 5_000;

export interface DemoChain {
  source: InMemorySource;
  /** The scratch ledger the chain lives in. Only the example generator needs it. */
  local: any;
}

/**
 * Build the demo chain with `appState[0] = firstValue`. Must run while no simulation runs
 * (it switches o1js' global active instance), so call it through `exclusive`.
 */
export async function buildDemoChain(firstValue: number): Promise<DemoChain> {
  await initializeBindings();
  const local: any = await Mina.LocalBlockchain({ proofsEnabled: false });
  Mina.setActiveInstance(local);
  const pk = (n: keyof typeof DEMO_KEYS) => demoKey(n).toPublicKey();
  local.addAccount(pk('user'), '100000000000'); // 100 MINA
  local.addAccount(pk('receiver'), '5000000000'); // 5 MINA
  local.addAccount(pk('app'), '10000000000'); // 10 MINA
  local.addAccount(pk('seeder'), '1000000000000');
  local.setBlockchainLength(UInt32.from(DEMO_BLOCK));
  local.setGlobalSlot(DEMO_SLOT);

  const seed = await Mina.transaction({ sender: pk('seeder'), fee: 0 }, async () => {
    const au = AccountUpdate.createSigned(pk('app'));
    [firstValue, 22, 33, 44].forEach((v, i) => {
      au.body.update.appState[i] = { isSome: Bool(true), value: Field(v) };
    });
  });
  await seed.sign([demoKey('seeder'), demoKey('app')]).send();

  const source = new InMemorySource(local.getNetworkState(), 'demo chain');
  for (const n of ['user', 'receiver', 'app'] as const) source.set(pk(n).toBase58(), Mina.getAccount(pk(n)));
  return { source, local };
}

let cached: Promise<InMemorySource> | undefined;

/** The chain the examples are run against: `appState[0] = 55`. Built once per server process. */
export function getDemoSource(): Promise<InMemorySource> {
  cached ??= exclusive(() => buildDemoChain(55)).then((c) => c.source);
  return cached;
}

export type { PublicKey };
