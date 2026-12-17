// Shared helpers for spike scripts.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { Mina, Field, PublicKey, SmartContract, State, declareState, declareMethods, Permissions } from 'o1js';

const here = dirname(fileURLToPath(import.meta.url));

export type NetName = 'devnet' | 'mainnet';
export const networks = JSON.parse(
  readFileSync(join(here, '..', 'config', 'networks.json'), 'utf8')
) as Record<NetName, { graphql: string[]; archive: string[]; networkId: string }>;

export const keysPath = join(here, '.keys', 'devnet.json');

export function useNetwork(name: NetName) {
  const cfg = networks[name];
  const net = Mina.Network({
    networkId: cfg.networkId as any,
    mina: cfg.graphql,
    archive: cfg.archive.length ? cfg.archive : cfg.graphql,
  });
  Mina.setActiveInstance(net);
  return cfg;
}

/**
 * Tiny zkApp used as the S2 mirroring target.
 * Four state fields, non-default permissions, a method with an appState precondition.
 */
export class MirrorTarget extends SmartContract {
  a = State<Field>();
  b = State<Field>();
  c = State<Field>();
  d = State<Field>();

  init() {
    super.init();
    this.a.set(Field(11));
    this.b.set(Field(22));
    this.c.set(Field(33));
    this.d.set(Field(44));
    this.account.permissions.set({
      ...Permissions.default(),
      editState: Permissions.proofOrSignature(),
      send: Permissions.proof(),
      setPermissions: Permissions.impossible(),
    });
  }

  async update(newA: Field) {
    this.a.requireEquals(this.a.get()); // precondition on appState[0]
    this.a.set(newA);
  }
}
declareState(MirrorTarget, { a: Field, b: Field, c: Field, d: Field });
declareMethods(MirrorTarget, { update: [Field] as any });

// --- Ml conversions ---------------------------------------------------------------
// o1js does not export Ml.fromPublicKey (package `exports` only exposes the root), so we
// replicate it. Source: o1js/dist/node/lib/ml/conversion.js (fromPublicKey, constFromField)
// MlPair(a, b) = [0, a, b]; MlBool(b) = b ? 1 : 0.
export function mlPublicKey(pk: PublicKey): any {
  return [0, pk.x.toConstant().value[1], pk.isOdd.toBoolean() ? 1 : 0];
}
export function mlTokenId(tokenId: Field): any {
  return tokenId.toConstant().value[1];
}
