import { describe, expect, it } from 'vitest';
import { canonicalCode, describeCode } from '../src/index.js';

describe('chain spelling of indexed codes', () => {
  it('maps the chain spelling of the app state precondition to our code plus the field index', () => {
    expect(canonicalCode('Account_app_state_0_precondition_unsatisfied')).toEqual({ code: 'Account_app_state_precondition_unsatisfied', index: 0 });
    expect(canonicalCode('Account_app_state_31_precondition_unsatisfied')).toEqual({ code: 'Account_app_state_precondition_unsatisfied', index: 31 });
  });

  it('leaves every other code alone', () => {
    expect(canonicalCode('Overflow')).toEqual({ code: 'Overflow' });
    expect(canonicalCode(' Account_app_state_precondition_unsatisfied ')).toEqual({ code: 'Account_app_state_precondition_unsatisfied' });
    expect(canonicalCode('Account_nonce_precondition_unsatisfied')).toEqual({ code: 'Account_nonce_precondition_unsatisfied' });
  });

  it('describeCode knows the chain spelling and names the field', () => {
    const d = describeCode('Account_app_state_5_precondition_unsatisfied');
    expect(d.known).toBe(true);
    expect(d.code).toBe('Account_app_state_precondition_unsatisfied');
    expect(d.meaning).toMatch(/field 5/);
  });

  it('describeCode without an index is unchanged', () => {
    const d = describeCode('Account_app_state_precondition_unsatisfied');
    expect(d.known).toBe(true);
    expect(d.meaning).not.toMatch(/The chain reported it/);
  });
});
