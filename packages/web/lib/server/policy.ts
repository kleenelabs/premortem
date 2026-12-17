import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

export interface PolicyEnv {
  NODE_ENV?: string;
  PREMORTEM_ALLOW_CUSTOM_URL?: string;
  PREMORTEM_ALLOW_PRIVATE_ENDPOINTS?: string;
}

export type PolicyResult = { ok: true; url: string } | { ok: false; reason: string };

/** True for loopback, private, link-local, CGNAT, unique-local and the cloud metadata address. */
export function isPrivateAddress(ip: string): boolean {
  const v = isIP(ip);
  if (v === 4) {
    const [a, b] = ip.split('.').map(Number) as [number, number, number, number];
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) || // CGNAT
      (a === 169 && b === 254) || // link-local, cloud metadata
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 192 && b === 0) ||
      a >= 224 // multicast and reserved
    );
  }
  if (v === 6) {
    const x = ip.toLowerCase();
    if (x === '::' || x === '::1') return true;
    if (x.startsWith('::ffff:')) return isPrivateAddress(x.slice(7)); // IPv4-mapped
    return /^f[cd]/.test(x) || /^fe[89ab]/.test(x) || x.startsWith('ff');
  }
  return true; // not an IP: callers must resolve names first
}

export function customUrlAllowed(env: PolicyEnv): boolean {
  return env.PREMORTEM_ALLOW_CUSTOM_URL === '1' || env.NODE_ENV === 'development';
}

function privateAllowed(env: PolicyEnv): boolean {
  return env.PREMORTEM_ALLOW_PRIVATE_ENDPOINTS === '1' || env.NODE_ENV === 'development';
}

/**
 * Custom endpoints make the server fetch a URL a stranger chose (SSRF). Off unless enabled, and even
 * then names are resolved and private addresses refused. (A name that changes its answer between this
 * check and the fetch is not covered: run hosted instances with egress filtering as well.)
 */
export async function checkCustomEndpoint(
  raw: string,
  env: PolicyEnv,
  resolve: (host: string) => Promise<string[]> = async (h) => (await lookup(h, { all: true })).map((a) => a.address)
): Promise<PolicyResult> {
  if (!customUrlAllowed(env)) return { ok: false, reason: 'Custom GraphQL endpoints are disabled on this server.' };
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return { ok: false, reason: 'The custom endpoint is not a valid URL.' };
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return { ok: false, reason: 'The custom endpoint must be an http(s) URL.' };
  if (u.username || u.password) return { ok: false, reason: 'The custom endpoint must not contain credentials.' };
  if (privateAllowed(env)) return { ok: true, url: u.toString() };
  if (u.protocol === 'http:') return { ok: false, reason: 'The custom endpoint must use https.' };

  const host = u.hostname.replace(/^\[|\]$/g, '');
  let addrs: string[];
  if (isIP(host)) addrs = [host];
  else {
    try {
      addrs = await resolve(host);
    } catch {
      return { ok: false, reason: `Could not resolve ${host}.` };
    }
  }
  if (addrs.length === 0 || addrs.some(isPrivateAddress)) {
    return { ok: false, reason: 'The custom endpoint points at a private or local address, which is not allowed.' };
  }
  return { ok: true, url: u.toString() };
}
