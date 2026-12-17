import { DEFAULT_TOKEN_ID, PremortemError } from './types.js';

export interface ZkappCommandJson {
  feePayer: { body: { publicKey: string; fee: string; validUntil: string | null; nonce: string }; authorization: string | null };
  accountUpdates: any[];
  memo: string;
}

export interface AccountRef {
  publicKey: string;
  tokenId: string;
}

export interface ParsedTransaction {
  json: ZkappCommandJson;
  /** Every distinct (publicKey, tokenId) the transaction touches, fee payer first. */
  accounts: AccountRef[];
  /** Token ids other than the default one. */
  customTokenIds: string[];
}

const B58_PK = /^B62q[1-9A-HJ-NP-Za-km-z]{51}$/;

function fail(msg: string): never {
  throw new PremortemError(msg, 'invalid-input');
}

/**
 * F1: accept `tx.toJSON()` output (string) or the parsed object. Only the structure is validated here;
 * deep validation happens when o1js loads it (`Transaction.fromJSON`) in the apply step.
 */
export function parseTransaction(input: string | object): ParsedTransaction {
  let json: any;
  if (typeof input === 'string') {
    try {
      json = JSON.parse(input);
    } catch (e) {
      fail(`The transaction is not valid JSON: ${(e as Error).message}`);
    }
  } else {
    json = structuredClone(input);
  }
  if (!json || typeof json !== 'object' || Array.isArray(json)) fail('Expected a JSON object (the output of tx.toJSON()).');
  if (!json.feePayer?.body) fail('Missing "feePayer.body". This does not look like a zkApp transaction (tx.toJSON()).');
  if (!Array.isArray(json.accountUpdates)) fail('Missing "accountUpdates" array.');
  const fp = json.feePayer.body;
  for (const k of ['publicKey', 'fee', 'nonce'] as const) {
    if (typeof fp[k] !== 'string') fail(`feePayer.body.${k} must be a string.`);
  }
  if (!B58_PK.test(fp.publicKey)) fail(`feePayer.body.publicKey is not a valid base58 public key: ${fp.publicKey}`);

  const seen = new Set<string>();
  const accounts: AccountRef[] = [];
  const add = (publicKey: string, tokenId: string) => {
    const key = `${publicKey}:${tokenId}`;
    if (!seen.has(key)) {
      seen.add(key);
      accounts.push({ publicKey, tokenId });
    }
  };
  add(fp.publicKey, DEFAULT_TOKEN_ID);

  const customTokens = new Set<string>();
  json.accountUpdates.forEach((au: any, i: number) => {
    const b = au?.body;
    if (!b || typeof b.publicKey !== 'string' || typeof b.tokenId !== 'string') {
      fail(`accountUpdates[${i}].body needs "publicKey" and "tokenId".`);
    }
    if (!B58_PK.test(b.publicKey)) fail(`accountUpdates[${i}].body.publicKey is not a valid base58 public key: ${b.publicKey}`);
    if (!b.preconditions?.account || !b.preconditions?.network) fail(`accountUpdates[${i}].body.preconditions is incomplete.`);
    if (b.tokenId !== DEFAULT_TOKEN_ID) customTokens.add(b.tokenId);
    add(b.publicKey, b.tokenId);
  });
  if (typeof json.memo !== 'string') json.memo = '';
  return { json, accounts, customTokenIds: [...customTokens] };
}
