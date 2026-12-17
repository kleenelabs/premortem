import type { SimulationResult } from '@premortem/core';

const ref = (r: number | 'fee-payer') => (r === 'fee-payer' ? 'fee payer' : `AU #${r}`);

/**
 * A readable report of a simulation for a model (and the person reading along). It always carries what was
 * assumed and changed, and says plainly when there is no verdict. Markdown, no colors.
 */
export function formatReport(r: SimulationResult): string {
  const L: string[] = [];
  const where = r.transaction ? ` · transaction ${r.transaction.hash} ${r.transaction.where === 'pool' ? '(pending in the node pool)' : `(in block ${r.transaction.block})`}` : '';
  if (r.status === 'success') {
    L.push('# SUCCESS: this transaction would be applied on the current chain state.');
    L.push('Proofs and signatures are NOT verified (see Assumptions).');
  } else if (r.status === 'failed') {
    L.push(`# FAILED: this transaction would be rejected (${r.failures.length} problem${r.failures.length === 1 ? '' : 's'}).`);
  } else {
    L.push('# NO VERDICT: premortem cannot judge this transaction. This is NOT a success.');
  }
  L.push(`${r.meta.source} · block ${r.meta.blockchainLength} · slot ${r.meta.globalSlotSinceGenesis} · ${r.meta.durationMs} ms${where}`, '');

  for (const f of r.failures) {
    L.push(`## ${f.code}${f.origin === 'preflight' ? " (found by premortem's own check, not the ledger)" : ''}`);
    L.push(`${f.title} · ${ref(f.accountUpdate)}`);
    L.push(f.explanation.summary);
    if (f.explanation.expected) L.push(`- expected: ${f.explanation.expected}`);
    if (f.explanation.actual) L.push(`- actual: ${f.explanation.actual}`);
    L.push(`- likely cause: ${f.explanation.likelyCause}`);
    L.push(`- fix: ${f.explanation.fix}`);
    if (f.cancelledAccountUpdates.length) L.push(`- also cancelled (only because of this): ${f.cancelledAccountUpdates.map((i) => `AU #${i}`).join(', ')}`);
    L.push('');
  }

  L.push('## Account updates');
  L.push(`- fee payer ${r.feePayer.publicKey}: fee ${r.feePayer.fee} nanomina, nonce ${r.feePayer.nonce}`);
  for (const a of r.accountUpdates) L.push(`- AU #${a.index} ${a.publicKey} · ${a.authorization} · ${a.balanceChange} · ${a.status}`);
  L.push('');

  if (r.diff.length) {
    L.push('## What would change');
    for (const d of r.diff) {
      L.push(`- ${d.publicKey}${d.created ? ' (created)' : ''}${d.tokenId.startsWith('wSHV') ? '' : ` [token ${d.tokenId}]`}`);
      for (const c of d.changes.filter((x) => !/txnVersion$/.test(x.field)).slice(0, 12)) L.push(`    ${c.field}: ${c.before ?? '(none)'} -> ${c.after ?? '(none)'}`);
    }
    L.push('');
  }

  if (r.normalizations.length) {
    L.push('## Changed on the ledger copy (nothing is hidden)');
    for (const n of r.normalizations) L.push(`- ${n.accountUpdate === undefined ? '' : `${ref(n.accountUpdate)}: `}${n.description} [${n.checkedIn === 'pre-flight' ? 'checked in pre-flight' : 'not checked'}]`);
    L.push('');
  }
  L.push('## Assumptions', ...r.assumptions.map((a) => `- ${a}`));
  if (r.limitations.length) L.push('', '## Limitations (the result may be incomplete)', ...r.limitations.map((l) => `- ${l}`));
  return L.join('\n') + '\n';
}
