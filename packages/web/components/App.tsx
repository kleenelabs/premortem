'use client';
import type { SimulationResult } from '@premortem/core';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { EXAMPLES } from '../lib/examples.generated';
import { networkName, Network } from '../lib/format';
import { validateTx } from '../lib/validate';
import { InputView, RunError } from './InputView';
import { InputRail, ResultRail } from './Rail';
import { ResultView } from './ResultView';
import { Sidebar, SideNode, Theme } from './Sidebar';
import { scrollToId } from './ui';
import { useResultState } from './useResultState';

type Phase =
  | { kind: 'input'; error: RunError | null }
  | { kind: 'running'; stage: number }
  | { kind: 'result'; result: SimulationResult; tx: unknown; network: Network; runId: number };

const STAGE_INDEX = { fetch: 0, mirror: 1, apply: 2 } as const;

const wireNetwork = (n: Network) => n;

function ResultLayout({ result, tx, network, theme, onTheme, onNew, onEdit, onAgain }: { result: SimulationResult; tx: unknown; network: Network; theme: Theme; onTheme: (t: Theme) => void; onNew: () => void; onEdit: () => void; onAgain: () => void }) {
  const s = useResultState(result, tx);
  const nodes: SideNode[] = [
    { id: 'fee', name: 'Fee payer', publicKey: s.feePayer.publicKey, status: s.feePayer.status, depth: 0 },
    ...s.rows.map((r) => ({ id: r.index as number, name: `Update #${r.index}`, publicKey: r.publicKey, status: r.status, depth: r.depth })),
  ];
  const problems = result.failures.map((f) => ({
    title: f.title,
    sub: `${f.accountUpdate === 'fee-payer' ? 'Fee payer' : `Update #${f.accountUpdate}`} · ${f.origin === 'preflight' ? 'premortem check' : 'Ledger'}`,
  }));
  const outcome = result.status === 'success' ? 'would be applied' : result.status === 'failed' ? 'would be rejected' : 'no verdict';
  return (
    <>
      <Sidebar
        onNew={onNew}
        nodes={nodes}
        selected={s.selected}
        onNode={(n) => (n.id === 'fee' ? (s.setSelected('fee'), scrollToId('au-fee')) : s.flashRow(n.id))}
        problems={problems}
        onProblem={s.flashCard}
        theme={theme}
        onTheme={onTheme}
      />
      <main id="main" className="box main">
        <div className="bar">
          <span className="mono muted crumb" style={{ fontSize: 12 }}>{`${networkName(network)} / tx / ${outcome}`}</span>
          <span className="crumb" style={{ flex: 1 }} />
          <button type="button" className="btn" onClick={onEdit}>Edit transaction</button>
          <button type="button" className="btn pri" onClick={onAgain}>Simulate again</button>
        </div>
        <ResultView result={result} tx={tx} network={network} s={s} />
      </main>
      <ResultRail result={result} network={network} onShowDetails={s.showDetails} />
    </>
  );
}

export function App() {
  const [theme, setThemeState] = useState<Theme>('light');
  const [text, setText] = useState('');
  const [network, setNetwork] = useState<Network>({ kind: 'mainnet' });
  const [phase, setPhase] = useState<Phase>({ kind: 'input', error: null });
  const abort = useRef<AbortController | null>(null);
  const runCount = useRef(0);
  const check = useMemo(() => validateTx(text), [text]);

  useEffect(() => {
    const t = document.documentElement.dataset.theme;
    if (t === 'light' || t === 'dark') setThemeState(t);
  }, []);
  const setTheme = (t: Theme) => {
    const root = document.documentElement;
    root.classList.add('theme-anim'); // fades the colours for a moment instead of snapping
    setTimeout(() => root.classList.remove('theme-anim'), 400);
    setThemeState(t);
    root.dataset.theme = t;
    try {
      localStorage.setItem('pm-theme', t);
    } catch {
      /* private mode */
    }
  };

  const toInput = useCallback(() => setPhase({ kind: 'input', error: null }), []);
  const newSimulation = useCallback(() => {
    abort.current?.abort();
    setText('');
    setNetwork((n) => (n.kind === 'demo' ? { kind: 'mainnet' } : n));
    setPhase({ kind: 'input', error: null });
  }, []);
  const cancel = useCallback(() => {
    abort.current?.abort();
    setPhase({ kind: 'input', error: null });
  }, []);

  const run = useCallback(async () => {
    const kind = validateTx(text).state;
    if (kind !== 'valid' && kind !== 'hash') return;
    const ctl = new AbortController();
    abort.current = ctl;
    const net = network;
    const sent = text;
    setPhase({ kind: 'running', stage: 0 });
    const fail = (e: RunError) => setPhase({ kind: 'input', error: e });
    let finished = false;
    const onEvent = (ev: { type: string; stage?: keyof typeof STAGE_INDEX; result?: SimulationResult; tx?: string; kind?: string; message?: string; endpoints?: string[] }) => {
      if (ev.type === 'stage' && ev.stage) setPhase({ kind: 'running', stage: STAGE_INDEX[ev.stage] });
      else if (ev.type === 'result' && ev.result) {
        finished = true;
        setPhase({ kind: 'result', result: ev.result, tx: JSON.parse(ev.tx ?? sent), network: net, runId: ++runCount.current });
      } else if (ev.type === 'error') {
        finished = true;
        fail({ kind: ev.kind ?? 'internal', message: ev.message ?? 'Unknown error', endpoints: ev.endpoints });
      }
    };
    try {
      const res = await fetch('/api/simulate', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(kind === 'hash' ? { hash: sent.trim(), network: wireNetwork(net) } : { tx: sent, network: wireNetwork(net) }),
        signal: ctl.signal,
      });
      if (!res.body) throw new Error(`HTTP ${res.status}`);
      if (!res.ok) {
        onEvent(await res.json().catch(() => ({ type: 'error', kind: 'internal', message: `HTTP ${res.status}` })));
        return;
      }
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = '';
      for (;;) {
        const { value, done } = await reader.read();
        buf += dec.decode(value ?? new Uint8Array(), { stream: !done });
        let nl: number;
        while ((nl = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (line) onEvent(JSON.parse(line));
        }
        if (done) break;
      }
      if (!finished) fail({ kind: 'internal', message: 'The response ended before a result arrived.' });
    } catch (e) {
      if (ctl.signal.aborted) return;
      fail({ kind: 'internal', message: `Could not reach the premortem server: ${(e as Error).message}` });
    }
  }, [text, network]);

  // ⌘/Ctrl+N: new simulation. Esc: cancel a running one.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'n') {
        e.preventDefault();
        newSimulation();
      } else if (e.key === 'Escape' && phase.kind === 'running') cancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [phase.kind, newSimulation, cancel]);

  const pickExample = (id: string) => {
    const ex = EXAMPLES.find((e) => e.id === id);
    if (!ex) return;
    setText(ex.tx);
    setNetwork({ kind: 'demo' });
    setPhase({ kind: 'input', error: null });
  };

  return (
    <div className="app">
      <a className="skip" href="#main">Skip to content</a>
      {phase.kind === 'result' ? (
        <ResultLayout key={phase.runId} result={phase.result} tx={phase.tx} network={phase.network} theme={theme} onTheme={setTheme} onNew={newSimulation} onEdit={toInput} onAgain={run} />
      ) : (
        <>
          <Sidebar onNew={newSimulation} nodes={null} selected={null} onNode={() => {}} problems={[]} onProblem={() => {}} theme={theme} onTheme={setTheme} />
          <main id="main" className="box main">
            <div className="bar">
              <span className="mono muted crumb" style={{ fontSize: 12 }}>
                {phase.kind === 'running' ? 'new simulation / running' : phase.error ? `new simulation / ${phase.error.kind === 'network' ? 'network error' : 'error'}` : 'new simulation'}
              </span>
            </div>
            <InputView
              text={text}
              onText={(t) => {
                setText(t);
                if (phase.kind === 'input' && phase.error) setPhase({ kind: 'input', error: null });
              }}
              check={check}
              network={network}
              onNetwork={setNetwork}
              networkLabel={networkName(network)}
              onRun={run}
              running={phase.kind === 'running'}
              stage={phase.kind === 'running' ? phase.stage : 0}
              onCancel={cancel}
              error={phase.kind === 'input' ? phase.error : null}
              onPickExample={pickExample}
            />
          </main>
          <InputRail />
        </>
      )}
    </div>
  );
}
