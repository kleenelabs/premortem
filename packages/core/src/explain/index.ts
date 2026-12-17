import type { RawFailure } from '../failures.js';
import type { Failure } from '../types.js';
import { ExplainContext } from './helpers.js';
import { getExplainer, unknownCodeExplanation } from './explainers.js';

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
