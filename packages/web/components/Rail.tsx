'use client';
import type { SimulationResult } from '@premortem/core';
import { networkName, Network } from '../lib/format';

const warnBox: React.CSSProperties = { padding: '10px 12px', borderRadius: 9, background: 'var(--warn-soft)', color: 'var(--warn)', fontSize: 12, lineHeight: '18px' };

export function InputRail() {
  return (
    <aside className="rail">
      <div className="box col" style={{ padding: 16, gap: 10 }}>
        <span className="lab">How to get the JSON</span>
        <div className="box sunk mono" style={{ padding: '10px 12px', fontSize: 12, lineHeight: '19px', overflowWrap: 'anywhere' }}>
          <span className="muted">// after building your tx with o1js</span>
          <br />
          console.log(tx.toJSON())
        </div>
      </div>
      <div className="box col" style={{ padding: 16, gap: 10 }}>
        <span className="lab">What it checks</span>
        <span style={{ fontSize: 12, lineHeight: '18px' }}>Your transaction is applied to a copy of the current chain state, and the result shows which account update fails and why.</span>
        <div style={warnBox}>Proofs and signatures are not verified.</div>
      </div>
    </aside>
  );
}

export function ResultRail({ result, network, onShowDetails }: { result: SimulationResult; network: Network; onShowDetails: () => void }) {
  const kv = (k: string, v: string) => (
    <div className="kv" key={k}>
      <span className="muted">{k}</span>
      <span className="mono">{v}</span>
    </div>
  );
  return (
    <aside className="rail">
      <div className="box col" style={{ padding: 16, gap: 11 }}>
        <span className="lab">Simulation</span>
        {kv('Network', networkName(network))}
        {kv('Block', result.meta.blockchainLength)}
        {kv('Slot', result.meta.globalSlotSinceGenesis)}
        {kv('Duration', `${result.meta.durationMs} ms`)}
      </div>
      <div className="box col" style={{ padding: 16, gap: 11 }}>
        <span className="lab">Pre-flight checks</span>
        {result.preflight.length === 0 && <span className="muted" style={{ fontSize: 12 }}>No pre-flight check applied to this transaction.</span>}
        {result.preflight.map((c, i) => (
          <div className="kv" key={i}>
            <span>
              {c.kind} · <span className="mono" style={{ fontSize: 12 }}>{c.accountUpdate === 'fee-payer' ? 'fee-payer' : `#${c.accountUpdate}`}</span>
            </span>
            <span style={{ color: c.passed ? 'var(--ok)' : 'var(--fail)', whiteSpace: 'nowrap' }}>{c.passed ? '✓ passed' : '✕ failed'}</span>
          </div>
        ))}
      </div>
      <div className="box col" style={{ padding: 16, gap: 11 }}>
        <span className="lab">Transparency</span>
        <div style={warnBox}>Proofs and signatures are not verified.</div>
        {kv('Changed on the ledger copy', String(result.normalizations.length))}
        {kv('Assumptions', String(result.assumptions.length))}
        {kv('Limitations', String(result.limitations.length))}
        <button type="button" className="btn" onClick={onShowDetails}>
          Show details
        </button>
      </div>
    </aside>
  );
}
