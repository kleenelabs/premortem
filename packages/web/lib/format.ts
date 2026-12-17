export const DEFAULT_TOKEN_ID = 'wSHV2S4qX9jFsLjQo8r1BsMLH2ZRKsZx6EJd1sbozGPieEC4Jf';
const MINA = 1_000_000_000n;

/** Nanomina (string or bigint) -> "1.5 MINA". Same rules as the CLI. */
export function formatMina(nanomina: string | bigint): string {
  const n = BigInt(nanomina);
  const neg = n < 0n;
  const abs = neg ? -n : n;
  const frac = (abs % MINA).toString().padStart(9, '0').replace(/0+$/, '');
  return `${neg ? '-' : ''}${abs / MINA}${frac ? '.' + frac : ''} MINA`;
}

export function shortKey(pk: string): string {
  return pk.length > 14 ? `${pk.slice(0, 6)}…${pk.slice(-4)}` : pk;
}

export function tokenLabel(tokenId: string): string {
  if (tokenId === DEFAULT_TOKEN_ID || tokenId === 'default') return 'MINA';
  return `${tokenId.slice(0, 4)}…${tokenId.slice(-4)} · custom token`;
}

/** A readable name for a network selection. */
export function networkName(n: Network): string {
  return n.kind === 'custom' ? 'custom endpoint' : n.kind === 'demo' ? 'demo chain' : n.kind;
}

export type Network = { kind: 'mainnet' } | { kind: 'devnet' } | { kind: 'demo' } | { kind: 'custom'; url: string };
