/** Turn o1js values (Field, Bool, UInt, PublicKey, ...) into plain JSON-friendly data. */
export function plain(x: any): any {
  if (x === null || x === undefined) return x;
  if (typeof x === 'bigint') return x.toString();
  if (typeof x !== 'object') return x;
  // Bool and Field both have toBoolean(); only Bool has and/or/not
  if (typeof x.toBoolean === 'function' && typeof x.not === 'function' && typeof x.and === 'function') return x.toBoolean();
  if (typeof x.toBase58 === 'function') return x.toBase58();
  if (typeof x.toBigInt === 'function') return x.toBigInt().toString();
  // UInt32 / UInt64 / UInt8 only offer toString()
  if (/^U?Int\d*$/.test(x.constructor?.name ?? '') && typeof x.toString === 'function') return x.toString();
  if (Array.isArray(x)) return x.map(plain);
  return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, plain(v)]));
}

export const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export function shortKey(pk: string): string {
  return pk.length > 14 ? `${pk.slice(0, 6)}…${pk.slice(-4)}` : pk;
}

/** Deep-replace every string that is a key of `map`. Returns a new value. */
export function rewriteStrings(node: any, map: Map<string, string>): any {
  if (typeof node === 'string') return map.get(node) ?? node;
  if (Array.isArray(node)) return node.map((n) => rewriteStrings(n, map));
  if (node && typeof node === 'object') {
    return Object.fromEntries(Object.entries(node).map(([k, v]) => [k, rewriteStrings(v, map)]));
  }
  return node;
}

/** Replace every occurrence of a key of `map` inside free text. */
export function replaceInText(text: string, map: Map<string, string>): string {
  let out = text;
  for (const [from, to] of map) out = out.split(from).join(to);
  return out;
}

export const MINA = 1_000_000_000n;
export function formatMina(nanomina: string | bigint): string {
  const n = BigInt(nanomina);
  const neg = n < 0n;
  const abs = neg ? -n : n;
  const whole = abs / MINA;
  const frac = (abs % MINA).toString().padStart(9, '0').replace(/0+$/, '');
  return `${neg ? '-' : ''}${whole}${frac ? '.' + frac : ''} MINA`;
}
