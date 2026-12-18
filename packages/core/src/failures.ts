import type { AccountUpdateRef } from './types.js';

/** A failure before it has been explained. */
export interface RawFailure {
  accountUpdate: AccountUpdateRef;
  code: string;
  detail?: number | string;
  origin: 'ledger' | 'preflight';
}

/** Codes premortem raises itself (not Mina ledger codes). */
export const PREFLIGHT_CODES = {
  FEE_PAYER_NOT_FOUND: 'Fee_payer_not_found',
  // Not a ledger rule: the node's transaction pool refuses the transaction before it can reach a block.
  FEE_BELOW_POOL_MINIMUM: 'Fee_below_pool_minimum',
  // What the Mina ledger reports for a fee payer nonce that is not the account's nonce (checked against the
  // ledger in test/conformance). `Incorrect_nonce` exists in the protocol but belongs to signed commands.
  FEE_PAYER_NONCE_MISMATCH: 'Account_nonce_precondition_unsatisfied',
} as const;
