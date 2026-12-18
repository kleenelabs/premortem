import type { Explanation } from '../types.js';
import { DEFAULT_TOKEN_ID } from '../types.js';
import { plain, shortKey } from '../util.js';
import { MIN_POOL_FEE } from '../preflight.js';
import { ALL_CODES } from './codes.js';
import { ExplainContext, auAuthorization, authName, balanceChangeOf, inRange, labelOf, mina, range } from './helpers.js';

export interface Explainer {
  code: string;
  title: string | ((ctx: ExplainContext) => string);
  explain(ctx: ExplainContext): Explanation;
}

const registry = new Map<string, Explainer>();
function def(code: string, title: Explainer['title'], explain: (ctx: ExplainContext) => Explanation) {
  registry.set(code, { code, title, explain });
}
const raced = 'Another transaction may have changed this account after you built your transaction.';
const rebuild = 'Rebuild the transaction against the current chain state, or relax the precondition.';

function pre(ctx: ExplainContext): any {
  return ctx.au?.body?.preconditions?.account ?? {};
}
function check(ctx: ExplainContext, kind: string) {
  return ctx.checks.find((c) => c.kind === kind && c.accountUpdate === ctx.accountUpdate && !c.passed);
}
const zk = (ctx: ExplainContext): any => (ctx.account as any)?.zkapp;

// ------------------------------------------------------------------------------------------------------
// Account preconditions
// ------------------------------------------------------------------------------------------------------

def('Account_app_state_precondition_unsatisfied', 'App state precondition not met', (ctx) => {
  const state: (string | null)[] = pre(ctx).state ?? [];
  const actualState: string[] | undefined = zk(ctx)?.appState.map((f: any) => f.toString());
  const idx = typeof ctx.detail === 'number' ? [ctx.detail] : state.map((_, i) => i).filter((i) => state[i] != null && state[i] !== actualState?.[i]);
  const parts = idx.map((i) => ({ i, e: state[i] ?? '(none)', a: actualState?.[i] ?? '0 (no zkApp state)' }));
  const head = parts.map((p) => `appState[${p.i}]`).join(', ') || 'appState';
  return {
    summary: `${labelOf(ctx)} expected ${head} to be ${parts.map((p) => p.e).join(', ') || 'a different value'}, but the chain has ${parts.map((p) => p.a).join(', ') || 'another value'}.`,
    expected: parts.map((p) => `appState[${p.i}] = ${p.e}`).join('; ') || undefined,
    actual: parts.map((p) => `appState[${p.i}] = ${p.a}`).join('; ') || undefined,
    likelyCause: `${raced} The usual reason is that the state moved between building the transaction and now.`,
    fix: rebuild,
  };
});

def('Account_balance_precondition_unsatisfied', 'Balance precondition not met', (ctx) => {
  const r = pre(ctx).balance;
  const bal = ctx.account ? (ctx.account as any).balance.toString() : '0';
  return {
    summary: `${labelOf(ctx)} requires a balance of ${range(r, mina)}, but the account holds ${mina(bal)}.`,
    expected: range(r, mina),
    actual: mina(bal),
    likelyCause: 'The balance changed since the transaction was built (a payment arrived or left).',
    fix: rebuild,
  };
});

def('Account_delegate_precondition_unsatisfied', 'Delegate precondition not met', (ctx) => {
  const d = (ctx.account as any)?.delegate?.toBase58();
  return {
    summary: `${labelOf(ctx)} expected the delegate to be ${pre(ctx).delegate ?? '(any)'}, but it is ${d ?? 'not set'}.`,
    expected: pre(ctx).delegate ?? undefined,
    actual: d ?? 'no delegate',
    likelyCause: 'The account changed its delegation after you built the transaction.',
    fix: rebuild,
  };
});

def('Account_is_new_precondition_unsatisfied', 'Account existence precondition not met', (ctx) => {
  const wantNew = pre(ctx).isNew;
  return {
    summary: wantNew
      ? `${labelOf(ctx)} requires the account to be new, but it already exists on chain.`
      : `${labelOf(ctx)} requires the account to already exist, but it is not on chain.`,
    expected: wantNew ? 'account does not exist yet' : 'account exists',
    actual: ctx.account ? 'account exists' : 'account does not exist',
    likelyCause: wantNew ? 'The account was created (maybe by an earlier deploy) before your transaction ran.' : 'The account has not been created or funded yet.',
    fix: wantNew ? 'Drop the "new account" requirement (for example do not deploy again) or use a fresh key.' : 'Fund or deploy the account first.',
  };
});

// The ledger uses this one code both for a nonce precondition of an account update and for the fee payer's nonce.
def(
  'Account_nonce_precondition_unsatisfied',
  (ctx) => (ctx.accountUpdate === 'fee-payer' ? 'Fee payer nonce is wrong' : 'Nonce precondition not met'),
  (ctx) => {
    if (ctx.accountUpdate === 'fee-payer') {
      const c = ctx.checks.find((x) => x.kind === 'fee payer nonce');
      return {
        summary: `The fee payer ${shortKey(ctx.tx.feePayer.body.publicKey)} used nonce ${c?.expected ?? ctx.tx.feePayer.body.nonce}, but the account is at nonce ${c?.actual ?? 'another value'}.`,
        expected: c?.expected,
        actual: c?.actual,
        likelyCause: 'The nonce is stale (another transaction from this account was included) or too far ahead (earlier pending transactions are missing).',
        fix: "Rebuild and re-sign the transaction with the account's current nonce.",
      };
    }
    const c = check(ctx, 'account nonce precondition');
    return {
      summary: `${labelOf(ctx)} expected nonce ${c?.expected ?? range(pre(ctx).nonce)}, but the account will have nonce ${c?.actual ?? 'a different value'} at that point.`,
      expected: c?.expected,
      actual: c?.actual,
      likelyCause: 'Another transaction from this account was included after you built yours, so its nonce moved on.',
      fix: 'Rebuild and re-sign the transaction so it uses the current nonce.',
    };
  }
);

def('Account_proved_state_precondition_unsatisfied', 'Proved state precondition not met', (ctx) => {
  const c = check(ctx, 'proved state precondition');
  return {
    summary: `${labelOf(ctx)} expected provedState = ${c?.expected ?? String(pre(ctx).provedState)}, but the chain has ${c?.actual ?? 'the opposite'}.`,
    expected: c?.expected,
    actual: c?.actual,
    likelyCause: 'provedState is true only while every app state field was last written by a proof. A signed update to the state, or a proof that does not cover all fields, makes it false.',
    fix: 'Do not require provedState, or make sure the account state is rewritten by a proof that covers all fields.',
  };
});

def('Account_receipt_chain_hash_precondition_unsatisfied', 'Receipt chain hash precondition not met', (ctx) => {
  const c = check(ctx, 'receipt chain hash precondition');
  return {
    summary: `${labelOf(ctx)} expected a receipt chain hash that no longer matches the chain.`,
    expected: c?.expected,
    actual: c?.actual,
    likelyCause:
      'The account sent or authorized another transaction after you read its receipt chain hash. Also: the hash changes every time the account\'s nonce is incremented, so after an earlier update of the same account in this transaction a precondition on the old hash cannot hold.',
    fix: rebuild,
  };
});

def('Account_action_state_precondition_unsatisfied', 'Action state precondition not met', (ctx) => {
  const c = check(ctx, 'action state precondition');
  return {
    summary: `${labelOf(ctx)} expected an action state that is not among the last action states of the account.`,
    expected: c?.expected,
    actual: c?.actual,
    likelyCause: 'New actions were dispatched to this zkApp, or too many, so the state you read is no longer one of the 5 recent ones.',
    fix: 'Fetch the current action state and rebuild the transaction.',
  };
});

// ------------------------------------------------------------------------------------------------------
// Network preconditions
// ------------------------------------------------------------------------------------------------------

function networkViolations(ctx: ExplainContext): string[] {
  const n: any = ctx.au?.body?.preconditions?.network;
  const st: any = plain(ctx.network);
  if (!n) return [];
  const out: string[] = [];
  const rangeFields = ['blockchainLength', 'minWindowDensity', 'totalCurrency', 'globalSlotSinceGenesis'] as const;
  for (const f of rangeFields) if (n[f] && st[f] !== undefined && !inRange(BigInt(st[f]), n[f])) out.push(`${f}: needs ${range(n[f])}, chain has ${st[f]}`);
  if (n.snarkedLedgerHash && n.snarkedLedgerHash !== st.snarkedLedgerHash) out.push(`snarkedLedgerHash: needs ${n.snarkedLedgerHash}, chain has ${st.snarkedLedgerHash}`);
  for (const ep of ['stakingEpochData', 'nextEpochData'] as const) {
    const e = n[ep];
    const s = st[ep];
    if (!e || !s) continue;
    if (e.ledger?.hash && e.ledger.hash !== s.ledger?.hash) out.push(`${ep}.ledger.hash differs`);
    if (e.ledger?.totalCurrency && !inRange(BigInt(s.ledger.totalCurrency), e.ledger.totalCurrency)) out.push(`${ep}.ledger.totalCurrency: needs ${range(e.ledger.totalCurrency)}, chain has ${s.ledger.totalCurrency}`);
    for (const k of ['seed', 'startCheckpoint', 'lockCheckpoint'] as const) if (e[k] && e[k] !== s[k]) out.push(`${ep}.${k} differs`);
    if (e.epochLength && !inRange(BigInt(s.epochLength), e.epochLength)) out.push(`${ep}.epochLength: needs ${range(e.epochLength)}, chain has ${s.epochLength}`);
  }
  return out;
}

def('Protocol_state_precondition_unsatisfied', 'Network state precondition not met', (ctx) => {
  const v = networkViolations(ctx);
  return {
    summary: `${labelOf(ctx)} requires a network state the chain does not have${v.length ? ': ' + v.join('; ') : ''}.`,
    expected: v.map((x) => x.split(', chain has')[0]).join('; ') || undefined,
    actual: v.map((x) => x.split('chain has ')[1] ?? x).join('; ') || undefined,
    likelyCause: 'The block height, slot or epoch data moved past the window the transaction allows, or the window was set wrongly.',
    fix: 'Widen the window in the precondition (for example blockchainLength or globalSlotSinceGenesis range) and rebuild.',
  };
});

def('Valid_while_precondition_unsatisfied', 'validWhile precondition not met', (ctx) => {
  const r = ctx.au?.body?.preconditions?.validWhile;
  const slot = plain((ctx.network as any).globalSlotSinceGenesis);
  return {
    summary: `${labelOf(ctx)} is only valid while the global slot is ${range(r)}, but the chain is at slot ${slot}.`,
    expected: `global slot in ${range(r)}`,
    actual: `global slot ${slot}`,
    likelyCause: 'The transaction is too old (its validity window has passed) or is not valid yet.',
    fix: 'Rebuild the transaction with a validWhile window around the current slot.',
  };
});

// ------------------------------------------------------------------------------------------------------
// Permissions
// ------------------------------------------------------------------------------------------------------

function notPermitted(code: string, title: string, permission: string, what: string, extraFix = '') {
  def(code, title, (ctx) => {
    const perm = (ctx.account as any)?.permissions?.[permission];
    const need = perm ? authName(perm) : 'the default permission of a new account';
    const used = auAuthorization(ctx.au);
    const impossible = need === 'impossible';
    return {
      summary: `${labelOf(ctx)} ${what}, but the account's ${permission} permission requires ${need} and the update was authorized with ${used}.`,
      expected: `${permission}: ${need}`,
      actual: `authorized with ${used}`,
      likelyCause: impossible
        ? `${permission} was set to "impossible" (often at deploy time), so this can never be done on this account.`
        : 'The update is authorized differently from what the permission requires, or the permission changed after the transaction was built.',
      fix: impossible
        ? 'This account cannot do this anymore. Use a different account, or redeploy with a looser permission.'
        : perm
          ? `Authorize the update with ${need}${extraFix ? '. ' + extraFix : ''}.`
          : "Authorize the update the way the account's permission requires (signature, proof or none), or change that permission first if it still allows that.",
    };
  });
}
notPermitted('Update_not_permitted_app_state', 'Not allowed to edit app state', 'editState', 'edits the app state');
notPermitted('Update_not_permitted_access', 'Not allowed to access the account', 'access', 'touches the account');
notPermitted('Update_not_permitted_action_state', 'Not allowed to edit the action state', 'editActionState', 'dispatches actions');
notPermitted('Update_not_permitted_delegate', 'Not allowed to change the delegate', 'setDelegate', 'changes the delegate');
notPermitted('Update_not_permitted_nonce', 'Not allowed to increment the nonce', 'incrementNonce', 'increments the nonce');
notPermitted('Update_not_permitted_permissions', 'Not allowed to change permissions', 'setPermissions', 'changes the permissions');
notPermitted('Update_not_permitted_timing', 'Not allowed to change the timing', 'setTiming', 'changes the vesting schedule');
notPermitted('Update_not_permitted_token_symbol', 'Not allowed to change the token symbol', 'setTokenSymbol', 'changes the token symbol');
notPermitted('Update_not_permitted_verification_key', 'Not allowed to change the verification key', 'setVerificationKey', 'changes the verification key');
notPermitted('Update_not_permitted_voting_for', 'Not allowed to change votingFor', 'setVotingFor', 'changes votingFor');
notPermitted('Update_not_permitted_zkapp_uri', 'Not allowed to change the zkApp URI', 'setZkappUri', 'changes the zkApp URI');

def('Update_not_permitted_balance', 'Not allowed to change the balance', (ctx) => {
  const change = balanceChangeOf(ctx.au);
  const permission = change < 0n ? 'send' : 'receive';
  const perm = (ctx.account as any)?.permissions?.[permission];
  const need = perm ? authName(perm) : 'the default permission of a new account';
  const used = auAuthorization(ctx.au);
  return {
    summary: `${labelOf(ctx)} ${change < 0n ? 'sends' : 'receives'} ${mina((change < 0n ? -change : change).toString())}, but the account's ${permission} permission requires ${need} and the update was authorized with ${used}.`,
    expected: `${permission}: ${need}`,
    actual: `authorized with ${used}`,
    likelyCause: need === 'impossible' ? `${permission} is "impossible" on this account.` : 'The update is authorized differently from what the permission requires.',
    fix: need === 'impossible' ? 'This account cannot move funds this way. Use a different account.' : `Authorize the update with ${need}.`,
  };
});

// ------------------------------------------------------------------------------------------------------
// Balances, fees, accounts
// ------------------------------------------------------------------------------------------------------

def('Source_insufficient_balance', 'Insufficient balance', (ctx) => {
  const bal = ctx.account ? (ctx.account as any).balance.toString() : '0';
  const need = -balanceChangeOf(ctx.au);
  return {
    summary: `${labelOf(ctx)} sends ${mina(need.toString())}, but the account only holds ${mina(bal)}.`,
    expected: `balance >= ${mina(need.toString())}`,
    actual: mina(bal),
    likelyCause: 'The account is underfunded, or an earlier update in the transaction already spent from it.',
    fix: 'Fund the account or reduce the amount.',
  };
});

def('Source_minimum_balance_violation', 'Minimum balance violated', (ctx) => ({
  summary: `${labelOf(ctx)} would take a vesting (timed) account below its locked minimum balance.`,
  expected: 'balance stays above the currently locked amount',
  actual: ctx.account ? `balance ${mina((ctx.account as any).balance.toString())}` : 'account not found',
  likelyCause: 'Part of the balance is still locked by the vesting schedule.',
  fix: 'Send less, or wait until more of the balance has vested.',
}));

def('Amount_insufficient_to_create_account', 'Amount too small to create the account', (ctx) => ({
  summary: `${labelOf(ctx)} creates a new account but receives less than the 1 MINA account creation fee.`,
  expected: 'at least 1 MINA received by a new account',
  actual: mina(balanceChangeOf(ctx.au).toString()),
  likelyCause: 'Sending a small amount to an address that does not exist yet.',
  fix: 'Send at least 1 MINA (plus what the account should keep), or let a funded account pay the fee with AccountUpdate.fundNewAccount.',
}));

def('Cannot_pay_creation_fee_in_token', 'Creation fee cannot be paid in a custom token', (ctx) => ({
  summary: `${labelOf(ctx)} would create an account for a custom token, but the creation fee cannot be paid in that token.`,
  likelyCause: 'The fee for the new token account was not covered in MINA.',
  fix: 'Add AccountUpdate.fundNewAccount(feePayer) in the transaction so a MINA account pays the creation fee.',
}));

def('Receiver_already_exists', 'Account already exists', (ctx) => ({
  summary: `${labelOf(ctx)} tries to create an account that already exists on chain.`,
  likelyCause: 'The transaction pays an account creation fee for an account that is already there (for example deploying twice).',
  fix: 'Remove AccountUpdate.fundNewAccount for this account, or use a fresh key.',
}));

def('Receiver_not_present', 'Receiver account not found', (ctx) => ({
  summary: `${labelOf(ctx)} sends to an account that does not exist.`,
  likelyCause: 'The receiving account has not been created.',
  fix: 'Create the account in the same transaction (fundNewAccount) or fund it first.',
}));

def('Source_not_present', 'Source account not found', (ctx) => ({
  summary: `${labelOf(ctx)} spends from an account that does not exist on chain.`,
  likelyCause: 'The account has never been funded, or the address is wrong.',
  fix: 'Check the address and fund the account first.',
}));

def('Zkapp_account_not_present', 'zkApp account not found', (ctx) => ({
  summary: `${labelOf(ctx)} uses a proof, but there is no zkApp account at that address.`,
  likelyCause: 'The contract was never deployed there, or the address is wrong.',
  fix: 'Deploy the zkApp first and check the address.',
}));

def('Signed_command_on_zkapp_account', 'Signed payment from a zkApp account', (ctx) => ({
  summary: `${labelOf(ctx)} is a zkApp account but is used as the source of a regular (signed) command.`,
  likelyCause: 'A zkApp account cannot send with a legacy payment command.',
  fix: 'Use an account update authorized for this zkApp account instead.',
}));

def('Unexpected_verification_key_hash', 'Verification key does not match', (ctx) => {
  const want: string | undefined = ctx.au?.body?.authorizationKind?.verificationKeyHash;
  const have: string | undefined = zk(ctx)?.verificationKey?.hash?.toString();
  return {
    summary: `${labelOf(ctx)} was proved against a different verification key than the one stored on the account.`,
    expected: want ? `verification key hash ${want}` : undefined,
    actual: have ? `verification key hash ${have}` : 'no verification key on the account',
    likelyCause: 'The contract was recompiled or redeployed, so the account still holds an older key than your proof.',
    fix: 'Rebuild the transaction with the same compiled contract that is deployed, or redeploy / update the verification key.',
  };
});

def('Token_owner_not_caller', 'Token owner did not authorize', (ctx) => ({
  summary: `${labelOf(ctx)} uses a custom token, but the token owner is not the caller of this account update.`,
  likelyCause: 'Account updates of a token must be children of an account update by the token owner.',
  fix: 'Put the update under the token owner account update (approve it from the owner).',
}));

// ------------------------------------------------------------------------------------------------------
// Fees, arithmetic, replay
// ------------------------------------------------------------------------------------------------------

function netBalance(ctx: ExplainContext): bigint {
  return ctx.tx.accountUpdates
    .filter((au: any) => au.body.tokenId === DEFAULT_TOKEN_ID)
    .reduce((s: bigint, au: any) => s + balanceChangeOf(au), 0n);
}

def('Invalid_fee_excess', 'Balance changes do not add up', (ctx) => {
  const net = netBalance(ctx);
  // every account the transaction creates costs a 1 MINA creation fee that some account update must pay
  const existing = ctx.existing ?? new Set<string>();
  const created = new Set(
    ctx.tx.accountUpdates
      .filter((au: any) => au.body.tokenId === DEFAULT_TOKEN_ID && !existing.has(`${au.body.publicKey}:${au.body.tokenId}`))
      .map((au: any) => au.body.publicKey)
  ).size;
  const want = -BigInt(created) * 1_000_000_000n;
  const unpaidFee = created > 0 && net > want;
  return {
    summary: unpaidFee
      ? `The transaction creates ${created} new account(s), which costs ${mina((BigInt(created) * 1_000_000_000n).toString())} in creation fees, but no account update pays it (the balance changes add up to ${mina(net.toString())}, they must add up to ${mina(want.toString())}).`
      : `The balance changes of the account updates add up to ${mina(net.toString())}, but they must add up to ${mina(want.toString())}${created ? ` (the creation fee for ${created} new account(s))` : ''}. Money must not be created or destroyed.`,
    expected: `sum of balance changes = ${mina(want.toString())}`,
    actual: `sum = ${mina(net.toString())}`,
    likelyCause: unpaidFee
      ? 'A payment goes to an address that does not exist yet and the account creation fee was not funded.'
      : net < want
        ? 'A send has no matching receive.'
        : 'A receive has no matching send.',
    fix: unpaidFee
      ? 'Add AccountUpdate.fundNewAccount(feePayer) before the payment so the fee payer covers the creation fee.'
      : 'Add the missing counter-update so the balance changes cancel out.',
  };
});
def('Fee_payer_must_be_signed', 'Fee payer must be signed', () => ({
  summary: 'The fee payer is not authorized by a signature.',
  likelyCause: 'The fee payer must always sign.',
  fix: 'Sign the transaction with the fee payer key.',
}));
def('Fee_payer_nonce_must_increase', 'Fee payer nonce must increase', (ctx) => {
  const c = ctx.checks.find((x) => x.kind === 'fee payer nonce');
  return {
    summary: 'The fee payer account update must increase the nonce.',
    expected: c?.expected,
    actual: c?.actual,
    likelyCause: 'The fee payer was built without incrementing its nonce.',
    fix: 'Rebuild the transaction with Mina.transaction({ sender, fee }, ...).',
  };
});
def('Incorrect_nonce', 'Wrong nonce', (ctx) => {
  const c = ctx.checks.find((x) => x.kind === 'fee payer nonce');
  return {
    summary: `The fee payer ${shortKey(ctx.tx.feePayer.body.publicKey)} used nonce ${c?.expected ?? ctx.tx.feePayer.body.nonce}, but the account is at nonce ${c?.actual ?? 'another value'}.`,
    expected: c?.expected,
    actual: c?.actual,
    likelyCause: 'The nonce is stale (another transaction from this account was included) or too far ahead (earlier pending transactions are missing).',
    fix: 'Rebuild and re-sign the transaction with the account\'s current nonce.',
  };
});
def('Fee_payer_not_found', 'Fee payer account not found', (ctx) => ({
  summary: `The fee payer ${ctx.tx.feePayer.body.publicKey} does not exist on this network.`,
  expected: 'a funded account on chain',
  actual: 'account not found',
  likelyCause: 'The account was never funded on this network, or you are on the wrong network (devnet vs mainnet).',
  fix: 'Fund the fee payer on this network or check the network option.',
}));
def('Fee_below_pool_minimum', 'Fee below the pool minimum', (ctx) => {
  const fee = BigInt(ctx.tx.feePayer.body.fee);
  return {
    summary: `The fee is ${mina(fee.toString())}, below the ${mina(MIN_POOL_FEE.toString())} a node's transaction pool accepts. The node refuses it on submission ("Insufficient fee"), so it never reaches a block.`,
    expected: `fee >= ${mina(MIN_POOL_FEE.toString())}`,
    actual: mina(fee.toString()),
    likelyCause: 'The fee was set to a tiny or zero value (nanomina instead of MINA, or no fee set).',
    fix: 'Rebuild the transaction with a higher fee. Wallets default to 0.1 MINA.',
  };
});
def('Overflow', 'Arithmetic overflow (usually: not enough balance)', (ctx) => {
  // The ledger reports "balance too low" for zkApp account updates and fees as Overflow.
  const bal = ctx.account ? BigInt((ctx.account as any).balance.toString()) : 0n;
  if (ctx.accountUpdate === 'fee-payer') {
    const fee = BigInt(ctx.tx.feePayer.body.fee);
    if (fee > bal) {
      return {
        summary: `The fee payer must pay a fee of ${mina(fee.toString())} but only holds ${mina(bal.toString())}. (The ledger reports this as Overflow.)`,
        expected: `balance >= ${mina(fee.toString())}`,
        actual: mina(bal.toString()),
        likelyCause: 'The fee payer account is underfunded.',
        fix: 'Fund the fee payer or lower the fee.',
      };
    }
  } else if (ctx.au) {
    const change = balanceChangeOf(ctx.au);
    if (change < 0n && -change > bal) {
      return {
        summary: `${labelOf(ctx)} sends ${mina((-change).toString())}, but the account only holds ${mina(bal.toString())}. (The ledger reports this as Overflow.)`,
        expected: `balance >= ${mina((-change).toString())}`,
        actual: mina(bal.toString()),
        likelyCause: 'The account is underfunded, or an earlier update in the transaction already spent from it.',
        fix: 'Fund the account or reduce the amount.',
      };
    }
  }
  return {
    summary: 'An amount overflowed while the transaction was applied.',
    likelyCause: 'A balance, fee or amount is too large for its type, or an account would go below zero.',
    fix: 'Check the amounts and balance changes in the transaction.',
  };
});
def('Global_excess_overflow', 'Global fee excess overflow', () => ({
  summary: 'The total fee excess of the transaction overflowed.',
  likelyCause: 'Amounts or fees are unrealistically large.',
  fix: 'Check fees and balance changes.',
}));
def('Local_excess_overflow', 'Local fee excess overflow', () => ({
  summary: 'The fee excess inside one group of account updates overflowed.',
  likelyCause: 'Amounts or fees are unrealistically large.',
  fix: 'Check fees and balance changes.',
}));
def('Global_supply_increase_overflow', 'Global supply increase overflow', () => ({
  summary: 'The total supply increase of the transaction overflowed.',
  likelyCause: 'Mint amounts are unrealistically large.',
  fix: 'Check mint amounts.',
}));
def('Local_supply_increase_overflow', 'Local supply increase overflow', () => ({
  summary: 'The supply increase inside one group of account updates overflowed.',
  likelyCause: 'Mint amounts are unrealistically large.',
  fix: 'Check mint amounts.',
}));
def('Zkapp_command_replay_check_failed', 'Replay protection failed', (ctx) => ({
  summary: `${labelOf(ctx)} is signed but is not protected against replay.`,
  likelyCause: 'A signed account update must either increment the nonce or use the full commitment (with a nonce precondition).',
  fix: 'Use AccountUpdate.createSigned (full commitment) or set incrementNonce on the update.',
}));
def('Invalid_argument', 'Invalid argument', () => ({
  summary: 'The ledger rejected an argument of the transaction as invalid.',
  likelyCause: 'A field of the account update has a value the protocol does not accept.',
  fix: 'Check the transaction JSON for out-of-range values; the raw ledger message is in the full output.',
}));
def('Cancelled', 'Cancelled', () => ({
  summary: 'This account update did not run because another account update in the same transaction failed.',
  likelyCause: 'A transaction is all or nothing. The real cause is the other failure.',
  fix: 'Fix the failure this one is grouped under.',
}));

// ------------------------------------------------------------------------------------------------------

export function getExplainer(code: string): Explainer | undefined {
  return registry.get(code);
}

export function registeredCodes(): string[] {
  return [...registry.keys()];
}

export function unknownCodeExplanation(code: string): { title: string; explanation: Explanation } {
  return {
    title: code.replace(/_/g, ' '),
    explanation: {
      summary: `The ledger reported "${code}", which premortem has no explanation for yet.`,
      likelyCause: 'This is a failure code that is newer than this version of premortem, or not in the documented list.',
      fix: `Look the code up in the Mina protocol source (transaction_status.ml) or open an issue with the transaction attached. Known codes: ${ALL_CODES.length}.`,
    },
  };
}
