// Test scenarios. The "real chain" is a proof-enabled LocalBlockchain (see spikes/a-prime-aliasing.ts).
import { AccountUpdate, Bool, Field, Mina, PrivateKey, PublicKey, TokenId, UInt32, UInt64, initializeBindings } from 'o1js';
import { InMemorySource } from '../src/source.js';
import { MirrorTarget } from './mirror-target.js';

type Funded = PublicKey & { key: PrivateKey };
const fee = 100_000_000;

export interface World {
  Source: any;
  P: Funded; // fee payer / user
  Q: Funded; // some other funded account
  Z: PublicKey; // deployed MirrorTarget
  zKey: PrivateKey;
  app: MirrorTarget;
  /** Run code against the "real chain" (simulate() switches the active o1js instance). */
  onSource<T>(fn: () => Promise<T> | T): Promise<T>;
  /** Snapshot of the current chain state as a StateSource. */
  snapshot(opts?: { without?: PublicKey[] }): InMemorySource;
  json(tx: { toJSON(): string }): any;
  /** custom tokens minted so far (owner: Z); their accounts go into `snapshot()` */
  tokenIds: Field[];
}

export async function createWorld(): Promise<World> {
  await initializeBindings();
  await MirrorTarget.compile();
  const Source: any = await Mina.LocalBlockchain({ proofsEnabled: true });
  Mina.setActiveInstance(Source);
  const P = Source.testAccounts[0] as Funded;
  const Q = Source.testAccounts[1] as Funded;
  const zKey = PrivateKey.random();
  const Z = zKey.toPublicKey();
  const app = new MirrorTarget(Z);
  const deploy = await Mina.transaction({ sender: P, fee }, async () => {
    AccountUpdate.fundNewAccount(P);
    await app.deploy();
  });
  await deploy.prove();
  await deploy.sign([P.key, zKey]).send();

  const world: World = {
    Source,
    P,
    Q,
    Z,
    zKey,
    app,
    async onSource(fn) {
      Mina.setActiveInstance(Source);
      return await fn();
    },
    snapshot(opts = {}) {
      Mina.setActiveInstance(Source);
      const src = new InMemorySource(Source.getNetworkState(), 'test chain');
      const skip = new Set((opts.without ?? []).map((k) => k.toBase58()));
      for (const pk of [P, Q, Z]) {
        if (skip.has(pk.toBase58())) continue;
        src.set(pk.toBase58(), Mina.getAccount(pk));
      }
      for (const t of world.tokenIds) {
        for (const pk of [P, Q]) {
          try {
            src.set(pk.toBase58(), Mina.getAccount(pk, t), TokenId.toBase58(t));
          } catch {
            /* no token account */
          }
        }
      }
      return src;
    },
    json: (tx) => JSON.parse(tx.toJSON()),
    tokenIds: [],
  };
  return world;
}

/** Send an update from `sender` (default: the user P). Use another sender to change state without moving P's nonce. */
export async function sendUpdate(w: World, value: number, sender: Funded = w.P) {
  await w.onSource(async () => {
    const tx = await Mina.transaction({ sender, fee }, async () => {
      await w.app.update(Field(value));
    });
    await tx.prove();
    await tx.sign([sender.key]).send();
  });
}

export async function buildUpdate(w: World, value: number) {
  return w.onSource(async () => {
    const tx = await Mina.transaction({ sender: w.P, fee }, async () => {
      await w.app.update(Field(value));
    });
    await tx.prove();
    return w.json(tx);
  });
}

export async function buildPayment(w: World, opts: { amount?: number; noncePrecondition?: boolean; extra?: () => void } = {}) {
  return w.onSource(async () => {
    const tx = await Mina.transaction({ sender: w.P, fee }, async () => {
      const au = AccountUpdate.createSigned(w.P);
      au.send({ to: w.Q, amount: opts.amount ?? 1_000_000_000 });
      if (opts.noncePrecondition) au.account.nonce.requireEquals(Mina.getAccount(w.P).nonce.add(1));
      opts.extra?.();
    });
    return w.json(tx);
  });
}

/** A signed payment plus an unauthorized edit of the zkApp state (which the account does not allow). */
export async function buildPaymentThenForbiddenEdit(w: World) {
  return w.onSource(async () => {
    const tx = await Mina.transaction({ sender: w.P, fee }, async () => {
      const pay = AccountUpdate.createSigned(w.P);
      pay.send({ to: w.Q, amount: 1_000_000_000 });
      const bad = AccountUpdate.create(w.Z);
      bad.body.update.appState[0] = { isSome: Bool(true), value: Field(1) };
    });
    return w.json(tx);
  });
}

export async function buildNetworkPrecondition(w: World, kind: 'length' | 'validWhile') {
  return w.onSource(async () => {
    const tx = await Mina.transaction({ sender: w.P, fee }, async () => {
      // no authorization needed: Q has default permissions (access: none) and nothing is edited
      const au = AccountUpdate.create(w.Q);
      if (kind === 'length') au.network.blockchainLength.requireBetween(UInt32.from(0), UInt32.from(10));
      else au.currentSlot.requireBetween(UInt32.from(0), UInt32.from(10));
    });
    return w.json(tx);
  });
}

export const customTokenId = (w: World) => TokenId.toBase58(TokenId.derive(w.Z));

/** P pays a brand-new address (not on chain). With `fundFee` the creation fee is covered, without it it is not. */
export async function buildPaymentToNewAccount(w: World, opts: { fundFee: boolean; amount?: number }) {
  const fresh = PrivateKey.random().toPublicKey();
  const json = await w.onSource(async () => {
    const tx = await Mina.transaction({ sender: w.P, fee }, async () => {
      if (opts.fundFee) AccountUpdate.fundNewAccount(w.P);
      const au = AccountUpdate.createSigned(w.P);
      au.send({ to: fresh, amount: opts.amount ?? 5_000_000_000 });
    });
    return w.json(tx);
  });
  return { json, fresh };
}

/** Q (not the fee payer) sends money to P. Replay protection of Q's signed update is a nonce increment plus a nonce precondition. */
export async function buildPaymentFromOther(w: World) {
  return w.onSource(async () => {
    const tx = await Mina.transaction({ sender: w.P, fee }, async () => {
      const au = AccountUpdate.createSigned(w.Q);
      au.send({ to: w.P, amount: 1_000_000_000 });
    });
    return w.json(tx);
  });
}

/** Z owns a token; Q gets `amount` of it (a new token account, creation fee paid by P). */
export async function setupToken(w: World, amount = 1000) {
  const tokenId = TokenId.derive(w.Z);
  if (w.tokenIds.length > 0) return { tokenId, id58: TokenId.toBase58(tokenId) }; // already minted
  await w.onSource(async () => {
    const t = await Mina.transaction({ sender: w.P, fee }, async () => {
      AccountUpdate.fundNewAccount(w.P);
      const owner = AccountUpdate.create(w.Z);
      const child = AccountUpdate.create(w.Q, tokenId);
      child.balance.addInPlace(UInt64.from(amount));
      owner.approve(child);
    });
    await t.sign([w.P.key]).send();
  });
  w.tokenIds.push(tokenId);
  return { tokenId, id58: TokenId.toBase58(tokenId) };
}

/** Q sends `amount` tokens to P. P's token account is new: its creation fee is paid unless `fundNew` is false. */
export async function buildTokenTransfer(w: World, tokenId: Field, amount: number, opts: { fundNew?: boolean } = {}) {
  return w.onSource(async () => {
    const tx = await Mina.transaction({ sender: w.P, fee }, async () => {
      if (opts.fundNew !== false) AccountUpdate.fundNewAccount(w.P);
      const owner = AccountUpdate.create(w.Z);
      const from = AccountUpdate.createSigned(w.Q, tokenId);
      from.balance.subInPlace(UInt64.from(amount));
      const to = AccountUpdate.create(w.P, tokenId);
      to.balance.addInPlace(UInt64.from(amount));
      owner.approve(from);
      owner.approve(to);
    });
    return w.json(tx);
  });
}
