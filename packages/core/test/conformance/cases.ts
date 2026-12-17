// Differential conformance: the same transaction is run
//   (a) natively on the Mina ledger (real accounts, real signatures, no aliasing)  -> the reference
//   (b) through simulate() (unsigned JSON + a snapshot of the same state)
// and verdict, root failure codes and the diff have to agree.
import { AccountUpdate, Bool, Field, Mina, Permissions, PrivateKey, PublicKey, TokenId, UInt32, UInt64, initializeBindings } from 'o1js';
import { InMemorySource, exclusive, simulate } from '@premortem/core';
import type { SimulationResult } from '@premortem/core';
import { parseLedgerError } from '../../src/apply.js';
import { plain } from '../../src/util.js';
import { mulberry32 } from './rng.js';

const MINA = 1_000_000_000;
const FEE = 100_000_000;
type Name = 'A' | 'B' | 'Z' | 'C';
const NAMES: Name[] = ['A', 'B', 'Z', 'C'];

const PERM: Record<string, () => any> = {
  none: Permissions.none,
  signature: Permissions.signature,
  proof: Permissions.proof,
  impossible: Permissions.impossible,
  either: Permissions.proofOrSignature,
};

interface View {
  balance: string;
  nonce: string;
  state: string[] | undefined;
  delegate: string | undefined; // already a role name (A, B, Z, C) or the raw key
  symbol: string;
  uri: string;
  voting: string;
  perms: string;
}

export interface Prepared {
  seed: number;
  families: string[];
  desc: string[];
  unsignedJson: string;
  source: InMemorySource;
  roles: Map<string, Name>;
  pre: Record<Name, View | null>;
  post: Record<Name, View | null>;
  /** balances of the custom token held by A and C (null: no such account) */
  token58?: string;
  preTok: Record<'A' | 'C', string | null>;
  postTok: Record<'A' | 'C', string | null>;
  truth: { ok: boolean; codes: string[]; internal?: string; feePayerPhase?: boolean };
  skipped?: string;
}

export interface CaseResult {
  seed: number;
  families: string[];
  desc: string[];
  skipped?: string;
  truth: { ok: boolean; codes: string[]; internal?: string; feePayerPhase?: boolean };
  /** ledger codes are a subset of ours: the ledger stops at the fee payer, premortem also lists what else is wrong */
  extraAfterFeePayer?: boolean;
  sim: { status: string; codes: string[]; error?: string; limitations: string[] };
  verdictAgrees: boolean;
  codesAgree: boolean;
  /** `null` when not applicable (one side failed) */
  diffAgrees: boolean | null;
  diffNotes: string[];
}

/** Phase one runs under the lock: it builds the world, the transaction, and applies it natively. */
async function prepare(seed: number): Promise<Prepared> {
  const rng = mulberry32(seed);
  const families = new Set<string>();
  const desc: string[] = [];
  const T: any = await Mina.LocalBlockchain({ proofsEnabled: false });
  Mina.setActiveInstance(T);
  const seeder = T.testAccounts[0];
  const keys: Record<Name, PrivateKey> = { A: PrivateKey.random(), B: PrivateKey.random(), Z: PrivateKey.random(), C: PrivateKey.random() };
  const pk = (n: Name) => keys[n].toPublicKey();
  const roles = new Map<string, Name>(NAMES.map((n) => [pk(n).toBase58(), n]));

  // ---- the world
  const poor = rng.bool(0.08);
  const balA = poor ? rng.range(0, 150_000_000) : rng.range(3, 80) * MINA + rng.int(MINA);
  T.addAccount(pk('A'), String(balA));
  const bExists = rng.bool(0.5);
  if (bExists) T.addAccount(pk('B'), String(rng.range(0, 10) * MINA + rng.int(MINA)));
  const zBalance = rng.range(1, 20) * MINA;
  T.addAccount(pk('Z'), String(zBalance));
  T.addAccount(pk('C'), String(rng.range(1, 5) * MINA));
  const len = rng.range(50, 5000);
  const slot = rng.range(500, 90000);
  T.setBlockchainLength(UInt32.from(len));
  T.setGlobalSlot(slot);
  if (poor) families.add('poor fee payer');
  desc.push(`A=${(balA / MINA).toFixed(3)} MINA, B ${bExists ? 'exists' : 'does not exist'}, height ${len}, slot ${slot}`);

  const state0 = [rng.int(10), rng.int(10), rng.int(10), rng.int(10)];
  const perms = {
    editState: rng.pick(['signature', 'signature', 'none', 'impossible', 'either', 'proof']),
    send: rng.pick(['signature', 'signature', 'proof', 'impossible', 'none']),
    receive: rng.pick(['none', 'none', 'signature', 'impossible']),
    setDelegate: rng.pick(['signature', 'signature', 'none', 'impossible']),
    setPermissions: rng.pick(['signature', 'signature', 'signature', 'impossible', 'none']),
    setZkappUri: rng.pick(['signature', 'signature', 'impossible', 'none']),
    setTokenSymbol: rng.pick(['signature', 'signature', 'impossible', 'none']),
    setVotingFor: rng.pick(['signature', 'signature', 'impossible', 'none']),
    incrementNonce: rng.pick(['signature', 'signature', 'none', 'impossible']),
    access: rng.pick(['none', 'none', 'none', 'none', 'none', 'none', 'none', 'none', 'signature', 'impossible']),
  };
  // a vesting account: part of the balance is locked until the cliff
  const timed = rng.bool(0.2);
  const delegated = rng.bool(0.3);
  desc.push(`Z state=[${state0}] perms=${JSON.stringify(perms)}${delegated ? ' delegated to C' : ''}${timed ? ' TIMED' : ''}`);
  if (timed) families.add('timed');
  // a custom token owned by Z, minted before Z's permissions are set (so Z may approve the mints)
  const tokenWorld = rng.bool(0.35);
  const tokenId = TokenId.derive(pk('Z'));
  const tokenA = rng.range(50, 500);
  const tokenCExists = rng.bool(0.5);
  const tokenC = rng.range(0, 100);
  const sendSigned = async (fn: () => void, signers: PrivateKey[]) => {
    const t = await Mina.transaction({ sender: seeder, fee: 0 }, async () => fn());
    await t.sign([seeder.key, ...signers]).send();
  };
  await sendSigned(() => {
    const au = AccountUpdate.createSigned(pk('Z'));
    state0.forEach((v, i) => (au.body.update.appState[i] = { isSome: Bool(true), value: Field(v) }));
    if (delegated) au.account.delegate.set(pk('C'));
    if (timed) {
      au.account.timing.set({
        initialMinimumBalance: UInt64.from(zBalance - 500_000_000), // keeps ~0.5 MINA spendable
        cliffTime: UInt32.from(slot + 1000),
        cliffAmount: UInt64.from(0),
        vestingPeriod: UInt32.from(10),
        vestingIncrement: UInt64.from(1_000_000),
      });
    }
  }, [keys.Z]);
  if (tokenWorld) {
    families.add('token');
    desc.push(`token owned by Z: A holds ${tokenA}${tokenCExists ? `, C holds ${tokenC}` : ', C has no token account'}`);
    const t = await Mina.transaction({ sender: seeder, fee: 0 }, async () => {
      AccountUpdate.fundNewAccount(seeder, tokenCExists ? 2 : 1);
      const owner = AccountUpdate.create(pk('Z'));
      const a = AccountUpdate.create(pk('A'), tokenId);
      a.balance.addInPlace(UInt64.from(tokenA));
      owner.approve(a);
      if (tokenCExists) {
        const c = AccountUpdate.create(pk('C'), tokenId);
        c.balance.addInPlace(UInt64.from(tokenC));
        owner.approve(c);
      }
    });
    await t.sign([seeder.key]).send();
  }
  await sendSigned(() => {
    const au = AccountUpdate.createSigned(pk('Z'));
    au.account.permissions.set({
      ...Permissions.default(),
      editState: PERM[perms.editState]!(),
      send: PERM[perms.send]!(),
      receive: PERM[perms.receive]!(),
      setDelegate: PERM[perms.setDelegate]!(),
      setPermissions: PERM[perms.setPermissions]!(),
      setZkappUri: PERM[perms.setZkappUri]!(),
      setTokenSymbol: PERM[perms.setTokenSymbol]!(),
      setVotingFor: PERM[perms.setVotingFor]!(),
      incrementNonce: PERM[perms.incrementNonce]!(),
      access: PERM[perms.access]!(),
    });
  }, [keys.Z]);

  // ---- the transaction (A pays the fee)
  const curZ: any = Mina.getAccount(pk('Z'));
  const curState = curZ.zkapp.appState.map((f: Field) => Number(f.toString()));
  const curBal = Number(curZ.balance.toString());
  const specs: (() => void)[] = [];
  let fundedB = false;
  let tokenCMade = false;
  const n = rng.range(1, 4);
  for (let i = 0; i < n; i++) {
    const fam = rng.pick(['pay', 'pay', 'payApp', 'edit', 'edit', 'precond', 'precond', 'precond', 'netpre', 'delegate', 'permChange', 'meta', 'incNonce', ...(tokenWorld ? (['tokenSend', 'tokenSend', 'tokenMint'] as const) : [])] as const);
    families.add(fam);
    if (fam === 'pay') {
      const big = rng.bool(0.15);
      const amount = big ? rng.range(Math.floor(balA * 0.9), Math.floor(balA * 1.3)) : rng.range(1, 1000) * 1_000_000;
      const fund = !bExists && !fundedB && rng.bool(0.6);
      if (!bExists) fundedB = true;
      desc.push(`pay A→B ${(amount / MINA).toFixed(3)} MINA${!bExists ? (fund ? ' (creation fee funded)' : ' (new account, fee NOT funded)') : ''}`);
      specs.push(() => {
        if (fund) AccountUpdate.fundNewAccount(pk('A'));
        AccountUpdate.createSigned(pk('A')).send({ to: pk('B'), amount });
      });
    } else if (fam === 'payApp') {
      const amount = rng.range(1, 5) * 100_000_000;
      desc.push(`pay Z→A ${amount / MINA} MINA`);
      specs.push(() => AccountUpdate.createSigned(pk('Z')).send({ to: pk('A'), amount }));
    } else if (fam === 'edit') {
      const signed = rng.bool(0.6);
      const idx = rng.int(4);
      const val = rng.int(10);
      desc.push(`edit Z.appState[${idx}]=${val} ${signed ? 'signed' : 'unauthorized'}`);
      specs.push(() => {
        const au = signed ? AccountUpdate.createSigned(pk('Z')) : AccountUpdate.create(pk('Z'));
        au.body.update.appState[idx] = { isSome: Bool(true), value: Field(val) };
      });
    } else if (fam === 'precond') {
      const kind = rng.pick(['state', 'state', 'balance', 'isNew', 'delegate', 'provedState', 'receiptChainHash', 'actionState'] as const);
      const good = rng.bool(0.65);
      if (kind !== 'state' && kind !== 'balance' && kind !== 'isNew') families.add(`precond ${kind}`);
      if (kind === 'delegate') {
        const want: PublicKey = good ? (curZ.delegate ?? pk('Z')) : pk('A');
        desc.push(`Z.delegate must be ${roles.get(want.toBase58()) ?? '?'} (${good ? 'true' : 'false'})`);
        specs.push(() => {
          const au = AccountUpdate.create(pk('Z'));
          au.body.preconditions.account.delegate = { isSome: Bool(true), value: want };
        });
      } else if (kind === 'provedState') {
        const cur = curZ.zkapp.provedState.toBoolean();
        const want = good ? cur : !cur;
        desc.push(`Z.provedState must be ${want} (${good ? 'true' : 'false'})`);
        specs.push(() => {
          const au = AccountUpdate.create(pk('Z'));
          au.body.preconditions.account.provedState = { isSome: Bool(true), value: Bool(want) };
        });
      } else if (kind === 'receiptChainHash') {
        const want = good ? curZ.receiptChainHash : Field(12345);
        desc.push(`Z.receiptChainHash must be ${good ? 'the real one' : '12345'} (${good ? 'true' : 'false'})`);
        specs.push(() => {
          const au = AccountUpdate.create(pk('Z'));
          au.body.preconditions.account.receiptChainHash = { isSome: Bool(true), value: want };
        });
      } else if (kind === 'actionState') {
        const want = good ? curZ.zkapp.actionState[0] : Field(777);
        desc.push(`Z.actionState must be ${good ? 'a real one' : '777'} (${good ? 'true' : 'false'})`);
        specs.push(() => {
          const au = AccountUpdate.create(pk('Z'));
          au.body.preconditions.account.actionState = { isSome: Bool(true), value: want };
        });
      } else if (kind === 'state') {
        const idx = rng.int(4);
        const value = good ? curState[idx] : curState[idx] + 1 + rng.int(5);
        desc.push(`Z.appState[${idx}] must be ${value} (${good ? 'true' : 'false'})`);
        specs.push(() => {
          const au = AccountUpdate.create(pk('Z'));
          au.body.preconditions.account.state[idx] = { isSome: Bool(true), value: Field(value) };
        });
      } else if (kind === 'balance') {
        const lo = good ? Math.max(0, curBal - MINA) : curBal + 1;
        const hi = good ? curBal + MINA : curBal + 5 * MINA;
        desc.push(`Z.balance in [${lo}, ${hi}] (${good ? 'true' : 'false'})`);
        specs.push(() => {
          const au = AccountUpdate.create(pk('Z'));
          au.body.preconditions.account.balance = { isSome: Bool(true), value: { lower: UInt64.from(lo), upper: UInt64.from(hi) } };
        });
      } else {
        desc.push(`Z.isNew = ${!good} (${good ? 'true' : 'false'})`);
        specs.push(() => {
          const au = AccountUpdate.create(pk('Z'));
          au.body.preconditions.account.isNew = { isSome: Bool(true), value: Bool(!good) };
        });
      }
    } else if (fam === 'netpre') {
      const good = rng.bool(0.65);
      if (rng.bool(0.5)) {
        const lo = good ? len - 10 : len + 1;
        const hi = good ? len + 10 : len + 100;
        desc.push(`blockchainLength in [${lo}, ${hi}] (${good ? 'true' : 'false'})`);
        specs.push(() => AccountUpdate.create(pk('C')).network.blockchainLength.requireBetween(UInt32.from(lo), UInt32.from(hi)));
      } else {
        const lo = good ? slot - 10 : slot + 1;
        const hi = good ? slot + 10 : slot + 100;
        desc.push(`validWhile slot in [${lo}, ${hi}] (${good ? 'true' : 'false'})`);
        specs.push(() => AccountUpdate.create(pk('C')).currentSlot.requireBetween(UInt32.from(lo), UInt32.from(hi)));
      }
    } else if (fam === 'tokenSend') {
      const over = rng.bool(0.2);
      const amount = over ? tokenA + rng.range(1, 200) : rng.range(1, Math.max(1, Math.min(tokenA, 100)));
      const fund = !tokenCExists && !tokenCMade && rng.bool(0.6);
      if (!tokenCExists) tokenCMade = true;
      desc.push(`token: A sends ${amount} to C${!tokenCExists ? (fund ? ' (new token account, fee funded)' : ' (new token account, fee NOT funded)') : ''}${over ? ' (more than A holds)' : ''}`);
      specs.push(() => {
        if (fund) AccountUpdate.fundNewAccount(pk('A'));
        const owner = AccountUpdate.create(pk('Z'));
        const from = AccountUpdate.createSigned(pk('A'), tokenId);
        from.balance.subInPlace(UInt64.from(amount));
        const to = AccountUpdate.create(pk('C'), tokenId);
        to.balance.addInPlace(UInt64.from(amount));
        owner.approve(from);
        owner.approve(to);
      });
    } else if (fam === 'tokenMint') {
      const amount = rng.range(1, 300);
      desc.push(`token: Z mints ${amount} to A`);
      specs.push(() => {
        const owner = AccountUpdate.create(pk('Z'));
        const child = AccountUpdate.create(pk('A'), tokenId);
        child.balance.addInPlace(UInt64.from(amount));
        owner.approve(child);
      });
    } else if (fam === 'permChange') {
      const signed = rng.bool(0.6);
      const to = rng.pick(['none', 'signature', 'impossible'] as const);
      desc.push(`set Z permissions (editState=${to}) ${signed ? 'signed' : 'unauthorized'}`);
      specs.push(() => {
        const au = signed ? AccountUpdate.createSigned(pk('Z')) : AccountUpdate.create(pk('Z'));
        au.account.permissions.set({ ...Permissions.default(), editState: PERM[to]!() });
      });
    } else if (fam === 'meta') {
      const signed = rng.bool(0.6);
      const kind = rng.pick(['uri', 'symbol', 'voting'] as const);
      const n = rng.int(1000);
      desc.push(`set Z.${kind} ${signed ? 'signed' : 'unauthorized'}`);
      specs.push(() => {
        const au = signed ? AccountUpdate.createSigned(pk('Z')) : AccountUpdate.create(pk('Z'));
        if (kind === 'uri') au.account.zkappUri.set(`https://x.test/${n}`);
        else if (kind === 'symbol') au.account.tokenSymbol.set(`T${n}`.slice(0, 6));
        else au.account.votingFor.set(Field(n + 1));
      });
    } else if (fam === 'incNonce') {
      desc.push('increment Z.nonce, unauthorized');
      specs.push(() => {
        const au = AccountUpdate.create(pk('Z'));
        au.body.incrementNonce = Bool(true);
      });
    } else {
      const signed = rng.bool(0.6);
      desc.push(`set Z.delegate=C ${signed ? 'signed' : 'unauthorized'}`);
      specs.push(() => {
        const au = signed ? AccountUpdate.createSigned(pk('Z')) : AccountUpdate.create(pk('Z'));
        au.account.delegate.set(pk('C'));
      });
    }
  }

  let unsignedJson: string;
  let signedJson: string;
  try {
    const tx = await Mina.transaction({ sender: pk('A'), fee: FEE }, async () => specs.forEach((s) => s()));
    unsignedJson = tx.toJSON();
    signedJson = tx.sign([keys.A, keys.Z, keys.C, keys.B]).toJSON();
  } catch (e) {
    return { seed, families: [...families], desc, unsignedJson: '', source: undefined as any, roles, pre: null as any, post: null as any, preTok: { A: null, C: null }, postTok: { A: null, C: null }, truth: { ok: false, codes: [] }, skipped: `could not build the transaction: ${(e as Error).message.slice(0, 120)}` };
  }

  // ---- something else may happen before the snapshot (the product's main use case)
  const inter = rng.pick(['none', 'none', 'none', 'none', 'none', 'none', 'nonce', 'nonce', 'state', 'state', 'balance', 'balance'] as const);
  try {
    if (inter === 'nonce') {
      const t = await Mina.transaction({ sender: pk('A'), fee: FEE }, async () => {
        AccountUpdate.createSigned(pk('A')).send({ to: pk('C'), amount: 1_000_000 });
      });
      await t.sign([keys.A]).send();
      families.add('A moved on');
    } else if (inter === 'state') {
      await sendSigned(() => {
        const au = AccountUpdate.createSigned(pk('Z'));
        au.body.update.appState[0] = { isSome: Bool(true), value: Field((state0[0]! + 1) % 10) };
      }, [keys.Z]);
      families.add('state moved on');
    } else if (inter === 'balance') {
      await sendSigned(() => AccountUpdate.createSigned(seeder).send({ to: pk('Z'), amount: rng.range(1, 5) * MINA }), []);
      families.add('balance moved on');
    }
  } catch {
    desc.push(`(interference "${inter}" was rejected by the ledger, so nothing changed)`);
  }
  if (inter !== 'none') desc.push(`before the snapshot: ${inter} changed`);

  // ---- snapshot of the state simulate() will see
  const source = new InMemorySource(T.getNetworkState(), 'conformance');
  const view = (acc: any): View => ({
    balance: acc.balance.toString(),
    nonce: acc.nonce.toString(),
    state: acc.zkapp ? acc.zkapp.appState.slice(0, 4).map((f: Field) => f.toString()) : undefined,
    delegate: acc.delegate ? (roles.get(acc.delegate.toBase58()) ?? acc.delegate.toBase58()) : undefined,
    symbol: acc.tokenSymbol || '(none)',
    uri: acc.zkapp?.zkappUri || '(none)',
    voting: acc.votingFor.toString(),
    perms: JSON.stringify(plain(acc.permissions)),
  });
  const pre = {} as Record<Name, View | null>;
  for (const nm of NAMES) {
    try {
      const acc = Mina.getAccount(pk(nm));
      source.set(pk(nm).toBase58(), acc);
      pre[nm] = view(acc);
    } catch {
      pre[nm] = null;
    }
  }

  const preTok: Record<'A' | 'C', string | null> = { A: null, C: null };
  if (tokenWorld) {
    for (const nm of ['A', 'C'] as const) {
      try {
        const acc = Mina.getAccount(pk(nm), tokenId);
        source.set(pk(nm).toBase58(), acc, TokenId.toBase58(tokenId));
        preTok[nm] = acc.balance.toString();
      } catch {
        /* no token account */
      }
    }
  }

  // ---- the reference: the ledger applies the signed transaction natively
  let truth: Prepared['truth'];
  try {
    T.applyJsonTransaction(signedJson);
    truth = { ok: true, codes: [] };
  } catch (e) {
    const parsed = parseLedgerError(e);
    truth =
      'internal' in parsed
        ? { ok: false, codes: [], internal: parsed.internal }
        : { ok: false, codes: [...new Set(parsed.failures.map((f) => f.code))].sort(), feePayerPhase: parsed.failures.some((f) => f.accountUpdate === 'fee-payer') };
  }
  const post = {} as Record<Name, View | null>;
  for (const nm of NAMES) {
    try {
      post[nm] = view(Mina.getAccount(pk(nm)));
    } catch {
      post[nm] = null;
    }
  }
  const postTok: Record<'A' | 'C', string | null> = { A: null, C: null };
  if (tokenWorld) {
    for (const nm of ['A', 'C'] as const) {
      try {
        postTok[nm] = Mina.getAccount(pk(nm), tokenId).balance.toString();
      } catch {
        /* no token account */
      }
    }
  }
  return { seed, families: [...families], desc, unsignedJson, source, roles, pre, post, token58: tokenWorld ? TokenId.toBase58(tokenId) : undefined, preTok, postTok, truth };
}

function diffAgreement(p: Prepared, sim: SimulationResult): { agrees: boolean; notes: string[] } {
  const notes: string[] = [];
  const want = new Map<Name, Map<string, string>>();
  const got = new Map<Name, Map<string, string>>();
  for (const nm of NAMES) {
    const a = p.pre[nm];
    const b = p.post[nm];
    const m = new Map<string, string>();
    if (b && !a) {
      m.set('balance', b.balance);
      if (b.nonce !== '0') m.set('nonce', b.nonce);
      if (b.delegate) m.set('delegate', b.delegate);
    } else if (a && b) {
      if (a.balance !== b.balance) m.set('balance', b.balance);
      if (a.nonce !== b.nonce) m.set('nonce', b.nonce);
      if (a.delegate !== b.delegate) m.set('delegate', b.delegate ?? '(none)');
      if (a.symbol !== b.symbol) m.set('tokenSymbol', b.symbol);
      if (a.uri !== b.uri) m.set('zkappUri', b.uri);
      if (a.voting !== b.voting) m.set('votingFor', b.voting);
      if (a.perms !== b.perms) m.set('permissions', 'changed');
      b.state?.forEach((v, i) => a.state?.[i] !== v && m.set(`appState[${i}]`, v));
    }
    if (m.size) want.set(nm, m);
  }
  for (const nm of ['A', 'C'] as const) {
    const a = p.preTok[nm];
    const b = p.postTok[nm];
    if (b !== null && b !== a) {
      const m = want.get(nm) ?? new Map<string, string>();
      m.set('token.balance', b);
      want.set(nm, m);
    }
  }
  for (const d of sim.diff) {
    const nm = p.roles.get(d.publicKey);
    if (!nm) continue;
    if (d.tokenId !== 'wSHV2S4qX9jFsLjQo8r1BsMLH2ZRKsZx6EJd1sbozGPieEC4Jf') {
      if (d.tokenId === p.token58) {
        const ch = d.changes.find((c) => c.field === 'balance');
        if (ch) {
          const m = got.get(nm) ?? new Map<string, string>();
          m.set('token.balance', ch.after ?? '');
          got.set(nm, m);
        }
      }
      continue;
    }
    const m = new Map<string, string>();
    for (const c of d.changes) {
      if (c.field === 'balance' || c.field === 'nonce') m.set(c.field, c.after ?? '');
      else if (c.field === 'delegate') m.set('delegate', p.roles.get(c.after ?? '') ?? c.after ?? '(none)');
      else if (/^appState\[[0-3]\]$/.test(c.field)) m.set(c.field, c.after ?? '');
      else if (c.field === 'tokenSymbol' || c.field === 'zkappUri' || c.field === 'votingFor') m.set(c.field, c.after ?? '(none)');
      else if (/^permissions\./.test(c.field) && !/txnVersion$/.test(c.field) && !d.created) m.set('permissions', 'changed');
    }
    if (m.size) got.set(nm, m);
  }
  for (const nm of new Set([...want.keys(), ...got.keys()])) {
    const w = want.get(nm) ?? new Map();
    const g = got.get(nm) ?? new Map();
    for (const k of new Set([...w.keys(), ...g.keys()])) {
      if (w.get(k) !== g.get(k)) notes.push(`${nm}.${k}: ledger ${w.get(k) ?? '(unchanged)'}, simulate ${g.get(k) ?? '(unchanged)'}`);
    }
  }
  return { agrees: notes.length === 0, notes };
}

export async function runCase(seed: number): Promise<CaseResult> {
  await initializeBindings();
  const p = await exclusive(() => prepare(seed));
  const base = { seed, families: p.families, desc: p.desc };
  if (p.skipped) {
    return { ...base, skipped: p.skipped, truth: p.truth, sim: { status: 'skipped', codes: [], limitations: [] }, verdictAgrees: true, codesAgree: true, extraAfterFeePayer: false, diffAgrees: null, diffNotes: [] };
  }
  let sim: SimulationResult | undefined;
  let error: string | undefined;
  try {
    sim = await simulate(p.unsignedJson, { source: p.source });
  } catch (e) {
    error = `${(e as Error).name}: ${(e as Error).message.slice(0, 200)}`;
  }
  const simCodes = sim ? [...new Set(sim.failures.map((f) => f.code))].sort() : [];
  const simOk = sim?.status === 'success';
  const verdictAgrees = !!sim && sim.status !== 'unsupported' && simOk === p.truth.ok;
  const exact = !!sim && JSON.stringify(simCodes) === JSON.stringify(p.truth.codes);
  // when the fee payer fails, the ledger never looks at the account updates; premortem also lists their problems
  const extraAfterFeePayer = !exact && !!sim && !!p.truth.feePayerPhase && p.truth.codes.every((c) => simCodes.includes(c));
  const codesAgree = exact || extraAfterFeePayer;
  let diffAgrees: boolean | null = null;
  let diffNotes: string[] = [];
  if (sim && p.truth.ok && simOk) {
    const d = diffAgreement(p, sim);
    diffAgrees = d.agrees;
    diffNotes = d.notes;
  }
  return {
    ...base,
    truth: p.truth,
    sim: { status: sim?.status ?? 'error', codes: simCodes, error, limitations: sim?.limitations ?? [] },
    verdictAgrees,
    codesAgree,
    extraAfterFeePayer,
    diffAgrees,
    diffNotes,
  };
}
