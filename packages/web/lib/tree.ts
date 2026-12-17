import type { Failure, SimulationResult } from '@premortem/core';
import { describeAccountUpdate, DetailGroup } from './account-update';
import { tokenLabel } from './format';

export type RowStatus = 'ok' | 'failed' | 'cancelled' | 'not run';

export interface TreeRow {
  /** DOM id suffix: `fee` or the account update index. */
  id: string;
  index: number | 'fee-payer';
  depth: number;
  publicKey: string;
  token: string;
  authorization: 'signature' | 'proof' | 'none';
  /** `-1 MINA`, `+1 MINA`, `0 MINA`; for the fee payer: `fee 0.1 MINA` */
  balance: string;
  status: RowStatus;
  kids: number;
  link?: { kind: 'cause'; failure: number; label: string } | { kind: 'due'; to: number | 'fee-payer'; label: string };
  detail: DetailGroup[];
  /** fee payer row only */
  nonce?: string;
}

const signed = (s: string) => (s.startsWith('-') || s.startsWith('0 ') || s === '0 MINA' ? s : `+${s}`);

export const rowDomId = (index: number | 'fee-payer') => (index === 'fee-payer' ? 'au-fee' : `au-${index}`);

/**
 * Joins the simulation result with the submitted transaction (which has callDepth and the details).
 * A row counts as failed when a failure points at it, whoever found the failure (the ledger or pre-flight).
 */
export function buildRows(result: SimulationResult, tx: any): { feePayer: TreeRow; rows: TreeRow[] } {
  const failures = result.failures;
  const failedAt = (ref: number | 'fee-payer') => failures.findIndex((f) => f.accountUpdate === ref);
  const unsupported = result.status === 'unsupported';

  const fpFail = failedAt('fee-payer');
  const feePayer: TreeRow = {
    id: 'fee',
    index: 'fee-payer',
    depth: 0,
    publicKey: result.feePayer.publicKey,
    token: 'MINA',
    authorization: 'signature',
    balance: `fee ${formatFee(result.feePayer.fee)}`,
    status: unsupported ? 'not run' : fpFail >= 0 ? 'failed' : 'ok',
    kids: 0,
    link: fpFail >= 0 ? { kind: 'cause', failure: fpFail, label: 'see cause' } : undefined,
    detail: [],
    nonce: result.feePayer.nonce,
  };

  const rows: TreeRow[] = result.accountUpdates.map((a, i) => {
    const failure = failedAt(i);
    const cancelledBy = failures.findIndex((f) => f.cancelledAccountUpdates.includes(i));
    let status: RowStatus = a.status === 'not-run' ? 'not run' : a.status;
    if (failure >= 0) status = 'failed';
    else if (status === 'failed') status = 'ok';
    let link: TreeRow['link'];
    if (status === 'failed') link = { kind: 'cause', failure, label: 'see cause' };
    else if (status === 'cancelled' && cancelledBy >= 0) {
      const to = failures[cancelledBy]!.accountUpdate;
      link = { kind: 'due', to, label: to === 'fee-payer' ? 'due to fee payer' : `due to #${to}` };
    }
    return {
      id: String(i),
      index: i,
      depth: Number(tx?.accountUpdates?.[i]?.body?.callDepth ?? 0) || 0,
      publicKey: a.publicKey,
      token: tokenLabel(a.tokenId),
      authorization: a.authorization,
      balance: signed(a.balanceChange),
      status,
      kids: 0,
      link,
      detail: describeAccountUpdate(tx?.accountUpdates?.[i]),
    };
  });
  rows.forEach((r, n) => {
    let k = 0;
    for (let q = n + 1; q < rows.length && rows[q]!.depth > r.depth; q++) k++;
    r.kids = k;
  });
  return { feePayer, rows };
}

function formatFee(nano: string): string {
  const n = BigInt(nano);
  const frac = (n % 1_000_000_000n).toString().padStart(9, '0').replace(/0+$/, '');
  return `${n / 1_000_000_000n}${frac ? '.' + frac : ''} MINA`;
}

/** Rows that are not hidden inside a folded subtree. */
export function visibleRows(rows: TreeRow[], folded: ReadonlySet<number>): TreeRow[] {
  const out: TreeRow[] = [];
  let hiddenBelow = -1;
  for (const r of rows) {
    const i = r.index as number;
    if (hiddenBelow >= 0 && r.depth > hiddenBelow) continue;
    hiddenBelow = -1;
    out.push(r);
    if (folded.has(i)) hiddenBelow = r.depth;
  }
  return out;
}

/** Indices of the rows that must be unfolded for `target` to be visible. */
export function ancestorsOf(rows: TreeRow[], target: number): number[] {
  const at = rows.findIndex((r) => r.index === target);
  if (at < 0) return [];
  const out: number[] = [];
  let depth = rows[at]!.depth;
  for (let q = at - 1; q >= 0 && depth > 0; q--) {
    if (rows[q]!.depth < depth) {
      out.push(rows[q]!.index as number);
      depth = rows[q]!.depth;
    }
  }
  return out;
}

export function failureTarget(f: Failure): number | 'fee-payer' {
  return f.accountUpdate;
}
