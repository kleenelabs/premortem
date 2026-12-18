import type { RawFailure } from '../failures.js';
import type { Failure } from '../types.js';
import { ExplainContext } from './helpers.js';
import { getExplainer, unknownCodeExplanation } from './explainers.js';
import { ALL_CODES } from './codes.js';
import { MEANINGS } from './meanings.js';

export { ALL_CODES, PRD_CODES, EXTRA_CODES, PREFLIGHT_ONLY_CODES } from './codes.js';
export { registeredCodes } from './explainers.js';
export type { ExplainContext } from './helpers.js';

/** F5: raw failure -> explained failure. Never throws; unknown codes get an honest fallback. */
export function explainFailure(raw: RawFailure, ctx: Omit<ExplainContext, 'code' | 'detail' | 'accountUpdate'>): Failure {
  const full: ExplainContext = { ...ctx, code: raw.code, detail: raw.detail, accountUpdate: raw.accountUpdate };
  const explainer = getExplainer(raw.code);
  let title: string = raw.code.replace(/_/g, ' ');
  let explanation;
  if (explainer) {
    try {
      title = typeof explainer.title === 'function' ? explainer.title(full) : explainer.title;
      explanation = explainer.explain(full);
    } catch (e) {
      explanation = {
        summary: `${raw.code} (the detailed explanation could not be built: ${(e as Error).message}).`,
        likelyCause: 'Unexpected transaction shape.',
        fix: 'Check the transaction JSON.',
      };
    }
  } else {
    ({ title, explanation } = unknownCodeExplanation(raw.code));
  }
  const au = ctx.au?.body;
  return {
    code: raw.code,
    title,
    accountUpdate: raw.accountUpdate,
    account: au ? { publicKey: au.publicKey, tokenId: au.tokenId } : raw.accountUpdate === 'fee-payer' ? { publicKey: ctx.tx.feePayer.body.publicKey, tokenId: 'default' } : undefined,
    detail: raw.detail,
    origin: raw.origin,
    explanation,
    cancelledAccountUpdates: [],
  };
}

export interface CodeDescription {
  /** the canonical spelling, or what was given when the code is unknown */
  code: string;
  known: boolean;
  title: string;
  meaning: string;
  likelyCause: string;
  fix: string;
  /** codes with a similar name, when the given one is unknown */
  suggestions: string[];
}

const canon = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');

/**
 * The chain spells the app state precondition failure with the field index (`Account_app_state_3_precondition_unsatisfied`).
 * The ledger code that o1js runs, and premortem, use one code and carry the index as detail. This maps the chain's
 * spelling to ours; every other code is returned unchanged.
 */
export function canonicalCode(code: string): { code: string; index?: number } {
  const m = /^Account_app_state_(\d+)_precondition_unsatisfied$/i.exec(code.trim());
  return m ? { code: 'Account_app_state_precondition_unsatisfied', index: Number(m[1]) } : { code: code.trim() };
}

/**
 * What a failure code means, without a transaction: for a code copied from a node, an explorer or a log.
 * Accepts any capitalisation and `-` or spaces for `_`, and ignores a trailing detail such as `(0)`.
 */
export function describeCode(input: string): CodeDescription {
  const { code: given, index: fieldIndex } = canonicalCode(input.replace(/[([{].*$/, ''));
  const wanted = canon(given);
  const code = ALL_CODES.find((c) => canon(c) === wanted);
  if (!code) {
    const words = wanted.split('_').filter((w) => w.length > 2);
    const suggestions = ALL_CODES.filter((c) => words.some((w) => canon(c).includes(w))).slice(0, 6);
    const u = unknownCodeExplanation(input.trim());
    return { code: input.trim(), known: false, title: u.title, meaning: u.explanation.summary, likelyCause: u.explanation.likelyCause, fix: u.explanation.fix, suggestions };
  }
  const explainer = getExplainer(code)!;
  // the explainers need a transaction for their wording; the context-free fields come from a bare context
  const bare: ExplainContext = { code, accountUpdate: 0, tx: { feePayer: { body: { publicKey: 'B62q…', fee: '0', nonce: '0', validUntil: null }, authorization: null }, accountUpdates: [], memo: '' }, network: {} as never, checks: [] };
  let title = code.replace(/_/g, ' ');
  let likelyCause = '';
  let fix = '';
  try {
    title = typeof explainer.title === 'function' ? explainer.title(bare) : explainer.title;
    const e = explainer.explain(bare);
    likelyCause = e.likelyCause;
    fix = e.fix;
  } catch {
    /* keep the meaning only */
  }
  // wording that depends on the transaction in the explainers is stated generally here
  if (code === 'Invalid_fee_excess') {
    likelyCause = 'A send has no matching receive, a receive has no matching send, or the transaction creates a new account and nobody pays its 1 MINA creation fee.';
    fix = 'Make the balance changes cancel out, and use AccountUpdate.fundNewAccount(feePayer) for every account the transaction creates.';
  }
  const meaning = (MEANINGS[code] ?? title) + (fieldIndex !== undefined ? ` The chain reported it for app state field ${fieldIndex}.` : '');
  return { code, known: true, title, meaning, likelyCause, fix, suggestions: [] };
}
