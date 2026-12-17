'use client';
import type { SimulationResult } from '@premortem/core';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ancestorsOf, buildRows, rowDomId, visibleRows } from '../lib/tree';
import { scrollToId } from './ui';

/** Everything that changes while the user reads a result: which rows are open, folded, flashed, selected. */
export function useResultState(result: SimulationResult, tx: unknown) {
  const built = useMemo(() => buildRows(result, tx), [result, tx]);
  const firstFailed = built.rows.find((r) => r.status === 'failed')?.index;

  // the first failed row is open on load, all others closed
  const [open, setOpen] = useState<Record<number, boolean>>(typeof firstFailed === 'number' ? { [firstFailed]: true } : {});
  const [folded, setFolded] = useState<ReadonlySet<number>>(new Set());
  const [flash, setFlash] = useState<number | 'fee-payer' | null>(null);
  const [ring, setRing] = useState<number | null>(null);
  const [selected, setSelected] = useState<'fee' | number | null>(null);
  const [tpOpen, setTpOpen] = useState(false);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  useEffect(() => () => timers.current.forEach(clearTimeout), []);
  const later = (fn: () => void, ms: number) => void timers.current.push(setTimeout(fn, ms));

  const visible = useMemo(() => visibleRows(built.rows, folded), [built.rows, folded]);

  /** Scroll to an account update row (unfolding what hides it), outline it, mark it in the sidebar. */
  const flashRow = useCallback(
    (target: number | 'fee-payer') => {
      if (typeof target === 'number') {
        const hidden = ancestorsOf(built.rows, target);
        if (hidden.length) setFolded((f) => new Set([...f].filter((i) => !hidden.includes(i))));
      }
      setSelected(target === 'fee-payer' ? 'fee' : target);
      setFlash(target);
      later(() => scrollToId(rowDomId(target)), 30);
      later(() => setFlash(null), 1800);
    },
    [built.rows]
  );

  const flashCard = useCallback((i: number) => {
    setRing(i);
    later(() => scrollToId(`failure-${i}`), 30);
    later(() => setRing(null), 1800);
  }, []);

  const showDetails = useCallback(() => {
    setTpOpen(true);
    later(() => scrollToId('transparency'), 30);
  }, []);

  return {
    ...built,
    visible,
    open,
    toggleOpen: (i: number) => setOpen((o) => ({ ...o, [i]: !o[i] })),
    folded,
    toggleFold: (i: number) =>
      setFolded((f) => {
        const n = new Set(f);
        if (n.has(i)) n.delete(i);
        else n.add(i);
        return n;
      }),
    flash,
    ring,
    selected: selected ?? (typeof firstFailed === 'number' ? firstFailed : ('fee' as const)),
    setSelected,
    flashRow,
    flashCard,
    tpOpen,
    setTpOpen,
    showDetails,
  };
}

export type ResultState = ReturnType<typeof useResultState>;
