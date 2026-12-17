import { DEFAULT_TOKEN_ID, formatMina } from './format';

export interface DetailGroup {
  label: string;
  value: string;
}

const none = (lines: string[], fallback: string) => (lines.length ? lines.join('\n') : fallback);
const rng = (r: { lower: string; upper: string }) => (r.lower === r.upper ? r.lower : `${r.lower} .. ${r.upper}`);

function flattenNetwork(node: unknown, prefix: string, out: string[]) {
  if (node === null || node === undefined) return;
  if (typeof node === 'object' && node !== null && 'lower' in node && 'upper' in node) {
    out.push(`${prefix} = ${rng(node as { lower: string; upper: string })}`);
  } else if (typeof node === 'object') {
    for (const [k, v] of Object.entries(node as Record<string, unknown>)) flattenNetwork(v, prefix ? `${prefix}.${k}` : k, out);
  } else {
    out.push(`${prefix} = ${String(node)}`);
  }
}

/** The five detail groups of the design (what an expanded account update row shows), read from the tx JSON. */
export function describeAccountUpdate(au: any): DetailGroup[] {
  const b = au?.body ?? {};
  const acc = b.preconditions?.account ?? {};
  const accLines: string[] = [];
  (acc.state ?? []).forEach((v: string | null, i: number) => v != null && accLines.push(`appState[${i}] = ${v}`));
  if (acc.nonce) accLines.push(`nonce = ${rng(acc.nonce)}`);
  if (acc.balance) accLines.push(`balance = ${rng(acc.balance)}`);
  if (acc.delegate) accLines.push(`delegate = ${acc.delegate}`);
  if (acc.receiptChainHash) accLines.push(`receiptChainHash = ${acc.receiptChainHash}`);
  if (acc.actionState) accLines.push(`actionState = ${acc.actionState}`);
  if (acc.provedState != null) accLines.push(`provedState = ${acc.provedState}`);
  if (acc.isNew != null) accLines.push(`isNew = ${acc.isNew}`);

  const netLines: string[] = [];
  flattenNetwork(b.preconditions?.network, '', netLines);
  if (b.preconditions?.validWhile) netLines.push(`validWhile = ${rng(b.preconditions.validWhile)}`);

  const up = b.update ?? {};
  const upLines: string[] = [];
  const bc = b.balanceChange;
  if (bc && bc.magnitude !== '0') upLines.push(`balance ${bc.sgn === 'Negative' ? '-' : '+'}${formatMina(bc.magnitude)}`);
  (up.appState ?? []).forEach((v: string | null, i: number) => v != null && upLines.push(`appState[${i}] → ${v}`));
  if (up.delegate) upLines.push(`delegate → ${up.delegate}`);
  if (up.verificationKey) upLines.push('verificationKey → replaced');
  if (up.zkappUri) upLines.push(`zkappUri → ${up.zkappUri}`);
  if (up.tokenSymbol) upLines.push(`tokenSymbol → ${up.tokenSymbol}`);
  if (up.timing) upLines.push('timing → replaced');
  if (up.votingFor) upLines.push(`votingFor → ${up.votingFor}`);
  if (b.incrementNonce) upLines.push('nonce +1');
  if (b.implicitAccountCreationFee) upLines.push('pays the account creation fee');

  const events = Array.isArray(b.events) ? b.events.length : 0;
  const actions = Array.isArray(b.actions) ? b.actions.length : 0;
  return [
    { label: 'Account preconditions', value: none(accLines, 'none set') },
    { label: 'Network preconditions', value: none(netLines, 'none set') },
    { label: 'Updates', value: none(upLines, 'no updates') },
    { label: 'Permission changes', value: up.permissions ? 'sets new permissions' : 'none' },
    { label: 'Events / actions', value: `${events} event${events === 1 ? '' : 's'} · ${actions} action${actions === 1 ? '' : 's'}` },
  ];
}

export const isDefaultToken = (id: string) => id === DEFAULT_TOKEN_ID || id === 'default';
