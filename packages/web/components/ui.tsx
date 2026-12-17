'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { shortKey } from '../lib/format';
import type { RowStatus } from '../lib/tree';

export const ICON = {
  ok: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM8 12.5l2.7 2.7L16 9.8',
  failed: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM15 9l-6 6M9 9l6 6',
  cancelled: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM5.6 5.6l12.8 12.8',
  'not run': 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM8 12h8',
  warn: 'M12 3.5 22 20.5H2zM12 10v4.5M12 17.6v.1',
  help: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM9.6 9.2a2.5 2.5 0 0 1 4.8.9c0 1.7-2.4 2.2-2.4 3.6M12 17v.1',
  spin: 'M12 3a9 9 0 1 1-9 9',
  ring: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z',
  copy: 'M9 9h11v11H9zM5 15H4V4h11v1',
  done: 'M5 12.5l4.5 4.5L19 7.5',
  right: 'M9 6l6 6-6 6',
  down: 'M6 9l6 6 6-6',
  shield: 'M12 3l7 3v5.5c0 4.5-3 8-7 9.5-4-1.5-7-5-7-9.5V6z',
  lock: 'M6 11h12v10H6zM8.5 11V7.5a3.5 3.5 0 0 1 7 0V11',
  wifiOff: 'M3 3l18 18M8.5 16.5a5 5 0 0 1 7 0M5 12.5a10 10 0 0 1 5-2.7M19 12.5a10 10 0 0 0-4-2.5M12 20h.01',
  alert: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7.5v5.5M12 16.5v.1',
  plus: 'M12 5v14M5 12h14',
  arrow: 'M5 12h14M13 6l6 6-6 6',
} as const;

export function Icon({ d, size = 14, sw = 2, className, style }: { d: string; size?: number; sw?: number; className?: string; style?: React.CSSProperties }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className} style={style}>
      <path d={d} />
    </svg>
  );
}

const STATUS_CLASS: Record<RowStatus, string> = { ok: 'chip t-ok', failed: 'chip t-fail', cancelled: 'chip t-cancel', 'not run': 'chip' };

/** Icon plus word, never colour alone. */
export function StatusChip({ status }: { status: RowStatus }) {
  return (
    <span className={STATUS_CLASS[status]}>
      <Icon d={ICON[status]} />
      {status}
    </span>
  );
}

/** Neutral on purpose: nothing is verified, so a signature or a proof is never shown as "good". */
export function AuthChip({ auth }: { auth: string }) {
  return <span className="chip mono">{auth}</span>;
}

/** "Copied" feedback for the copy buttons: one id at a time, back to normal after 1.4 s. */
export function useCopy() {
  const [copied, setCopied] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const copy = useCallback((id: string, value: string) => {
    navigator.clipboard?.writeText(value).catch(() => {});
    setCopied(id);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(null), 1400);
  }, []);
  return { copied, copy };
}

export function KeyChip({ publicKey, copyId, copied, onCopy, label = 'Copy public key' }: { publicKey: string; copyId: string; copied: string | null; onCopy: (id: string, v: string) => void; label?: string }) {
  return (
    <span className="row" style={{ flexWrap: 'nowrap', gap: 4 }}>
      <code style={{ fontSize: 13 }} title={publicKey}>
        {shortKey(publicKey)}
      </code>
      <button type="button" className={copied === copyId ? 'ic pop' : 'ic'} aria-label={copied === copyId ? 'Copied' : label} onClick={() => onCopy(copyId, publicKey)}>
        <Icon d={copied === copyId ? ICON.done : ICON.copy} size={15} sw={1.8} />
      </button>
    </span>
  );
}

export const scrollToId = (id: string) => {
  const el = document.getElementById(id);
  if (!el) return;
  const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  el.scrollIntoView({ block: 'center', behavior: calm ? 'auto' : 'smooth' });
};
