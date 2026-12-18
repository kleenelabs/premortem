/** The 39 failure codes listed in the PRD (Technical Plan section 3). */
export const PRD_CODES = [
  'Account_action_state_precondition_unsatisfied',
  'Account_app_state_precondition_unsatisfied',
  'Account_balance_precondition_unsatisfied',
  'Account_delegate_precondition_unsatisfied',
  'Account_is_new_precondition_unsatisfied',
  'Account_nonce_precondition_unsatisfied',
  'Account_proved_state_precondition_unsatisfied',
  'Account_receipt_chain_hash_precondition_unsatisfied',
  'Amount_insufficient_to_create_account',
  'Cancelled',
  'Cannot_pay_creation_fee_in_token',
  'Fee_payer_must_be_signed',
  'Fee_payer_nonce_must_increase',
  'Global_excess_overflow',
  'Incorrect_nonce',
  'Invalid_argument',
  'Invalid_fee_excess',
  'Local_excess_overflow',
  'Overflow',
  'Protocol_state_precondition_unsatisfied',
  'Receiver_already_exists',
  'Source_insufficient_balance',
  'Source_minimum_balance_violation',
  'Token_owner_not_caller',
  'Unexpected_verification_key_hash',
  'Update_not_permitted_access',
  'Update_not_permitted_action_state',
  'Update_not_permitted_app_state',
  'Update_not_permitted_balance',
  'Update_not_permitted_delegate',
  'Update_not_permitted_nonce',
  'Update_not_permitted_permissions',
  'Update_not_permitted_timing',
  'Update_not_permitted_token_symbol',
  'Update_not_permitted_verification_key',
  'Update_not_permitted_voting_for',
  'Update_not_permitted_zkapp_uri',
  'Valid_while_precondition_unsatisfied',
  'Zkapp_command_replay_check_failed',
] as const;

/** Found in the o1js 3.1.0 OCaml bindings during Phase 0, missing from the PRD. */
export const EXTRA_CODES = [
  'Global_supply_increase_overflow',
  'Local_supply_increase_overflow',
  'Receiver_not_present',
  'Signed_command_on_zkapp_account',
  'Source_not_present',
  'Zkapp_account_not_present',
] as const;

/** Raised by premortem's own checks, not by the ledger. */
export const PREFLIGHT_ONLY_CODES = ['Fee_payer_not_found', 'Fee_below_pool_minimum'] as const;

export const ALL_CODES: readonly string[] = [...PRD_CODES, ...EXTRA_CODES, ...PREFLIGHT_ONLY_CODES];
