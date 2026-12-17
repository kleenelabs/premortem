'use client';
import { shortKey } from '../lib/format';
import type { RowStatus } from '../lib/tree';

export interface SideNode {
  id: 'fee' | number;
  name: string;
  publicKey: string;
  status: RowStatus;
  depth: number;
}

export type Theme = 'light' | 'dark';

const COL: Record<RowStatus, string> = { ok: 'var(--ok)', failed: 'var(--fail)', cancelled: 'var(--muted)', 'not run': 'var(--muted)' };
const MARK: Record<RowStatus, string> = { ok: 'M5 12.5l4.5 4.5L19 7.5', failed: 'M6 6l12 12M18 6L6 18', cancelled: 'M6 18L18 6', 'not run': 'M7 12h10' };

export function Sidebar({
  onNew,
  nodes,
  selected,
  onNode,
  problems,
  onProblem,
  theme,
  onTheme,
}: {
  onNew: () => void;
  /** `null` on the input screens */
  nodes: SideNode[] | null;
  selected: 'fee' | number | null;
  onNode: (n: SideNode) => void;
  problems: { title: string; sub: string }[];
  onProblem: (i: number) => void;
  theme: Theme;
  onTheme: (t: Theme) => void;
}) {
  return (
    <aside className="side">
      <div className="logo">
        <span className="mark">
          <svg width="22" height="22" viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M3 17h6l3-10 5 19 3-9h9" />
          </svg>
        </span>
        <span className="disp" style={{ fontWeight: 600, fontSize: 17, letterSpacing: '-0.02em' }}>
          premortem
        </span>
      </div>

      <button type="button" className="btn hide-m" style={{ justifyContent: 'space-between' }} onClick={onNew}>
        <span>New simulation</span>
        <kbd className="muted">⌘N</kbd>
      </button>

      {nodes ? (
        <nav className="hide-m" aria-label="Call tree" style={{ display: 'flex', flexDirection: 'column' }}>
          <span className="lab" style={{ padding: '0 10px 10px' }}>
            Call tree
          </span>
          {nodes.map((n, i) => {
            const failed = n.status === 'failed';
            return (
              <div key={String(n.id)} style={{ ['--i' as string]: i } as React.CSSProperties}>
                {i > 0 && <div className="rl" style={{ marginLeft: 22.5 + n.depth * 14 }} />}
                <button
                  type="button"
                  className={n.id === selected ? 'node on' : 'node'}
                  style={{ paddingLeft: 10 + n.depth * 14 }}
                  onClick={() => onNode(n)}
                  aria-current={n.id === selected ? 'true' : undefined}
                >
                  <span className="dot" style={failed ? { color: 'var(--fail)', background: 'var(--fail-soft)' } : { color: COL[n.status] }}>
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d={MARK[n.status]} />
                    </svg>
                  </span>
                  <span style={{ flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0 }}>
                    <span style={{ fontWeight: 500 }}>{n.name}</span>
                    <span className="mono muted" style={{ fontSize: 11 }}>
                      {shortKey(n.publicKey)}
                    </span>
                  </span>
                  <span style={{ fontSize: 11, color: COL[n.status], fontWeight: failed ? 600 : 400 }}>{n.status}</span>
                </button>
              </div>
            );
          })}
        </nav>
      ) : (
        <div className="hide-m" style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: '0 10px' }}>
          <span className="lab">Call tree</span>
          <span className="muted" style={{ fontSize: 12, lineHeight: '18px' }}>
            Your account updates show up here after you simulate.
          </span>
        </div>
      )}

      {problems.length > 0 && (
        <div className="hide-m" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <span className="lab" style={{ padding: '0 10px 4px' }}>
            Problems · {problems.length}
          </span>
          {problems.map((p, i) => (
            <button
              type="button"
              key={i}
              className="node"
              style={{ background: 'var(--fail-soft)', borderColor: 'var(--fail-line)', flexDirection: 'column', alignItems: 'flex-start', gap: 2 }}
              onClick={() => onProblem(i)}
            >
              <span style={{ fontWeight: 500 }}>{p.title}</span>
              <span className="muted" style={{ fontSize: 11 }}>
                {p.sub}
              </span>
            </button>
          ))}
        </div>
      )}

      <div className="themes" style={{ marginTop: 'auto', padding: '0 4px' }}>
        <div className="seg" role="group" aria-label="Theme">
          {(['light', 'dark'] as const).map((t) => (
            <button type="button" key={t} className={theme === t ? 'on' : ''} aria-pressed={theme === t} onClick={() => onTheme(t)}>
              {t}
            </button>
          ))}
        </div>
      </div>
    </aside>
  );
}
