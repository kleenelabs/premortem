import { AccountUpdate, Bool, Field, Mina, PrivateKey, PublicKey } from 'o1js';
import { AliasMap } from './alias.js';
import { ChainAccount, DEFAULT_TOKEN_ID } from './types.js';
import { plain, same, shortKey } from './util.js';

export interface Mirror {
  /** The scratch LocalBlockchain that holds the mirrored accounts. */
  M: any;
  /** Account (real key) -> mirrored alias view right after seeding. */
  baseline: Map<string, any>;
  /** Where the mirror could not be made identical to the chain. Surfaced in the result. */
  mismatches: string[];
}

const CHUNK = 6; // accounts per seed transaction

/** Comparable summary of an account. Used for mirror verification and for diffs. */
export function accountView(acct: any, restore: (s: string) => string = (s) => s): Record<string, any> {
  const z = acct.zkapp;
  const t = acct.timing;
  return {
    balance: acct.balance.toString(),
    appState: z ? z.appState.map((f: Field) => f.toString()) : undefined,
    permissions: plain(acct.permissions),
    verificationKeyHash: z?.verificationKey?.hash?.toString(),
    zkappUri: z?.zkappUri || undefined,
    tokenSymbol: acct.tokenSymbol || undefined,
    delegate: acct.delegate ? restore(acct.delegate.toBase58()) : undefined,
    votingFor: acct.votingFor && !acct.votingFor.equals(Field(0)).toBoolean() ? acct.votingFor.toString() : undefined,
    timing: t && t.isTimed.toBoolean() ? plain(t) : undefined,
  };
}

function seedFieldsNeeded(real: string, a: ChainAccount): boolean {
  const x: any = a;
  const delegatedElsewhere = x.delegate && x.delegate.toBase58() !== real;
  return !!(x.zkapp || x.tokenSymbol || delegatedElsewhere || !x.votingFor?.equals(Field(0)).toBoolean() || x.timing?.isTimed.toBoolean());
}

/**
 * Build the mirror: add every existing account under its alias key, then use seed transactions
 * (signed by the alias keys, so they are legitimate) to write fields first and permissions last.
 */
export async function buildMirror(accounts: Map<string, ChainAccount>, aliases: AliasMap): Promise<Mirror> {
  const M: any = await Mina.LocalBlockchain({ proofsEnabled: false });
  Mina.setActiveInstance(M);
  const seeder = M.testAccounts[0] as PublicKey & { key: PrivateKey };

  const entries = [...accounts.entries()].map(([ref, acct]) => {
    const [real, tokenId] = ref.split(':') as [string, string];
    return { ref, real, tokenId, acct: acct as any };
  });
  for (const e of entries) {
    if (e.tokenId !== DEFAULT_TOKEN_ID) throw new Error('internal: custom token accounts are not supported by the mirror yet');
    aliases.ensure(e.real);
    // delegates must have an alias too, or the seed cannot point at them
    if (e.acct.delegate) aliases.ensure(e.acct.delegate.toBase58());
    M.addAccount(PublicKey.fromBase58(aliases.aliasOf(e.real)), e.acct.balance.toString());
  }

  // seed tx 1: everything except permissions
  const needFields = entries.filter((e) => seedFieldsNeeded(e.real, e.acct));
  for (let i = 0; i < needFields.length; i += CHUNK) {
    const chunk = needFields.slice(i, i + CHUNK);
    const tx = await Mina.transaction({ sender: seeder, fee: 0 }, async () => {
      for (const { real, acct } of chunk) {
        const au = AccountUpdate.createSigned(PublicKey.fromBase58(aliases.aliasOf(real)));
        const z = acct.zkapp;
        if (z) {
          if (z.verificationKey) au.account.verificationKey.set(z.verificationKey);
          z.appState.forEach((f: Field, idx: number) => {
            au.body.update.appState[idx] = { isSome: Bool(true), value: f };
          });
          if (z.zkappUri) au.account.zkappUri.set(z.zkappUri);
        }
        if (acct.tokenSymbol) au.account.tokenSymbol.set(acct.tokenSymbol);
        if (acct.delegate && acct.delegate.toBase58() !== real) {
          au.account.delegate.set(PublicKey.fromBase58(aliases.aliasOf(acct.delegate.toBase58())));
        }
        if (acct.votingFor && !acct.votingFor.equals(Field(0)).toBoolean()) au.account.votingFor.set(acct.votingFor);
        if (acct.timing?.isTimed.toBoolean()) {
          const t = acct.timing;
          au.account.timing.set({
            initialMinimumBalance: t.initialMinimumBalance,
            cliffTime: t.cliffTime,
            cliffAmount: t.cliffAmount,
            vestingPeriod: t.vestingPeriod,
            vestingIncrement: t.vestingIncrement,
          });
        }
      }
    });
    await tx.sign([seeder.key, ...chunk.map((c) => aliases.keyOf(c.real))]).send();
  }

  // seed tx 2: permissions last, only where they differ from a fresh account
  const needPerms = entries.filter(
    (e) => !same(plain(e.acct.permissions), plain(Mina.getAccount(PublicKey.fromBase58(aliases.aliasOf(e.real))).permissions))
  );
  for (let i = 0; i < needPerms.length; i += CHUNK) {
    const chunk = needPerms.slice(i, i + CHUNK);
    const tx = await Mina.transaction({ sender: seeder, fee: 0 }, async () => {
      for (const { real, acct } of chunk) {
        const au = AccountUpdate.createSigned(PublicKey.fromBase58(aliases.aliasOf(real)));
        au.account.permissions.set(acct.permissions);
      }
    });
    await tx.sign([seeder.key, ...chunk.map((c) => aliases.keyOf(c.real))]).send();
  }

  // verify instead of trusting: compare the mirror to the chain, field by field
  const baseline = new Map<string, any>();
  const mismatches: string[] = [];
  for (const e of entries) {
    const mirrored = Mina.getAccount(PublicKey.fromBase58(aliases.aliasOf(e.real)));
    baseline.set(e.ref, mirrored);
    const want = accountView(e.acct);
    const got = accountView(mirrored, (s) => aliases.realOf(s) ?? s);
    for (const k of Object.keys(want)) {
      if (!same(want[k], got[k])) mismatches.push(`${shortKey(e.real)}: ${k} could not be mirrored exactly`);
    }
  }
  return { M, baseline, mismatches };
}
