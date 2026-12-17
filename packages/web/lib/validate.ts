import { looksLikeHash } from './hash';

export type InputState = 'empty' | 'valid' | 'hash' | 'bad' | 'not-zkapp';

export interface InputCheck {
  state: InputState;
  /** Shown under the input, always says what was detected. */
  message: string;
  accountUpdates?: number;
}

/** What the input field is: nothing, not JSON, JSON that is not a zkApp tx, or a zkApp tx. */
export function validateTx(text: string): InputCheck {
  if (!text.trim()) return { state: 'empty', message: 'Waiting for a transaction.' };
  if (looksLikeHash(text)) {
    return { state: 'hash', message: 'Transaction hash: it will be looked up on the selected network (pending pool, then the blocks the node still holds, about 14 hours).' };
  }
  let j: unknown;
  try {
    j = JSON.parse(text);
  } catch (e) {
    return { state: 'bad', message: `Not valid JSON: ${(e as Error).message}` };
  }
  const o = j as { feePayer?: unknown; accountUpdates?: unknown } | null;
  const missing: string[] = [];
  if (!o || typeof o !== 'object' || !o.feePayer) missing.push('feePayer');
  if (!o || typeof o !== 'object' || !Array.isArray(o.accountUpdates)) missing.push('accountUpdates');
  if (missing.length) {
    return { state: 'not-zkapp', message: `Valid JSON, but not a zkApp transaction: missing ${missing.join(' and ')}. Paste the output of tx.toJSON().` };
  }
  const n = (o!.accountUpdates as unknown[]).length;
  return { state: 'valid', message: `zkApp transaction · fee payer + ${n} account update(s)`, accountUpdates: n };
}
