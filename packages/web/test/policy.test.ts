import { describe, expect, it } from 'vitest';
import { checkCustomEndpoint, customUrlAllowed, isPrivateAddress } from '../lib/server/policy';

const prod = { NODE_ENV: 'production' };
const on = { NODE_ENV: 'production', PREMORTEM_ALLOW_CUSTOM_URL: '1' };
const resolveTo = (...ips: string[]) => async () => ips;

describe('isPrivateAddress', () => {
  it.each(['127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '::1', '::', 'fc00::1', 'fd12::1', 'fe80::1', '::ffff:127.0.0.1', '::ffff:10.0.0.1'])(
    '%s is private',
    (ip) => expect(isPrivateAddress(ip)).toBe(true)
  );
  it.each(['8.8.8.8', '1.1.1.1', '172.15.0.1', '172.32.0.1', '100.63.0.1', '2606:4700:4700::1111', '::ffff:8.8.8.8'])('%s is public', (ip) =>
    expect(isPrivateAddress(ip)).toBe(false)
  );
});

describe('checkCustomEndpoint (SSRF guard)', () => {
  it('is off by default in production', async () => {
    expect(customUrlAllowed(prod)).toBe(false);
    expect(await checkCustomEndpoint('https://example.com/graphql', prod, resolveTo('93.184.216.34'))).toMatchObject({ ok: false });
  });
  it('is on in development', () => expect(customUrlAllowed({ NODE_ENV: 'development' })).toBe(true));
  it('accepts a public https endpoint when enabled', async () => {
    expect(await checkCustomEndpoint('https://node.example.com/graphql', on, resolveTo('93.184.216.34'))).toEqual({ ok: true, url: 'https://node.example.com/graphql' });
  });
  it.each([
    ['not a url', 'not a valid URL'],
    ['ftp://example.com/x', 'http(s)'],
    ['https://user:pw@example.com/x', 'credentials'],
    ['http://example.com/x', 'https'],
    ['https://127.0.0.1/graphql', 'private or local'],
    ['https://[::1]/graphql', 'private or local'],
    ['https://169.254.169.254/latest/meta-data', 'private or local'],
  ])('refuses %s', async (url, why) => {
    const r = await checkCustomEndpoint(url, on, resolveTo('93.184.216.34'));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toContain(why);
  });
  it('refuses a name that resolves to a private address, even if one answer is public', async () => {
    expect(await checkCustomEndpoint('https://sneaky.example.com/x', on, resolveTo('93.184.216.34', '10.0.0.5'))).toMatchObject({ ok: false });
  });
  it('refuses a name it cannot resolve', async () => {
    const r = await checkCustomEndpoint('https://nope.example.com/x', on, async () => {
      throw new Error('ENOTFOUND');
    });
    expect(r).toMatchObject({ ok: false });
  });
  it('allows private addresses only when explicitly enabled', async () => {
    const lab = { ...on, PREMORTEM_ALLOW_PRIVATE_ENDPOINTS: '1' };
    expect(await checkCustomEndpoint('http://127.0.0.1:3085/graphql', lab)).toEqual({ ok: true, url: 'http://127.0.0.1:3085/graphql' });
  });
});
