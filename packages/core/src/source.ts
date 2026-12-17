import { fetchAccount, fetchLastBlock, PublicKey, Field, TokenId, initializeBindings } from 'o1js';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ChainAccount, DEFAULT_TOKEN_ID, NetworkState, PremortemError, StateSource } from './types.js';

export interface NetworkConfig {
  graphql: string[];
  archive: string[];
  networkId: string;
  source?: string;
  status?: string;
}

/** Endpoints live in `config/networks.json` at the repo root, never in logic. */
export function loadNetworks(path?: string): Record<string, NetworkConfig> {
  const file = path ?? fileURLToPath(new URL('../../../config/networks.json', import.meta.url));
  const raw = JSON.parse(readFileSync(file, 'utf8'));
  delete raw._comment;
  return raw;
}

/** Resolve `mainnet` / `devnet` / a custom GraphQL URL to a list of endpoints. */
export function resolveEndpoints(network: string | { graphql: string[] }): string[] {
  if (typeof network === 'object') return network.graphql;
  if (/^https?:\/\//.test(network)) return [network];
  const cfg = loadNetworks()[network];
  if (!cfg) throw new PremortemError(`Unknown network "${network}". Use mainnet, devnet or a GraphQL URL.`, 'invalid-input');
  if (cfg.graphql.length === 0) throw new PremortemError(`No GraphQL endpoint configured for "${network}".`, 'invalid-input');
  return cfg.graphql;
}

export async function withEndpoints<T>(endpoints: string[], what: string, fn: (url: string) => Promise<T>): Promise<T> {
  const errors: string[] = [];
  for (const url of endpoints) {
    try {
      return await fn(url);
    } catch (e) {
      errors.push(`${url}: ${(e as Error).message}`);
    }
  }
  throw new PremortemError(`Could not ${what} (${errors.join(' | ')})`, 'network');
}

/** Live chain state through o1js' GraphQL helpers. Tries the configured endpoints in order. */
export class GraphqlSource implements StateSource {
  constructor(private endpoints: string[], private timeoutMs = 20_000) {}

  describe() {
    return this.endpoints.join(', ');
  }

  async getAccount(publicKey: string, tokenId: string): Promise<ChainAccount | undefined> {
    await initializeBindings();
    return withEndpoints(this.endpoints, `fetch account ${publicKey}`, async (url) => {
      const res: any = await fetchAccount(
        { publicKey: PublicKey.fromBase58(publicKey), tokenId: tokenId === DEFAULT_TOKEN_ID ? undefined : Field.from(TokenId.fromBase58(tokenId)) },
        url,
        { timeout: this.timeoutMs }
      );
      if (res.account) return res.account as ChainAccount;
      const status = res.error?.statusCode;
      const msg: string = res.error?.statusText ?? '';
      // o1js reports "account not found" as a 404-like error; everything else is a real failure
      if (status === 404 || /could not find account|not found/i.test(msg)) return undefined;
      throw new Error(`${status ?? ''} ${msg}`.trim() || 'unknown fetch error');
    });
  }

  async getNetworkState(): Promise<NetworkState> {
    await initializeBindings();
    return withEndpoints(this.endpoints, 'fetch the last block', (url) => fetchLastBlock(url));
  }
}

/** In-memory chain state, for tests and for replaying recorded state. */
export class InMemorySource implements StateSource {
  private accounts = new Map<string, ChainAccount>();
  constructor(private networkState: NetworkState, private label = 'in-memory') {}

  set(publicKey: string, account: ChainAccount, tokenId = DEFAULT_TOKEN_ID) {
    this.accounts.set(`${publicKey}:${tokenId}`, account);
    return this;
  }
  describe() {
    return this.label;
  }
  async getAccount(publicKey: string, tokenId: string): Promise<ChainAccount | undefined> {
    return this.accounts.get(`${publicKey}:${tokenId}`);
  }
  async getNetworkState(): Promise<NetworkState> {
    return this.networkState;
  }
}
