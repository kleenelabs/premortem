'use client';
import { useRef, useState } from 'react';
import { EXAMPLES } from '../lib/examples.generated';
import type { Network } from '../lib/format';
import type { InputCheck } from '../lib/validate';
import { Icon, ICON, useCopy } from './ui';

export interface RunError {
  kind: string;
  message: string;
  endpoints?: string[];
}

const STAGES = ['Fetching accounts and network state', 'Mirroring state', 'Applying transaction'];

const VCLASS: Record<InputCheck['state'], [string, string]> = {
  empty: ['chip', 'Empty'],
  valid: ['chip t-ok', 'Valid'],
  hash: ['chip t-ok', 'Hash'],
  bad: ['chip t-fail', 'Not valid JSON'],
  'not-zkapp': ['chip t-fail', 'Not a zkApp tx'],
};

/** What went wrong, in the tone of the design: always "Not a result". */
function describe(e: RunError, networkLabel: string) {
  switch (e.kind) {
    case 'network':
      return { chip: 'Network error', icon: ICON.wifiOff, note: 'Not a result. Nothing was simulated.', title: `Could not reach the ${networkLabel} endpoint`, retry: true, another: true, copy: false };
    case 'internal':
      return { chip: 'Unexpected error', icon: ICON.alert, note: 'Not a result. This says nothing about your transaction.', title: 'premortem hit an error while simulating', retry: true, another: false, copy: true };
    case 'invalid-input':
      return { chip: 'Invalid input', icon: ICON.alert, note: 'Not a result. Nothing was simulated.', title: 'The transaction could not be read', retry: false, another: false, copy: false };
    case 'forbidden':
      return { chip: 'Not allowed', icon: ICON.lock, note: 'Not a result. Nothing was simulated.', title: 'This network is not available here', retry: false, another: true, copy: false };
    case 'busy':
      return { chip: 'Busy', icon: ICON.alert, note: 'Not a result. Nothing was simulated.', title: 'The server is busy', retry: true, another: false, copy: false };
    case 'too-large':
      return { chip: 'Too large', icon: ICON.alert, note: 'Not a result. Nothing was simulated.', title: 'The transaction is too large', retry: false, another: false, copy: false };
    default:
      return { chip: 'Rejected', icon: ICON.alert, note: 'Not a result. Nothing was simulated.', title: 'The request was rejected', retry: true, another: false, copy: true };
  }
}

export function InputView({
  text,
  onText,
  check,
  network,
  onNetwork,
  networkLabel,
  onRun,
  running,
  stage,
  onCancel,
  error,
  onPickExample,
}: {
  text: string;
  onText: (t: string) => void;
  check: InputCheck;
  network: Network;
  onNetwork: (n: Network) => void;
  networkLabel: string;
  onRun: () => void;
  running: boolean;
  stage: number;
  onCancel: () => void;
  error: RunError | null;
  onPickExample: (id: string) => void;
}) {
  const [menu, setMenu] = useState(false);
  const { copied, copy } = useCopy();
  const area = useRef<HTMLTextAreaElement>(null);
  const [vClass, vLabel] = VCLASS[check.state];
  const bad = check.state === 'bad' || check.state === 'not-zkapp';
  const disabled = (check.state !== 'valid' && check.state !== 'hash') || running || (network.kind === 'custom' && !/^https?:\/\//.test(network.url));
  const info = error ? describe(error, networkLabel) : null;

  const segs: { id: Network['kind']; label: string }[] = [
    { id: 'mainnet', label: 'mainnet' },
    { id: 'devnet', label: 'devnet' },
    { id: 'custom', label: 'custom GraphQL URL' },
    ...(network.kind === 'demo' ? [{ id: 'demo' as const, label: 'demo chain' }] : []),
  ];
  const pick = (id: Network['kind']) => {
    if (id === 'custom') onNetwork({ kind: 'custom', url: network.kind === 'custom' ? network.url : '' });
    else onNetwork({ kind: id } as Network);
  };

  return (
    <div className="body" style={{ maxWidth: 800 }}>
      <h1 className="h1" style={{ paddingTop: 8 }}>
        Simulate a Mina transaction against real chain state before you send it.
      </h1>

      {info && error && (
        <div className={error?.kind === 'network' || error?.kind === 'internal' ? 'box col shake' : 'box col drop-in'} role="alert" style={{ padding: '18px 20px', borderColor: 'var(--fail-line)' }}>
          <div className="row">
            <span className="chip t-fail">
              <Icon d={info.icon} />
              {info.chip}
            </span>
            <span className="muted">{info.note}</span>
          </div>
          <div className="h2">{info.title}</div>
          <div className="box sunk col" style={{ gap: 4, padding: '10px 12px' }}>
            {error.endpoints && error.endpoints.length > 0 && (
              <>
                <span className="lab">Endpoint</span>
                <code style={{ fontSize: 13, overflowWrap: 'anywhere' }}>{error.endpoints.join('\n')}</code>
              </>
            )}
            <code className={error.endpoints?.length ? 'muted' : undefined} style={{ fontSize: 12, overflowWrap: 'anywhere', whiteSpace: 'pre-wrap' }}>
              {error.message}
            </code>
          </div>
          <div className="row">
            {info.retry && (
              <button type="button" className="btn pri" onClick={onRun} disabled={disabled}>
                Try again
              </button>
            )}
            {info.another && (
              <button type="button" className="btn" onClick={() => document.getElementById('network')?.scrollIntoView({ block: 'center' })}>
                Use another network
              </button>
            )}
            {info.copy && (
              <button type="button" className="btn" onClick={() => copy('details', `${error.kind}: ${error.message}`)}>
                {copied === 'details' ? 'Copied' : 'Copy details'}
              </button>
            )}
          </div>
        </div>
      )}

      {running && (
        <div className="verdict drop-in" role="status" aria-live="polite">
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <span className="h2">Simulating on {networkLabel}</span>
            <button type="button" className="btn" onClick={onCancel}>
              Cancel
            </button>
          </div>
          <div className="trace">
            <svg viewBox="0 0 700 56" preserveAspectRatio="none" fill="none" aria-hidden="true">
              <path d="M0 30h700" style={{ stroke: 'var(--border)' }} strokeWidth="1.5" />
              <path className="live" d="M0 30h110l12-24 16 42 12-18h170l12-24 16 42 12-18h170l12-24 16 42 12-18h130" style={{ stroke: 'var(--accent)' }} strokeWidth="1.8" strokeLinejoin="round" />
            </svg>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10, paddingBottom: 6 }}>
            {STAGES.map((label, i) => {
              const done = i < stage;
              const cur = i === stage;
              return (
                <div key={label} style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                  <Icon d={done ? ICON.ok : cur ? ICON.spin : ICON.ring} size={20} className={cur ? 'spin' : done ? 'stage-done' : undefined} style={{ color: cur ? 'var(--accent)' : 'var(--muted)' }} />
                  <span style={cur ? { fontWeight: 600 } : { color: 'var(--muted)' }}>{label}</span>
                  <span className="muted" style={{ fontSize: 12 }}>
                    {done ? 'done' : cur ? 'in progress' : 'waiting'}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      <div className="box field clip" style={{ overflow: 'hidden', ...(bad ? { borderColor: 'var(--fail)' } : null) }}>
        <div className="row" style={{ justifyContent: 'space-between', padding: '10px 12px 10px 16px', borderBottom: '1px solid var(--border)' }}>
          <label htmlFor="tx" style={{ fontWeight: 500 }}>
            Transaction JSON <span className="muted" style={{ fontWeight: 400 }}>· paste it, drop a .json file, or paste a transaction hash</span>
          </label>
          <div className="row">
            {running && (
              <span className="chip">
                <Icon d={ICON.lock} />
                Locked while running
              </span>
            )}
            {!running && (
              <button type="button" className="btn" aria-expanded={menu} aria-haspopup="true" onClick={() => setMenu((m) => !m)}>
                Try an example
                <Icon d={ICON.down} />
              </button>
            )}
          </div>
        </div>
        {menu && !running && (
          <div className="row drop-in" style={{ padding: '10px 12px', borderBottom: '1px solid var(--border)' }}>
            {EXAMPLES.map((ex) => (
              <button
                type="button"
                key={ex.id}
                className="btn"
                onClick={() => {
                  setMenu(false);
                  onPickExample(ex.id);
                }}
              >
                {ex.label}
              </button>
            ))}
            <span className="muted" style={{ fontSize: 12 }}>
              Examples run on a small built-in demo chain.
            </span>
          </div>
        )}
        <textarea
          id="tx"
          ref={area}
          className="ta"
          spellCheck={false}
          placeholder='{ "feePayer": { ... }, "accountUpdates": [ ... ], "memo": "..." }'
          value={text}
          readOnly={running}
          aria-invalid={bad}
          aria-describedby="tx-status"
          onChange={(e) => onText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !disabled) {
              e.preventDefault();
              onRun();
            }
          }}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            const f = e.dataTransfer.files[0];
            if (f && !running) f.text().then(onText);
          }}
        />
        <div id="tx-status" className="row" aria-live="polite" style={{ padding: '10px 16px', borderTop: '1px solid var(--border)', flexWrap: 'nowrap', alignItems: 'flex-start' }}>
          <span className={vClass}>{vLabel}</span>
          <span style={{ fontSize: 13, minWidth: 0, overflowWrap: 'anywhere' }}>{check.message}</span>
        </div>
      </div>

      <div className="col" style={{ gap: 8 }} id="network">
        <span className="lab">Network</span>
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <div className="seg" role="group" aria-label="Network">
            {segs.map((s) => (
              <button type="button" key={s.id} className={network.kind === s.id ? 'on' : ''} aria-pressed={network.kind === s.id} disabled={running} onClick={() => pick(s.id)}>
                {s.label}
              </button>
            ))}
          </div>
          <button type="button" className="btn pri" disabled={disabled} onClick={onRun}>
            Simulate<kbd>⌘ ↵</kbd>
          </button>
        </div>
        {network.kind === 'custom' && (
          <label className="col" style={{ gap: 6, fontSize: 13 }}>
            GraphQL URL
            <input
              className="box mono"
              style={{ color: 'var(--fg)', borderColor: 'var(--strong)', fontSize: 13, padding: '10px 12px' }}
              type="url"
              placeholder="https://your-node.example/graphql"
              value={network.url}
              disabled={running}
              onChange={(e) => onNetwork({ kind: 'custom', url: e.target.value })}
            />
          </label>
        )}
        <div className="row muted" style={{ fontSize: 12, flexWrap: 'nowrap', alignItems: 'flex-start' }}>
          <Icon d={ICON.shield} size={16} sw={1.8} style={{ flex: 'none' }} />
          <span>Your transaction is processed in memory and is not stored.</span>
        </div>
      </div>
    </div>
  );
}
