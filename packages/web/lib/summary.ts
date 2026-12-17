export interface SplitSummary {
  pre: string;
  ref: string;
  post: string;
  /** Which row the reference points at, if it points at one. */
  target: number | 'fee-payer' | null;
}

/** Find "AU #1 (B62q…dWjH)" or "The fee payer …" in a summary so the UI can make it a link. */
export function splitSummary(summary: string): SplitSummary {
  const au = /AU #(\d+)(?: \([^)]*\))?/.exec(summary);
  if (au) {
    return { pre: summary.slice(0, au.index), ref: au[0], post: summary.slice(au.index + au[0].length), target: Number(au[1]) };
  }
  const fp = /[Tt]he fee payer(?: \([^)]*\))?(?: B62q\S*)?/.exec(summary);
  if (fp) {
    return { pre: summary.slice(0, fp.index), ref: fp[0], post: summary.slice(fp.index + fp[0].length), target: 'fee-payer' };
  }
  return { pre: summary, ref: '', post: '', target: null };
}

/** `appState[0] = 11` -> { label: 'appState[0]', value: '11' }. Values without a label keep an empty one. */
export function splitValue(s: string | undefined): { label: string; value: string } | null {
  if (!s) return null;
  const m = /^(.*?)\s*(>=|=|:)\s+(.+)$/.exec(s);
  if (m) return { label: m[1]! + (m[2] === '>=' ? ' ≥' : ''), value: m[3]! };
  const w = /^(authorized with)\s+(.+)$/.exec(s);
  if (w) return { label: w[1]!, value: w[2]! };
  return { label: '', value: s };
}

/** Big (44px) for short values, smaller (19px) for long ones, as in the design. */
export const isShortValue = (v: string) => v.length <= 7;
