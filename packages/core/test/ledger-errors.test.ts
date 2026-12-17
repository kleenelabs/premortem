import { describe, expect, it } from 'vitest';
import { parseLedgerError } from '../src/apply.js';

const err = (message: string) => new Error(message);

describe('parseLedgerError', () => {
  it('reads the usual shape: one list per account update, the fee payer first', () => {
    const r = parseLedgerError(err('[[],[["Account_app_state_precondition_unsatisfied",0]],[["Cancelled"]]]')) as any;
    expect(r.failures).toEqual([{ accountUpdate: 0, code: 'Account_app_state_precondition_unsatisfied', detail: 0, origin: 'ledger' }]);
    expect(r.cancelled).toEqual([1]);
  });

  it('reads a failure of the fee payer', () => {
    const r = parseLedgerError(err('[[["Account_nonce_precondition_unsatisfied"]],[]]')) as any;
    expect(r.failures[0]).toMatchObject({ accountUpdate: 'fee-payer', code: 'Account_nonce_precondition_unsatisfied' });
  });

  it('reads the exception the ledger throws in the fee payer phase ([[index, failures]] inside an OCaml message)', () => {
    const msg = 'Error: File "src/mina/src/lib/transaction_logic/zkapp_command_logic.ml", line 1940, characters 42-49: [[0,[["Account_nonce_precondition_unsatisfied"]]]]';
    const r = parseLedgerError(err(msg)) as any;
    expect(r.failures).toEqual([{ accountUpdate: 'fee-payer', code: 'Account_nonce_precondition_unsatisfied', detail: undefined, origin: 'ledger' }]);
  });

  it('unwraps the s-expression the ledger really throws for a fee payer that cannot pay', () => {
    // captured from Ledger.applyJsonTransaction (o1js 3.1.0)
    const raw = '("Error: File \\"src/mina/src/lib/transaction_logic/zkapp_command_logic.ml\\", line 1940, characters 42-49: [[0,[[\\"Overflow\\"]]]]")';
    const r = parseLedgerError(err(raw)) as any;
    expect(r.failures).toEqual([{ accountUpdate: 'fee-payer', code: 'Overflow', detail: undefined, origin: 'ledger' }]);
  });

  it('maps an index in that shape to the right account update', () => {
    const r = parseLedgerError(err('Error: x: [[2,[["Update_not_permitted_app_state"]]]]')) as any;
    expect(r.failures[0]).toMatchObject({ accountUpdate: 1, code: 'Update_not_permitted_app_state' });
  });

  it('calls anything else an internal error instead of guessing', () => {
    expect(parseLedgerError(err('Assert_failure src/foo.ml:1:2'))).toEqual({ internal: 'Assert_failure src/foo.ml:1:2' });
    expect(parseLedgerError(err('oops [[ not json'))).toMatchObject({ internal: expect.any(String) });
    expect(parseLedgerError('plain string')).toEqual({ internal: 'plain string' });
  });
});
