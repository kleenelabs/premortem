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
  FEE_PAYER_NONCE_MISMATCH: 'Incorrect_nonce', // same name the Mina protocol uses
} as const;
