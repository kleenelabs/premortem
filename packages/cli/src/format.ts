import { formatMina, shortKey } from '@premortem/core';
import type { AccountDiff, AccountUpdateRef, Failure, SimulationResult } from '@premortem/core';
import { Palette } from './ansi.js';

export interface FormatOptions {
  verbose: boolean;
}

const ref = (r: AccountUpdateRef) => (r === 'fee-payer' ? 'fee payer' : `AU #${r}`);

function wrap(text: string, indent: string, width = 96): string {
  return wrapHang(text, indent, indent, width);
}

/** Word wrap with a different prefix for the first line (e.g. a bullet) and the rest. */
function wrapHang(text: string, first: string, rest: string, width = 96): string {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let cur = '';
  let prefix = first;
  for (const w of words) {
    if (cur && (prefix + cur + ' ' + w).length > width) {
      lines.push(prefix + cur);
      prefix = rest;
      cur = w;
    } else {
      cur = cur ? cur + ' ' + w : w;
    }
  }
  if (cur) lines.push(prefix + cur);
  return lines.join('\n');
}

const bullet = (text: string) => wrapHang(text, '  · ', '    ');

function field(c: Palette, label: string, value: string | undefined): string[] {
  if (!value) return [];
  return [`  ${c.dim(label.padEnd(12))}${value}`];
}

function failureBlock(f: Failure, c: Palette): string[] {
  const out: string[] = [];
  out.push(`${c.red(c.bold('✗'))} ${c.bold(f.code)}${f.origin === 'preflight' ? c.dim('  (found by premortem\'s own check, not the ledger)') : ''}`);
  out.push(wrap(f.explanation.summary, '  '));
  out.push('');
  out.push(...field(c, 'expected', f.explanation.expected));
  out.push(...field(c, 'actual', f.explanation.actual));
  out.push(`  ${c.dim('likely cause')}`);
  out.push(wrap(f.explanation.likelyCause, '    '));
  out.push(`  ${c.dim('fix')}`);
  out.push(wrap(f.explanation.fix, '    '));
  if (f.cancelledAccountUpdates.length > 0) {
    out.push(`  ${c.dim('also cancelled')}  ${f.cancelledAccountUpdates.map((i) => `AU #${i}`).join(', ')} ${c.dim('(they only failed because of this one)')}`);
  }
  return out;
}

/** Protocol version stamps the ledger may bump on its own; not something the user's transaction wrote. */
const isInternalField = (f: string) => /^permissions\..*\.txnVersion$/.test(f);

function diffBlock(d: AccountDiff, c: Palette, verbose: boolean): string[] {
  const head = `${d.created ? c.green('+ created') : c.cyan('~ changed')}  ${shortKey(d.publicKey)}`;
  const out = [`  ${head}`];
  const internal = verbose ? [] : d.changes.filter((ch) => isInternalField(ch.field));
  const shown = verbose ? d.changes : d.changes.filter((ch) => !isInternalField(ch.field));
  const limit = verbose ? Infinity : 8;
  shown.slice(0, limit).forEach((ch) => {
    const fmt = (v: string | undefined) => (v === undefined ? c.dim('(none)') : v);
    const money = ch.field === 'balance';
    const show = (v: string | undefined) => (money && v !== undefined ? formatMina(v) : fmt(v));
    out.push(`      ${ch.field.padEnd(26)} ${show(ch.before)} ${c.dim('→')} ${show(ch.after)}`);
  });
  if (shown.length > limit) out.push(c.dim(`      … ${shown.length - limit} more (use --verbose)`));
  if (internal.length) out.push(c.dim(`      (${internal.length} internal protocol version field${internal.length === 1 ? '' : 's'} also changed, use --verbose)`));
  return out;
}

/** Human-readable report. Everything the simulation changed or assumed is listed: nothing is hidden. */
export function formatHuman(r: SimulationResult, c: Palette, opts: FormatOptions): string {
  const L: string[] = [];
  if (r.transaction) {
    const t = r.transaction;
    L.push(c.dim(`transaction ${t.hash} · ${t.where === 'pool' ? 'pending in the node pool' : `in block ${t.block}`}`));
  }
  L.push(c.dim(`premortem · ${r.meta.source} · block ${r.meta.blockchainLength} · slot ${r.meta.globalSlotSinceGenesis} · ${r.meta.durationMs} ms`));
  L.push('');

  if (r.status === 'success') {
    L.push(`${c.green(c.bold('✓ SUCCESS'))}  This transaction would be applied on the current chain state.`);
    L.push(c.dim('  Proofs and signatures are not verified, see "Assumptions" below.'));
  } else if (r.status === 'failed') {
    const n = r.failures.length;
    L.push(`${c.red(c.bold('✗ FAILED'))}  This transaction would be rejected (${n} problem${n === 1 ? '' : 's'}).`);
  } else {
    L.push(`${c.yellow(c.bold('? NO VERDICT'))}  premortem cannot judge this transaction. This is not a success.`);
  }
  L.push('');

  r.failures.forEach((f, i) => {
    if (i > 0) L.push('');
    L.push(...failureBlock(f, c));
  });
  if (r.failures.length) L.push('');

  L.push(c.bold('Account updates'));
  L.push(`  ${c.dim('fee payer'.padEnd(10))} ${shortKey(r.feePayer.publicKey)}  fee ${formatMina(r.feePayer.fee)}  nonce ${r.feePayer.nonce}`);
  for (const a of r.accountUpdates) {
    const mark = { ok: c.green('ok'), failed: c.red('failed'), cancelled: c.yellow('cancelled'), 'not-run': c.dim('not run') }[a.status];
    const custom = a.tokenId.startsWith('wSHV2S4q') ? '' : c.dim(' custom token');
    L.push(`  ${c.dim(('AU #' + a.index).padEnd(10))} ${shortKey(a.publicKey)}  ${a.authorization.padEnd(9)} ${a.balanceChange.padStart(14)}  ${mark}${custom}`);
  }
  if (r.status === 'failed' && r.failures.every((f) => f.origin === 'preflight') && r.accountUpdates.some((a) => a.status === 'ok')) {
    L.push(c.dim("  ok = the ledger accepted this account update; the problem above was found by premortem's own check."));
  }
  L.push('');

  if (r.diff.length) {
    L.push(c.bold('What would change'));
    for (const d of r.diff) L.push(...diffBlock(d, c, opts.verbose));
    L.push('');
  }

  if (r.normalizations.length) {
    L.push(c.bold('Changed on the ledger copy') + c.dim('  (nothing is hidden)'));
    for (const n of r.normalizations) {
      const where = n.accountUpdate === undefined ? '' : `${ref(n.accountUpdate)}: `;
      const tag = n.checkedIn === 'pre-flight' ? c.green('[checked in pre-flight]') : c.yellow('[not checked]');
      L.push(bullet(`${where}${n.description} ${tag}`));
      if (opts.verbose && n.before !== undefined) L.push(c.dim(`      before ${n.before}   after ${n.after ?? ''}`));
    }
    L.push('');
  }

  if (opts.verbose && r.preflight.length) {
    L.push(c.bold('Pre-flight checks'));
    for (const p of r.preflight) {
      L.push(`  ${p.passed ? c.green('pass') : c.red('FAIL')}  ${ref(p.accountUpdate)}  ${p.kind}  expected ${p.expected}  actual ${p.actual}`);
    }
    L.push('');
  }

  L.push(c.bold('Assumptions'));
  for (const a of r.assumptions) L.push(bullet(a));
  if (r.limitations.length) {
    L.push('');
    L.push(c.yellow(c.bold('Limitations')) + c.dim('  (the result may be incomplete)'));
    for (const l of r.limitations) L.push(bullet(l));
  }
  return L.join('\n') + '\n';
}
