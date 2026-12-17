import { describe, expect, it } from 'vitest';
import { PremortemError } from '@premortem/core';
import { EXIT, runCli } from '../src/run.js';
import { failedResult, fakeResult, makeIO } from './helpers.js';

const TX = '{"feePayer":{}}';
const ok = (r = fakeResult()) => async () => r;

describe('exit codes (F7)', () => {
  it('0 when the transaction would succeed', async () => {
    const c = makeIO({ files: { 'tx.json': TX } });
    expect(await runCli(['check', 'tx.json', '--network', 'devnet'], c.io, { simulate: ok() })).toBe(0);
    expect(c.out()).toContain('SUCCESS');
  });
  it('1 when it would fail', async () => {
    const c = makeIO({ files: { 'tx.json': TX } });
    expect(await runCli(['check', 'tx.json', '--network', 'devnet'], c.io, { simulate: ok(failedResult()) })).toBe(1);
    expect(c.out()).toContain('FAILED');
  });
  it('2 when there is no verdict (unsupported): never green', async () => {
    const c = makeIO({ files: { 'tx.json': TX } });
    const r = fakeResult({ status: 'unsupported', limitations: ['x'] });
    expect(await runCli(['check', 'tx.json', '--network', 'devnet'], c.io, { simulate: ok(r) })).toBe(2);
  });
  it('2 on invalid input', async () => {
    const c = makeIO({ files: { 'tx.json': 'nope' } });
    const code = await runCli(['check', 'tx.json', '--network', 'devnet'], c.io, {
      simulate: async () => {
        throw new PremortemError('The transaction is not valid JSON', 'invalid-input');
      },
    });
    expect(code).toBe(2);
    expect(c.err()).toContain('not valid JSON');
  });
  it('2 on a network error', async () => {
    const c = makeIO({ files: { 'tx.json': TX } });
    const code = await runCli(['check', 'tx.json', '--network', 'devnet'], c.io, {
      simulate: async () => {
        throw new PremortemError('Could not fetch the last block', 'network');
      },
    });
    expect(code).toBe(2);
  });
  it('2 on an unexpected exception, without a stack unless --verbose', async () => {
    const boom = async () => {
      throw new Error('boom');
    };
    const quiet = makeIO({ files: { 'tx.json': TX } });
    expect(await runCli(['check', 'tx.json', '--network', 'devnet'], quiet.io, { simulate: boom })).toBe(2);
    expect(quiet.err()).toContain('unexpected error: boom');
    expect(quiet.err()).not.toContain('at ');
    const loud = makeIO({ files: { 'tx.json': TX } });
    await runCli(['check', 'tx.json', '--network', 'devnet', '--verbose'], loud.io, { simulate: boom });
    expect(loud.err()).toContain('at ');
  });
  it('exposes the codes', () => {
    expect(EXIT).toEqual({ SUCCESS: 0, FAILED: 1, TOOL_ERROR: 2 });
  });
});

describe('usage', () => {
  it('help exits 0, version exits 0', async () => {
    const h = makeIO();
    expect(await runCli(['--help'], h.io)).toBe(0);
    expect(h.out()).toContain('Exit codes');
    const v = makeIO();
    expect(await runCli(['--version'], v.io, { version: '1.2.3' })).toBe(0);
    expect(v.out()).toBe('1.2.3\n');
  });
  it.each([
    [[], 'no command'],
    [['bogus'], 'unknown command'],
    [['check'], 'missing file'],
    [['check', 'tx.json'], 'missing network'],
    [['check', 'tx.json', '--network', 'devnet', 'extra'], 'extra argument'],
    [['check', 'tx.json', '--nope'], 'unknown flag'],
  ])('exits 2 for %j (%s)', async (argv) => {
    const c = makeIO({ files: { 'tx.json': TX } });
    expect(await runCli(argv as string[], c.io, { simulate: ok() })).toBe(2);
  });
  it('exits 2 when the file cannot be read', async () => {
    const c = makeIO();
    expect(await runCli(['check', 'missing.json', '--network', 'devnet'], c.io, { simulate: ok() })).toBe(2);
    expect(c.err()).toContain('cannot read "missing.json"');
  });
  it('reads from stdin with "-"', async () => {
    const c = makeIO({ stdin: TX });
    let seen = '';
    await runCli(['check', '-', '--network', 'devnet'], c.io, {
      simulate: async (tx) => {
        seen = tx;
        return fakeResult();
      },
    });
    expect(seen).toBe(TX);
  });
  it('passes the network through', async () => {
    const c = makeIO({ files: { 'tx.json': TX } });
    let net = '';
    await runCli(['check', 'tx.json', '-n', 'https://example.test/graphql'], c.io, {
      simulate: async (_t, o) => {
        net = o.network;
        return fakeResult();
      },
    });
    expect(net).toBe('https://example.test/graphql');
  });
});

const HASH = '5Jtgz9cWhDpNxhZmYM7GgemmiaUsCRgYrpJVzSbUur7vdRnEa1Jm';

describe('--hash', () => {
  it('loads the transaction by its hash', async () => {
    const c = makeIO();
    let seen: unknown;
    const code = await runCli(['check', '--hash', HASH, '--network', 'mainnet'], c.io, {
      simulateByHash: async (h, o) => {
        seen = [h, o.network];
        return { result: fakeResult() };
      },
    });
    expect(code).toBe(0);
    expect(seen).toEqual([HASH, 'mainnet']);
  });
  it('treats a hash given as the argument as a hash, not as a file', async () => {
    const c = makeIO();
    let hashed = '';
    await runCli(['check', HASH, '--network', 'mainnet'], c.io, {
      simulateByHash: async (h) => {
        hashed = h;
        return { result: fakeResult() };
      },
    });
    expect(hashed).toBe(HASH);
  });
  it('refuses a file together with --hash', async () => {
    const c = makeIO({ files: { 'tx.json': TX } });
    expect(await runCli(['check', 'tx.json', '--hash', HASH, '--network', 'mainnet'], c.io)).toBe(2);
    expect(c.err()).toContain('either a file or --hash');
  });
  it('exits 2 with the reason when the node does not have it', async () => {
    const c = makeIO();
    const code = await runCli(['check', '--hash', HASH, '--network', 'mainnet'], c.io, {
      simulateByHash: async () => {
        throw new PremortemError('Transaction is not in the last 290 blocks (about 14 hours).', 'not-found');
      },
    });
    expect(code).toBe(2);
    expect(c.err()).toContain('290 blocks');
  });
  it('puts where the transaction came from into the JSON result', async () => {
    const c = makeIO();
    const result = fakeResult({ transaction: { hash: HASH, where: 'block', block: 582372 } });
    await runCli(['check', '--hash', HASH, '--network', 'mainnet', '--json'], c.io, { simulateByHash: async () => ({ result }) });
    expect(JSON.parse(c.out()).result.transaction).toEqual({ hash: HASH, where: 'block', block: 582372 });
  });
  it('says in the text where it came from', async () => {
    const c = makeIO();
    const result = fakeResult({ transaction: { hash: HASH, where: 'block', block: 582372 } });
    await runCli(['check', '--hash', HASH, '--network', 'mainnet'], c.io, { simulateByHash: async () => ({ result }) });
    expect(c.out()).toContain(`transaction ${HASH} · in block 582372`);
  });
});

describe('--json', () => {
  const parse = (s: string) => JSON.parse(s);
  it('wraps a result in a versioned envelope', async () => {
    const c = makeIO({ files: { 'tx.json': TX } });
    const code = await runCli(['check', 'tx.json', '--network', 'devnet', '--json'], c.io, { simulate: ok(failedResult()) });
    const d = parse(c.out());
    expect(code).toBe(1);
    expect(d).toMatchObject({ schemaVersion: 1, status: 'failed', exitCode: 1, error: null });
    expect(d.result.failures[0].code).toBe('Account_app_state_precondition_unsatisfied');
    expect(c.out().trim().split('\n').length).toBeGreaterThan(1); // pretty printed, still one document
  });
  it('prints errors as JSON too, on stdout, with the same envelope', async () => {
    const c = makeIO({ files: { 'tx.json': TX } });
    const code = await runCli(['check', 'tx.json', '--network', 'devnet', '--json'], c.io, {
      simulate: async () => {
        throw new PremortemError('Could not fetch the last block', 'network');
      },
    });
    expect(code).toBe(2);
    expect(parse(c.out())).toEqual({
      schemaVersion: 1,
      status: 'error',
      exitCode: 2,
      result: null,
      error: { kind: 'network', message: 'Could not fetch the last block' },
    });
    expect(c.err()).toBe('');
  });
  it('reports usage errors as JSON when --json is given', async () => {
    const c = makeIO();
    expect(await runCli(['check', '--json'], c.io)).toBe(2);
    expect(parse(c.out()).error.kind).toBe('usage');
  });
  it('unsupported keeps its result and exits 2', async () => {
    const c = makeIO({ files: { 'tx.json': TX } });
    const code = await runCli(['check', 'tx.json', '--network', 'devnet', '--json'], c.io, {
      simulate: ok(fakeResult({ status: 'unsupported', limitations: ['custom tokens'] })),
    });
    const d = parse(c.out());
    expect(code).toBe(2);
    expect(d.status).toBe('unsupported');
    expect(d.result.limitations).toEqual(['custom tokens']);
  });
});

describe('color', () => {
  const run = async (opts: Parameters<typeof makeIO>[0], extra: string[] = []) => {
    const c = makeIO({ files: { 'tx.json': TX }, ...opts });
    await runCli(['check', 'tx.json', '--network', 'devnet', ...extra], c.io, { simulate: ok(failedResult()) });
    return c.out();
  };
  it('is off when not a terminal', async () => expect(await run({ tty: false })).not.toMatch(/\u001b\[/));
  it('is on in a terminal', async () => expect(await run({ tty: true })).toMatch(/\u001b\[/));
  it('respects NO_COLOR and --no-color', async () => {
    expect(await run({ tty: true, env: { NO_COLOR: '1' } })).not.toMatch(/\u001b\[/);
    expect(await run({ tty: true }, ['--no-color'])).not.toMatch(/\u001b\[/);
  });
});
