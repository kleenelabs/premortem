'use client';
import type { Failure, SimulationResult } from '@premortem/core';
import { useEffect, useMemo, useRef, useState } from 'react';
import { formatMina, networkName, Network, tokenLabel } from '../lib/format';
import { snippetFor } from '../lib/snippet';
import { isShortValue, splitSummary, splitValue } from '../lib/summary';
import { buildTrace, Verdict } from '../lib/trace';
import { rowDomId, TreeRow } from '../lib/tree';
import type { ResultState } from './useResultState';
import { AuthChip, Icon, ICON, KeyChip, StatusChip, useCopy } from './ui';

const TONE = {
  failed: { color: 'var(--fail)', bg: 'var(--sunken)', line: 'var(--border)' },
  success: { color: 'var(--ok)', bg: 'var(--ok-soft)', line: 'var(--ok-line)' },
  unsupported: { color: 'var(--warn)', bg: 'var(--warn-soft)', line: 'var(--warn-line)' },
} as const;

const TRACE_COLOR = { accent: 'var(--accent)', ok: 'var(--ok)', warn: 'var(--warn)' } as const;
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

// ---------------------------------------------------------------------------------------------------
// Verdict banner with the ECG trace
// ---------------------------------------------------------------------------------------------------

function VerdictBanner({ result, network, s }: { result: SimulationResult; network: Network; s: ResultState }) {
  const heading = useRef<HTMLHeadingElement>(null);
  // after a run finishes, move focus to the verdict so screen readers announce it
  useEffect(() => heading.current?.focus(), []);

  const verdict = result.status as Verdict;
  const tone = TONE[verdict];
  const n = result.failures.length;
  const created = result.diff.filter((d) => d.created).length;
  const text = {
    failed: { icon: ICON.failed, kicker: 'Failed', title: 'This transaction would be rejected', sub: `${n} problem${n === 1 ? '' : 's'} found` },
    success: {
      icon: ICON.ok,
      kicker: 'Success',
      title: 'This transaction would be applied',
      sub: `${result.diff.length} account${result.diff.length === 1 ? '' : 's'} would change${created ? `, ${created} of them created` : ''}`,
    },
    unsupported: { icon: ICON.help, kicker: 'Not judged', title: 'No verdict', sub: 'This is not a success' },
  }[verdict];

  const nodes = [
    { short: 'fee', name: 'fee payer', status: s.feePayer.status },
    ...s.rows.map((r) => ({ short: `#${r.index}`, name: `update #${r.index}`, status: r.status })),
  ];
  const trace = buildTrace(nodes, verdict);

  return (
    <section className="verdict" style={{ ['--vc' as string]: tone.color, background: tone.bg, borderColor: tone.line } as React.CSSProperties} aria-live="polite">
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontWeight: 600, color: 'var(--vc)' }}>
            <Icon d={text.icon} size={17} sw={2.2} />
            {text.kicker}
          </span>
          <span className="mono muted" style={{ fontSize: 11 }}>
            {trace.note}
          </span>
        </div>
        <h1 ref={heading} tabIndex={-1} className="h1" style={{ fontSize: 24, lineHeight: '32px', color: 'var(--vc)', outline: 'none' }}>
          {text.title}
        </h1>
        <div style={{ fontWeight: 500 }}>{text.sub}</div>
        {verdict === 'success' && (
          <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start', marginTop: 4, padding: '8px 10px', borderRadius: 9, background: 'var(--warn-soft)', border: '1px solid var(--warn-line)', color: 'var(--warn)', fontWeight: 600 }}>
            <Icon d={ICON.warn} size={18} style={{ flex: 'none' }} />
            <span>Proofs and signatures are not verified</span>
          </div>
        )}
        <div className="mono muted" style={{ fontSize: 11, display: 'flex', flexWrap: 'wrap', gap: '2px 16px' }}>
          <span>{networkName(network)}</span>
          {result.transaction && <span>{result.transaction.where === 'pool' ? 'pending in the pool' : `in block ${result.transaction.block}`}</span>}
          <span>block {result.meta.blockchainLength}</span>
          <span>slot {result.meta.globalSlotSinceGenesis}</span>
          <span>{result.meta.durationMs} ms</span>
        </div>
      </div>
      <div>
        <div className="trace" aria-hidden="true">
          <svg viewBox="0 0 700 56" preserveAspectRatio="none" fill="none">
            <path d={trace.pathA} strokeWidth="1.8" strokeLinejoin="round" vectorEffect="non-scaling-stroke" style={{ stroke: TRACE_COLOR[trace.colorA], ...(trace.dashedA ? { strokeDasharray: '2 7', strokeLinecap: 'round' } : null) }} />
            <path d={trace.pathB} strokeWidth="1.8" strokeLinejoin="round" vectorEffect="non-scaling-stroke" style={{ stroke: 'var(--fail)' }} />
          </svg>
          {trace.dots.map((left, i) => (
            <span key={i} className="tdot" style={{ left: `${left}%`, background: 'var(--fail)' }} />
          ))}
        </div>
        <div className="tlabs" aria-hidden="true">
          {trace.labels.map((l, i) => (
            <span key={i} style={{ left: `${l.left}%`, color: l.failed ? 'var(--fail)' : 'var(--muted)' }}>
              {l.name}
            </span>
          ))}
        </div>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------------------------------
// Failure card
// ---------------------------------------------------------------------------------------------------

function Compare({ f, network }: { f: Failure; network: Network }) {
  const exp = splitValue(f.explanation.expected);
  const act = splitValue(f.explanation.actual);
  if (!exp && !act) return null;
  const big = (v: string, red: boolean): React.CSSProperties => ({
    ...(isShortValue(v) ? { fontSize: 44, lineHeight: '52px' } : { fontSize: 19, lineHeight: '28px', overflowWrap: 'anywhere' }),
    fontWeight: red ? 600 : 500,
    ...(red ? { color: 'var(--fail)' } : null),
  });
  const holder = network.kind === 'custom' ? 'Chain' : capital(networkName(network));
  return (
    <div className="cmp">
      <div className="box val">
        <span className="lab">Your tx expects</span>
        <span className="mono" style={big(exp?.value ?? '—', false)}>{exp?.value ?? '—'}</span>
        <span className="mono muted" style={{ fontSize: 11, overflowWrap: 'anywhere' }}>{exp?.label}</span>
      </div>
      <div className="box val" style={{ background: 'var(--fail-soft)', borderColor: 'var(--fail-line)' }}>
        <span className="lab" style={{ color: 'var(--fail)' }}>{holder} has</span>
        <span className="mono" style={big(act?.value ?? '—', true)}>{act?.value ?? '—'}</span>
        <span className="mono muted" style={{ fontSize: 11, overflowWrap: 'anywhere' }}>{act?.label}</span>
      </div>
    </div>
  );
}

function FailureCard({ f, i, total, tx, network, s }: { f: Failure; i: number; total: number; tx: unknown; network: Network; s: ResultState }) {
  const sum = splitSummary(f.explanation.summary);
  const snip = useMemo(() => snippetFor(f, tx), [f, tx]);
  const fromPreflight = f.origin === 'preflight';
  return (
    <article id={`failure-${i}`} style={{ display: 'flex', flexDirection: 'column', gap: 18, scrollMarginTop: 16, borderRadius: 12, ...(s.ring === i ? { outline: '2px solid var(--accent)', outlineOffset: 8 } : null) }}>
      <div className="col" style={{ gap: 10 }}>
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <div className="row">
            <code style={{ fontSize: 12, color: 'var(--fail)', overflowWrap: 'anywhere', minWidth: 0 }}>{f.code}</code>
            <span className="chip" title={fromPreflight ? "found by premortem's own check, not the Mina ledger" : 'reported by the Mina ledger'}>
              {fromPreflight ? 'premortem check' : 'Ledger'}
            </span>
          </div>
          <span className="muted mono" style={{ fontSize: 12 }}>{i + 1} / {total}</span>
        </div>
        <h2 className="h1" style={{ fontSize: 26, lineHeight: '34px' }}>{f.title}</h2>
        <p className="muted" style={{ margin: 0, fontSize: 15, lineHeight: '24px', textWrap: 'pretty' }}>
          {sum.pre}
          {sum.ref &&
            (sum.target === null ? (
              sum.ref
            ) : (
              <button type="button" className="lnk mono" style={{ fontSize: 14 }} onClick={() => s.flashRow(sum.target as number | 'fee-payer')}>
                {sum.ref}
              </button>
            ))}
          {sum.post}
        </p>
      </div>

      <Compare f={f} network={network} />

      {snip && (
        <div className="box sunk" style={{ overflow: 'hidden' }}>
          <div className="row" style={{ justifyContent: 'space-between', padding: '9px 14px', borderBottom: '1px solid var(--border)' }}>
            <span className="mono" style={{ fontSize: 11 }}>
              {snip.where} <span className="muted">· formatted</span>
            </span>
            <span className="mono muted" style={{ fontSize: 11 }}>line {snip.line}</span>
          </div>
          <div style={{ padding: '8px 0', overflowX: 'auto' }}>
            {snip.rows.map((r) => (
              <div key={r.no} className={r.bad ? 'ln bad' : 'ln'}>
                <i>{r.no}</i>
                <span>
                  {r.hl ? (
                    <>
                      {r.text.slice(0, r.hl[0])}
                      <b style={{ color: 'var(--fail)', textDecoration: 'underline wavy', textUnderlineOffset: 4 }}>{r.text.slice(r.hl[0], r.hl[1])}</b>
                      {r.text.slice(r.hl[1])}
                    </>
                  ) : (
                    r.text
                  )}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="col" style={{ gap: 6 }}>
        <span className="lab">Likely cause</span>
        <p style={{ margin: 0, fontSize: 14, lineHeight: '22px', textWrap: 'pretty' }}>{f.explanation.likelyCause}</p>
      </div>

      <div className="fix">
        <span className="fixi"><Icon d={ICON.arrow} size={18} sw={2.2} /></span>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 1, minWidth: 0 }}>
          <span className="lab" style={{ color: 'var(--accent-fg)' }}>Fix</span>
          <span style={{ fontSize: 14, lineHeight: '22px', fontWeight: 500, textWrap: 'pretty' }}>{f.explanation.fix}</span>
        </div>
      </div>

      {f.cancelledAccountUpdates.length > 0 && (
        <div className="row">
          <span className="lab">Also cancelled</span>
          {f.cancelledAccountUpdates.map((c) => (
            <button type="button" key={c} className="btn mono" style={{ minHeight: 32, borderStyle: 'dashed', borderColor: 'var(--strong)', fontSize: 12 }} onClick={() => s.flashRow(c)}>
              AU #{c}
            </button>
          ))}
        </div>
      )}
      {i < total - 1 && <div style={{ borderTop: '1px solid var(--border)' }} />}
    </article>
  );
}

// ---------------------------------------------------------------------------------------------------
// Diff (success)
// ---------------------------------------------------------------------------------------------------

const isInternal = (field: string) => /^permissions\..*\.txnVersion$/.test(field);

function DiffSection({ result }: { result: SimulationResult }) {
  const { copied, copy } = useCopy();
  const [more, setMore] = useState<Record<string, boolean>>({});
  return (
    <section className="col">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h2 className="h2">What would change</h2>
        <span className="muted" style={{ fontSize: 12 }}>{result.diff.length} account{result.diff.length === 1 ? '' : 's'} · only changed fields are listed</span>
      </div>
      {result.diff.map((d) => {
        const id = `${d.publicKey}:${d.tokenId}`;
        const internal = d.changes.filter((c) => isInternal(c.field));
        const rows = d.changes.filter((c) => !isInternal(c.field));
        const shown = more[id] || rows.length <= 8 ? rows : rows.slice(0, 8);
        const money = (field: string, v: string | undefined) => (v === undefined ? '—' : field === 'balance' ? formatMina(v) : v);
        return (
          <div className="box clip" style={{ overflow: 'hidden' }} key={id}>
            <div className="row" style={{ padding: '10px 12px', background: 'var(--sunken)' }}>
              <KeyChip publicKey={d.publicKey} copyId={`d-${id}`} copied={copied} onCopy={copy} />
              <span className="chip">{tokenLabel(d.tokenId)}</span>
              {d.created && (
                <span className="chip t-ok">
                  <Icon d={ICON.plus} />created
                </span>
              )}
            </div>
            <div style={{ overflowX: 'auto' }}>
              <table className="tbl">
                <thead>
                  <tr>
                    <th scope="col" style={{ width: '34%' }}>Field</th>
                    <th scope="col" style={{ width: '33%' }}>Before</th>
                    <th scope="col" style={{ width: '33%' }}>After</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((r) => (
                    <tr key={r.field}>
                      <th scope="row" style={{ fontWeight: 400 }}><code className="muted">{r.field}</code></th>
                      <td><code className="muted">{money(r.field, r.before)}</code></td>
                      <td><code style={{ fontWeight: 600 }}>{money(r.field, r.after)}</code></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {rows.length > 8 && (
              <div style={{ padding: '6px 12px 10px', borderTop: '1px solid var(--border)' }}>
                <button type="button" className="btn" onClick={() => setMore((m) => ({ ...m, [id]: !m[id] }))}>
                  {more[id] ? 'show less' : `show ${rows.length - 8} more`}
                </button>
              </div>
            )}
            {internal.length > 0 && (
              <div className="muted" style={{ padding: '8px 12px', borderTop: '1px solid var(--border)', fontSize: 12, background: 'var(--sunken)' }}>
                {internal.length} internal protocol-version field{internal.length === 1 ? '' : 's'} also changed (*.txnVersion)
              </div>
            )}
          </div>
        );
      })}
    </section>
  );
}

// ---------------------------------------------------------------------------------------------------
// Account update tree
// ---------------------------------------------------------------------------------------------------

function TreeRowView({ r, s, copied, copy }: { r: TreeRow; s: ResultState; copied: string | null; copy: (id: string, v: string) => void }) {
  const isFee = r.index === 'fee-payer';
  const idx = isFee ? -1 : (r.index as number);
  const open = !isFee && !!s.open[idx];
  const folded = !isFee && s.folded.has(idx);
  const cls = `trow${r.status === 'failed' ? ' failed' : r.status === 'cancelled' ? ' cancelled' : ''}${s.flash === r.index ? ' flash' : ''}`;
  return (
    <div>
      <div id={rowDomId(r.index)} className={cls}>
        {isFee ? (
          <span style={{ fontWeight: 500, whiteSpace: 'nowrap', paddingLeft: 32 }}>Fee payer</span>
        ) : (
          <span style={{ display: 'flex', alignItems: 'center', gap: 4, paddingLeft: r.depth * 16 }}>
            <button type="button" className="ic" aria-expanded={open} aria-label={`${open ? 'Collapse' : 'Expand'} details of account update ${idx}`} onClick={() => s.toggleOpen(idx)}>
              <Icon d={open ? ICON.down : ICON.right} size={16} />
            </button>
            <code style={{ fontSize: 13, fontWeight: 600 }}>#{idx}</code>
          </span>
        )}
        <span className="k" style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 2, minWidth: 0 }}>
          <KeyChip publicKey={r.publicKey} copyId={`r-${String(r.index)}`} copied={copied} onCopy={copy} label={isFee ? 'Copy fee payer public key' : 'Copy public key'} />
          {r.kids > 0 && (
            <button type="button" className="lnk" style={{ fontSize: 11, lineHeight: '16px' }} onClick={() => s.toggleFold(idx)}>
              {folded ? `show ${r.kids} nested` : `hide ${r.kids} nested`}
            </button>
          )}
        </span>
        <span className="tk muted" style={{ fontSize: 12, lineHeight: '16px', minWidth: 0, overflowWrap: 'anywhere' }}>{r.token}</span>
        <span className="au"><AuthChip auth={r.authorization} /></span>
        <code className="bal" style={{ fontSize: 12, textAlign: 'right' }}>{r.balance}</code>
        <span className="st" style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 3 }}>
          <StatusChip status={r.status} />
          {isFee && <code className="muted" style={{ fontSize: 11, lineHeight: '14px' }}>nonce {r.nonce}</code>}
          {r.link && (
            <button
              type="button"
              className="lnk"
              style={{ fontSize: 12 }}
              onClick={() => (r.link!.kind === 'cause' ? s.flashCard(r.link!.failure) : s.flashRow(r.link!.to))}
            >
              {r.link.label}
            </button>
          )}
        </span>
      </div>
      {open && (
        <div className="drop-in" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 14, padding: '14px 16px 16px', borderTop: '1px solid var(--border)', background: 'var(--sunken)' }}>
          {r.detail.map((g) => (
            <div key={g.label} style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0 }}>
              <span className="lab">{g.label}</span>
              <code style={{ fontSize: 12, lineHeight: '18px', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{g.value}</code>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function TreeSection({ s }: { s: ResultState }) {
  const { copied, copy } = useCopy();
  return (
    <section className="col">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h2 className="h2">Account updates</h2>
        <span className="muted" style={{ fontSize: 12 }}>fee payer + {s.rows.length} {s.rows.length === 1 ? 'update' : 'updates'}</span>
      </div>
      <div className="box clip" style={{ overflow: 'clip' }}>
        <div className="trow thead lab" style={{ borderTop: 0, position: 'sticky', top: 0, zIndex: 1, background: 'var(--surface)' }}>
          <span>Update</span><span>Public key</span><span>Token</span><span>Auth</span><span style={{ textAlign: 'right' }}>Balance</span><span>Status</span>
        </div>
        <TreeRowView r={s.feePayer} s={s} copied={copied} copy={copy} />
        {s.visible.map((r) => (
          <TreeRowView key={r.id} r={r} s={s} copied={copied} copy={copy} />
        ))}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------------------------------
// Transparency + tabs
// ---------------------------------------------------------------------------------------------------

function Transparency({ result, s }: { result: SimulationResult; s: ResultState }) {
  const [ba, setBa] = useState<Record<number, boolean>>({});
  const lim = result.limitations.length;
  return (
    <section className="box clip" id="transparency" style={{ overflow: 'hidden', scrollMarginTop: 16 }}>
      <button
        type="button"
        className="tp-head"
        style={{ width: '100%', minHeight: 48, display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', padding: '10px 14px', background: 'transparent', border: 0, color: 'var(--fg)', font: 'inherit', textAlign: 'left', cursor: 'pointer' }}
        aria-expanded={s.tpOpen}
        onClick={() => s.setTpOpen(!s.tpOpen)}
      >
        <Icon d={s.tpOpen ? ICON.down : ICON.right} size={16} />
        <span className="disp" style={{ fontWeight: 600 }}>What premortem did to get this result</span>
        <span className="chip">{result.normalizations.length} change{result.normalizations.length === 1 ? '' : 's'}</span>
        <span className="chip">{result.assumptions.length} assumption{result.assumptions.length === 1 ? '' : 's'}</span>
        <span className={lim > 0 ? 'chip t-warn' : 'chip'}>{lim} limitation{lim === 1 ? '' : 's'}</span>
      </button>
      {s.tpOpen && (
        <div className="drop-in" style={{ display: 'flex', flexDirection: 'column', gap: 20, padding: 16, borderTop: '1px solid var(--border)' }}>
          <div className="col" style={{ gap: 8 }}>
            <span className="lab">Changed on the ledger copy</span>
            {result.normalizations.map((n, i) => (
              <div className="box sunk col" style={{ gap: 8, padding: '10px 12px' }} key={i}>
                <div className="row" style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
                  <span style={{ flex: '1 1 280px', textWrap: 'pretty' }}>{n.description}</span>
                  <span className={n.checkedIn === 'pre-flight' ? 'chip' : 'chip t-warn'}>{n.checkedIn === 'pre-flight' ? 'checked in pre-flight' : 'not checked'}</span>
                </div>
                {n.before !== undefined && (
                  <div>
                    <button type="button" className="lnk" style={{ fontSize: 12 }} aria-expanded={!!ba[i]} onClick={() => setBa((o) => ({ ...o, [i]: !o[i] }))}>
                      before → after
                    </button>
                    {ba[i] && (
                      <div className="mono" style={{ fontSize: 12, marginTop: 6, overflowWrap: 'anywhere' }}>
                        {n.before} → <b>{n.after ?? ''}</b>
                      </div>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
          <div className="col" style={{ gap: 8 }}>
            <span className="lab">Assumptions</span>
            {result.assumptions.map((a, i) => (
              <div className="box sunk" style={{ padding: '10px 12px' }} key={i}>{a}</div>
            ))}
          </div>
          {lim > 0 && (
            <div className="col" style={{ gap: 8 }}>
              <span className="lab" style={{ color: 'var(--warn)' }}>Limitations</span>
              {result.limitations.map((l, i) => (
                <div className="box" style={{ padding: '10px 12px', background: 'var(--warn-soft)', borderColor: 'var(--warn-line)', color: 'var(--warn)' }} key={i}>{l}</div>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function Tabs({ result }: { result: SimulationResult }) {
  const [tab, setTab] = useState<'checks' | 'raw'>('checks');
  const { copied, copy } = useCopy();
  const raw = useMemo(() => JSON.stringify(result, null, 2), [result]);
  const download = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([raw], { type: 'application/json' }));
    a.download = 'premortem-result.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  return (
    <section className="box clip" style={{ overflow: 'hidden' }}>
      <div className="row" style={{ padding: 8, justifyContent: 'space-between' }}>
        <div className="seg" role="tablist">
          {([['checks', 'Pre-flight checks'], ['raw', 'Raw result JSON']] as const).map(([id, label]) => (
            <button type="button" role="tab" key={id} className={tab === id ? 'on' : ''} aria-selected={tab === id} onClick={() => setTab(id)}>
              {label}
            </button>
          ))}
        </div>
        {tab === 'raw' && (
          <div className="row">
            <button type="button" className="btn" onClick={() => copy('raw', raw)}>{copied === 'raw' ? 'Copied' : 'Copy'}</button>
            <button type="button" className="btn" onClick={download}>Download</button>
          </div>
        )}
      </div>
      {tab === 'checks' ? (
        <div key="checks" className="fade-in" style={{ overflowX: 'auto' }}>
          <table className="tbl">
            <thead>
              <tr>
                <th scope="col" style={{ width: '26%' }}>Check</th>
                <th scope="col" style={{ width: '16%' }}>Update</th>
                <th scope="col" style={{ width: '21%' }}>Expected</th>
                <th scope="col" style={{ width: '20%' }}>Actual</th>
                <th scope="col" style={{ width: '17%' }}>Result</th>
              </tr>
            </thead>
            <tbody>
              {result.preflight.length === 0 && (
                <tr><td colSpan={5} className="muted">No pre-flight check applied to this transaction.</td></tr>
              )}
              {result.preflight.map((c, i) => (
                <tr key={i}>
                  <th scope="row" style={{ fontWeight: 500 }}>{c.kind}</th>
                  <td><code>{c.accountUpdate === 'fee-payer' ? 'fee-payer' : `#${c.accountUpdate}`}</code></td>
                  <td><code>{c.expected}</code></td>
                  <td><code>{c.actual}</code></td>
                  <td>
                    <span className={c.passed ? 'chip t-ok' : 'chip t-fail'}>
                      <Icon d={c.passed ? ICON.ok : ICON.failed} />
                      {c.passed ? 'passed' : 'failed'}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <pre key="raw" className="mono fade-in" style={{ margin: 0, padding: '14px 16px', borderTop: '1px solid var(--border)', background: 'var(--sunken)', fontSize: 12, lineHeight: '18px', overflowX: 'auto' }}>{raw}</pre>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------------------------------

export function ResultView({ result, tx, network, s }: { result: SimulationResult; tx: unknown; network: Network; s: ResultState }) {
  return (
    <div className="body">
      <VerdictBanner result={result} network={network} s={s} />

      {result.transaction?.where === 'block' && (
        <div className="box t-warn" role="note" style={{ display: 'flex', gap: 10, alignItems: 'flex-start', padding: '12px 14px', background: 'var(--warn-soft)', borderColor: 'var(--warn-line)', color: 'var(--warn)' }}>
          <Icon d={ICON.warn} size={18} style={{ flex: 'none', marginTop: 1 }} />
          <span style={{ textWrap: 'pretty' }}>{result.limitations[0]}</span>
        </div>
      )}

      {result.failures.map((f, i) => (
        <FailureCard key={i} f={f} i={i} total={result.failures.length} tx={tx} network={network} s={s} />
      ))}

      {result.status === 'unsupported' && (
        <section className="col">
          <h2 className="h2">Why there is no verdict</h2>
          {result.limitations.map((l, i) => (
            <div key={i} className="box t-warn" style={{ display: 'flex', gap: 12, alignItems: 'flex-start', padding: 16, background: 'var(--warn-soft)', borderColor: 'var(--warn-line)', flexWrap: 'wrap' }}>
              <span className="chip t-warn">Limitation</span>
              <span style={{ flex: '1 1 280px', fontSize: 15, lineHeight: '24px', textWrap: 'pretty' }}>{l}</span>
            </div>
          ))}
          <p className="muted" style={{ margin: 0, textWrap: 'pretty' }}>It may succeed or fail on chain. premortem cannot tell you which.</p>
        </section>
      )}

      {result.status === 'success' && <DiffSection result={result} />}

      <TreeSection s={s} />
      <Transparency result={result} s={s} />
      <Tabs result={result} />
    </div>
  );
}
