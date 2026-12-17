import { PublicKey, TokenId } from 'o1js';
import type { ParsedTransaction } from './parse.js';
import { DEFAULT_TOKEN_ID } from './types.js';

export interface TokenOwners {
  /** custom token id -> key of the account that owns it (an account of the default token in the transaction) */
  owners: Map<string, string>;
  /** custom token ids whose owner is not among the transaction's accounts */
  unresolved: string[];
}

/**
 * A custom token id is `derive(owner key)`. Find, for every custom token the transaction uses, the account
 * that owns it. Only tokens whose parent is the default token and whose owner takes part in the transaction
 * can be resolved; the rest cannot be re-derived for the mirror.
 */
export function resolveTokenOwners(parsed: ParsedTransaction): TokenOwners {
  const owners = new Map<string, string>();
  const defaults = parsed.accounts.filter((a) => a.tokenId === DEFAULT_TOKEN_ID).map((a) => a.publicKey);
  const derived = new Map(defaults.map((pk) => [TokenId.toBase58(TokenId.derive(PublicKey.fromBase58(pk))), pk]));
  const unresolved: string[] = [];
  for (const t of parsed.customTokenIds) {
    const owner = derived.get(t);
    if (owner) owners.set(t, owner);
    else unresolved.push(t);
  }
  return { owners, unresolved };
}
