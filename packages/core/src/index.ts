import { Mina, initializeBindings } from 'o1js';
import { AliasMap } from './alias.js';
import { applyOnMirror } from './apply.js';
import { computeDiff } from './diff.js';
import { explainFailure } from './explain/index.js';
import { RawFailure } from './failures.js';
import { buildMirror } from './mirror.js';
import { findTransaction } from './lookup.js';
import { parseTransaction } from './parse.js';
import { resolveTokenOwners } from './tokens.js';
import { runPreflight } from './preflight.js';
import { GraphqlSource, resolveEndpoints } from './source.js';
import {
  AccountUpdateReport,
  ChainAccount,
  DEFAULT_TOKEN_ID,
  Failure,
  PremortemError,
  SimulationResult,
  StateSource,
} from './types.js';
import { formatMina } from './util.js';

export * from './types.js';
export { parseTransaction } from './parse.js';
export { transactionFromGraphql } from './graphql.js';
export { findTransaction, looksLikeHash, FRONTIER_BLOCKS } from './lookup.js';
export type { FoundTransaction } from './lookup.js';
export type { GraphqlZkappCommand } from './graphql.js';
export { GraphqlSource, InMemorySource, loadNetworks, resolveEndpoints } from './source.js';
export { ALL_CODES, registeredCodes, describeCode, canonicalCode } from './explain/index.js';
export type { CodeDescription } from './explain/index.js';
export { formatMina, shortKey } from './util.js';

export interface SimulateOptions {
  /** `mainnet`, `devnet`, a GraphQL URL, or explicit endpoints. Ignored when `source` is given. */
  network?: string | { graphql: string[] };
  /** Where chain state comes from. Defaults to GraphQL for `network`. */
  source?: StateSource;
  /** Called when a stage starts: `fetch` (accounts and network state), `mirror`, `apply`. */
  onProgress?: (stage: SimulationStage) => void;
}

export type SimulationStage = 'fetch' | 'mirror' | 'apply';

const ASSUMPTIONS = [
  'Proofs are not verified; they are assumed valid.',
  'Signatures are not verified; the transaction is re-signed with throwaway keys (every real key is replaced by one).',
  'Nonce, actionState, provedState and receiptChainHash preconditions were checked by premortem itself (pre-flight), not by the ledger.',
];

// o1js has one global "active instance", so simulations must not overlap.
let queue: Promise<unknown> = Promise.resolve();
function serialized<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(fn, fn);
  queue = run.catch(() => undefined);
  return run;
}

/**
 * Load a transaction by hash from the node(s) of `opts.network`, then simulate it. If it is already included
 * in a block the result says so: the simulation then replays it against today's state.
 */
export async function simulateByHash(hash: string, opts: SimulateOptions & { network: NonNullable<SimulateOptions['network']> }): Promise<{ result: SimulationResult; tx: string }> {
  const found = await findTransaction(hash, resolveEndpoints(opts.network));
  const result = await simulate(found.tx, opts);
  result.transaction = { hash: found.hash, where: found.where, block: found.block, failedOnChain: found.failedOnChain };
  if (found.where === 'block') {
    result.limitations.unshift(
      `This transaction is already included in block ${found.block} and ${found.failedOnChain ? `failed there (${found.failedOnChain.join(', ')})` : 'succeeded there'}. premortem replays it against the chain state of now, so it fails for reasons that come from it having been applied (its nonce, preconditions on state it changed, expired validity windows). That is not what happened when it was sent.`
    );
  }
  return { result, tx: found.tx };
}

/** Run `fn` while no simulation runs. Use it for any code that touches o1js' global active instance. */
export const exclusive = serialized;

export function simulate(tx: string | object, opts: SimulateOptions = {}): Promise<SimulationResult> {
  return serialized(async () => {
    // The mirror and apply stages make a scratch LocalBlockchain the active o1js network. Put the caller's network
    // back whatever happens: otherwise a later Mina.transaction() or tx.send() in the same process would silently
    // go to the scratch chain instead of the real one.
    const previous = Mina.activeInstance;
    try {
      return await simulateNow(tx, opts);
    } finally {
      Mina.setActiveInstance(previous);
    }
  });
}

async function simulateNow(input: string | object, opts: SimulateOptions): Promise<SimulationResult> {
  const t0 = Date.now();
  await initializeBindings();

  // F1
  const parsed = parseTransaction(input);
  const source = opts.source ?? (opts.network ? new GraphqlSource(resolveEndpoints(opts.network)) : undefined);
  if (!source) throw new PremortemError('Give either `network` or `source`.', 'invalid-input');

  // F2
  opts.onProgress?.('fetch');
  const [networkState, fetched] = await Promise.all([
    source.getNetworkState(),
    Promise.all(parsed.accounts.map(async (a) => [a, await source.getAccount(a.publicKey, a.tokenId)] as const)),
  ]);
  const accounts = new Map<string, ChainAccount>();
  for (const [a, acct] of fetched) if (acct) accounts.set(`${a.publicKey}:${a.tokenId}`, acct);

  const base = {
    feePayer: { publicKey: parsed.json.feePayer.body.publicKey, fee: parsed.json.feePayer.body.fee, nonce: parsed.json.feePayer.body.nonce },
    assumptions: ASSUMPTIONS,
    meta: {
      source: source.describe(),
      blockchainLength: (networkState.blockchainLength as any).toString(),
      globalSlotSinceGenesis: (networkState.globalSlotSinceGenesis as any).toString(),
      o1js: '3.1.0',
      durationMs: 0,
    },
  };
  const reports = (status: (i: number) => AccountUpdateReport['status']): AccountUpdateReport[] =>
    parsed.json.accountUpdates.map((au: any, i: number) => {
      const k = au.body.authorizationKind;
      const bc = BigInt(au.body.balanceChange.magnitude) * (au.body.balanceChange.sgn === 'Negative' ? -1n : 1n);
      return {
        index: i,
        publicKey: au.body.publicKey,
        tokenId: au.body.tokenId,
        authorization: k.isProved ? 'proof' : k.isSigned ? 'signature' : 'none',
        balanceChange: formatMina(bc),
        status: status(i),
      };
    });
  const finish = (r: Omit<SimulationResult, 'meta'>): SimulationResult => ({ ...r, meta: { ...base.meta, durationMs: Date.now() - t0 } });

  // custom tokens: derived from their owner's key, so the owner has to be part of the transaction and exist
  const tokens = resolveTokenOwners(parsed);
  const noOwnerOnChain = [...tokens.owners.entries()].filter(([, owner]) => !accounts.has(`${owner}:${DEFAULT_TOKEN_ID}`));
  if (tokens.unresolved.length > 0 || noOwnerOnChain.length > 0) {
    const why =
      tokens.unresolved.length > 0
        ? `${tokens.unresolved.length} custom token id(s) used here are not derived from an account that takes part in this transaction, so they cannot be re-derived for the mirror`
        : `the owner account of ${noOwnerOnChain.length} custom token(s) does not exist on this network`;
    return finish({
      ...base,
      status: 'unsupported',
      failures: [],
      accountUpdates: reports(() => 'not-run'),
      diff: [],
      preflight: [],
      normalizations: [],
      limitations: [`This transaction uses a custom token and ${why}. No verdict is given.`],
    });
  }

  // F4
  const pf = runPreflight(parsed.json, accounts);
  const explainCtx = (raw: RawFailure) => ({
    tx: parsed.json,
    au: typeof raw.accountUpdate === 'number' ? parsed.json.accountUpdates[raw.accountUpdate] : undefined,
    account:
      raw.accountUpdate === 'fee-payer'
        ? accounts.get(`${parsed.json.feePayer.body.publicKey}:${DEFAULT_TOKEN_ID}`)
        : accounts.get(`${parsed.json.accountUpdates[raw.accountUpdate]?.body.publicKey}:${parsed.json.accountUpdates[raw.accountUpdate]?.body.tokenId}`),
    network: networkState,
    checks: pf.checks,
    existing: new Set(accounts.keys()),
  });
  const explain = (raws: RawFailure[]): Failure[] => raws.map((r) => explainFailure(r, explainCtx(r)));

  if (pf.feePayerMissing) {
    return finish({
      ...base,
      status: 'failed',
      failures: explain(pf.failures),
      accountUpdates: reports(() => 'not-run'),
      diff: [],
      preflight: pf.checks,
      normalizations: [],
      limitations: ['The fee payer does not exist on this network, so the transaction was not applied to the ledger.'],
    });
  }

  // F3: alias, mirror, apply
  opts.onProgress?.('mirror');
  const aliases = new AliasMap();
  for (const a of parsed.accounts) aliases.ensure(a.publicKey);
  for (const [token, owner] of tokens.owners) aliases.ensureToken(token, owner);
  const mirror = await buildMirror(accounts, aliases);
  opts.onProgress?.('apply');
  const applied = applyOnMirror(mirror, pf.neutralized, aliases, networkState, pf.nonceFixups);

  const limitations = [...pf.limitations, ...mirror.mismatches.map((m) => `Mirror differs from chain: ${m}.`)];
  if (applied.internalError) {
    return finish({
      ...base,
      status: 'unsupported',
      failures: explain(pf.failures),
      accountUpdates: reports(() => 'not-run'),
      diff: [],
      preflight: pf.checks,
      normalizations: [...pf.normalizations, ...applied.normalizations],
      limitations: [...limitations, `The ledger failed in an unexpected way, so no verdict is given: ${applied.internalError}`],
    });
  }

  const order = (r: Failure) => (r.accountUpdate === 'fee-payer' ? -1 : r.accountUpdate);
  const failures = explain([...pf.failures, ...applied.failures]).sort((a, b) => order(a) - order(b));
  const firstLedger = failures.find((f) => f.origin === 'ledger');
  if (firstLedger) firstLedger.cancelledAccountUpdates = applied.cancelled;

  const failedAus = new Set(failures.map((f) => f.accountUpdate));
  const cancelled = new Set(applied.cancelled);
  const ledgerFailed = applied.failures.length > 0;
  const status = failures.length > 0 ? 'failed' : 'success';

  // F6
  const diff = status === 'success' ? computeDiff(parsed.accounts, accounts, mirror.baseline, aliases) : [];

  return finish({
    ...base,
    status,
    failures,
    accountUpdates: reports((i) => (failedAus.has(i) ? 'failed' : cancelled.has(i) ? 'cancelled' : ledgerFailed ? 'not-run' : 'ok')),
    diff,
    preflight: pf.checks,
    normalizations: [...pf.normalizations, ...applied.normalizations],
    limitations,
  });
}
