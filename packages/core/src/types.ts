import type { Mina, fetchLastBlock } from 'o1js';

/** An account as returned by o1js (`fetchAccount` / `Mina.getAccount`). */
export type ChainAccount = ReturnType<typeof Mina.getAccount>;
/** Network state in the shape `fetchLastBlock` returns and `applyJsonTransaction` consumes. */
export type NetworkState = Awaited<ReturnType<typeof fetchLastBlock>>;

export const DEFAULT_TOKEN_ID = 'wSHV2S4qX9jFsLjQo8r1BsMLH2ZRKsZx6EJd1sbozGPieEC4Jf';

// ---------------------------------------------------------------------------------------------------
// State sources
// ---------------------------------------------------------------------------------------------------

export interface StateSource {
  /** `undefined` means "the account does not exist on chain". Anything else that goes wrong must throw. */
  getAccount(publicKey: string, tokenId: string): Promise<ChainAccount | undefined>;
  getNetworkState(): Promise<NetworkState>;
  describe(): string;
}

// ---------------------------------------------------------------------------------------------------
// Result
// ---------------------------------------------------------------------------------------------------

/** `unsupported`: the tool cannot judge this transaction (see `limitations`). Never treat it as success. */
export type SimulationStatus = 'success' | 'failed' | 'unsupported';

export type AccountUpdateRef = number | 'fee-payer';

export interface Explanation {
  summary: string;
  expected?: string;
  actual?: string;
  likelyCause: string;
  fix: string;
}

export interface Failure {
  code: string;
  title: string;
  /** Index into `accountUpdates` of the original transaction, or the fee payer. */
  accountUpdate: AccountUpdateRef;
  account?: { publicKey: string; tokenId: string };
  /** Extra info from the ledger, e.g. the appState index for an appState precondition. */
  detail?: number | string;
  /** `ledger`: reported by the Mina ledger code. `preflight`: found by premortem's own JS checks. */
  origin: 'ledger' | 'preflight';
  explanation: Explanation;
  /** Account updates that only failed because this one failed (`Cancelled`). */
  cancelledAccountUpdates: number[];
}

export type NormalizationKind =
  | 'alias-keys'
  | 'fee-payer-nonce'
  | 'account-nonce-precondition'
  | 'action-state-precondition'
  | 'proved-state-precondition'
  | 'receipt-chain-hash-precondition'
  | 'network-state';

/** Anything changed on the copy that was applied to the ledger. Nothing may be hidden from the user. */
export interface Normalization {
  kind: NormalizationKind;
  accountUpdate?: AccountUpdateRef;
  description: string;
  before?: string;
  after?: string;
  /** How the original value was still verified. */
  checkedIn: 'pre-flight' | 'not-checked';
}

export interface PreflightCheck {
  kind: string;
  accountUpdate: AccountUpdateRef;
  account?: { publicKey: string; tokenId: string };
  passed: boolean;
  expected: string;
  actual: string;
}

export interface FieldChange {
  field: string;
  before: string | undefined;
  after: string | undefined;
}

export interface AccountDiff {
  publicKey: string;
  tokenId: string;
  created: boolean;
  changes: FieldChange[];
}

export interface AccountUpdateReport {
  index: number;
  publicKey: string;
  tokenId: string;
  authorization: 'signature' | 'proof' | 'none';
  balanceChange: string;
  status: 'ok' | 'failed' | 'cancelled' | 'not-run';
}

export interface SimulationResult {
  status: SimulationStatus;
  /** Root causes first. `Cancelled` account updates are grouped under the failure that caused them. */
  failures: Failure[];
  accountUpdates: AccountUpdateReport[];
  /** Fee payer plus account updates, in transaction order. */
  feePayer: { publicKey: string; fee: string; nonce: string };
  diff: AccountDiff[];
  preflight: PreflightCheck[];
  normalizations: Normalization[];
  /** Things the simulation took for granted, e.g. proofs. Always shown to the user. */
  assumptions: string[];
  /** Reasons the result may be incomplete (set when status is `unsupported`, or things were skipped). */
  limitations: string[];
  /** Set when the transaction was loaded by its hash. */
  transaction?: { hash: string; where: 'pool' | 'block'; block?: number; failedOnChain?: string[] };
  meta: {
    source: string;
    blockchainLength: string;
    globalSlotSinceGenesis: string;
    o1js: string;
    durationMs: number;
  };
}

export class PremortemError extends Error {
  constructor(
    message: string,
    public readonly kind: 'invalid-input' | 'network' | 'not-found' | 'internal'
  ) {
    super(message);
    this.name = 'PremortemError';
  }
}
