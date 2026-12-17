import type { RowStatus } from './tree';

export type Verdict = 'success' | 'failed' | 'unsupported';

export interface TraceNode {
  /** `fee`, `#3` */
  short: string;
  name: string;
  status: RowStatus;
}

export interface Trace {
  /** drawn first (before the failure, or the whole line) */
  pathA: string;
  /** the flat part after the first failure */
  pathB: string;
  colorA: 'accent' | 'ok' | 'warn';
  dashedA: boolean;
  /** failed steps, as a percentage of the width */
  dots: number[];
  labels: { name: string; left: number; failed: boolean }[];
  note: string;
}

const W = 700;

interface Step {
  label: string;
  status: RowStatus;
  name: string;
}

/** More than ~8 steps: runs of passing updates become one beat ("#3–#9"). */
export function groupSteps(nodes: TraceNode[]): Step[] {
  const base = nodes.map((n) => ({ label: n.short, status: n.status, name: n.name }));
  if (nodes.length <= 8) return base;
  const out: Step[] = [];
  for (let i = 0; i < base.length; i++) {
    const s = base[i]!;
    const prev = out[out.length - 1];
    if (i > 0 && s.status === 'ok' && prev && prev.status === 'ok' && i > 1) {
      const first = prev.label.startsWith('#') ? prev.label.replace(/^#(\d+).*$/, '$1') : s.label.replace('#', '');
      prev.label = `#${first}–${s.label.replace('#', '')}`;
      prev.name = `${prev.name} … ${s.name}`;
    } else {
      out.push({ ...s });
    }
  }
  return out;
}

const beat = (c: number, seg: number, small: boolean) => {
  const w = Math.min(seg * 0.16, 16);
  return small
    ? `L${c - w} 30L${c - w * 0.3} 19L${c + w * 0.4} 39L${c + w} 30`
    : `L${c - w} 30L${c - w * 0.35} 6L${c + w * 0.4} 50L${c + w} 30`;
};

/** The ECG-style trace of the verdict banner: one beat per step, flat and red from the first failure. */
export function buildTrace(nodes: TraceNode[], verdict: Verdict): Trace {
  if (verdict === 'unsupported' || nodes.length === 0) {
    return { pathA: `M0 30H${W}`, pathB: 'M0 30', colorA: 'warn', dashedA: true, dots: [], labels: [], note: 'no signal' };
  }
  const steps = groupSteps(nodes);
  const seg = W / steps.length;
  const cx = (i: number) => (i + 0.5) * seg;
  const firstBad = steps.findIndex((s) => s.status === 'failed');
  const labels = steps.map((s, i) => ({
    name: steps.length <= 3 ? `${s.label} · ${s.status}` : s.label,
    left: (cx(i) / W) * 100,
    failed: s.status === 'failed',
  }));

  if (verdict === 'failed' && firstBad >= 0) {
    let a = 'M0 30';
    for (let t = 0; t < firstBad; t++) a += beat(cx(t), seg, steps[t]!.status === 'cancelled');
    const stopX = firstBad === 0 ? 0 : cx(firstBad);
    a += `L${stopX} 30`;
    return {
      pathA: a,
      pathB: `M${stopX} 30H${W}`,
      colorA: 'accent',
      dashedA: false,
      dots: steps.flatMap((s, i) => (s.status === 'failed' ? [(cx(i) / W) * 100] : [])),
      labels,
      note: `flatlined at ${steps[firstBad]!.name.toLowerCase()}`,
    };
  }
  let a = 'M0 30';
  steps.forEach((_, i) => (a += beat(cx(i), seg, false)));
  a += `L${W} 30`;
  return { pathA: a, pathB: 'M0 30', colorA: 'ok', dashedA: false, dots: [], labels, note: `steady through ${nodes.length} steps` };
}
