// The built executable, exactly as CI would run it.
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const bin = fileURLToPath(new URL('../bin/premortem.js', import.meta.url));
const K = 'B62qpVMpzoXj6ZcvdfNCb32SJRgva5UaCaaeju5GWWmUdZk9q8PR8h7';
// parses fine, so the first thing that can go wrong is the network
const SHAPE_OK = JSON.stringify({ feePayer: { body: { publicKey: K, fee: '1', nonce: '0', validUntil: null }, authorization: null }, accountUpdates: [], memo: '' });

const run = (args: string[], input?: string) =>
  spawnSync('node', [bin, ...args], { input, encoding: 'utf8', timeout: 60_000, env: { ...process.env, NO_COLOR: '1' } });

beforeAll(() => {
  execFileSync('pnpm', ['build'], { cwd: root, stdio: 'pipe' });
}, 300_000);

describe('premortem binary', () => {
  it('prints its version', () => {
    const r = run(['--version']);
    expect(r.status).toBe(0);
    expect(r.stdout.trim()).toMatch(/^\d+\.\d+\.\d+/);
  });

  it('prints help and documents the exit codes', () => {
    const r = run(['--help']);
    expect(r.status).toBe(0);
    expect(r.stdout).toMatch(/0\s+the transaction would succeed/);
    expect(r.stdout).toMatch(/2\s+tool error/);
  });

  it('exits 2 with a usage message when --network is missing', () => {
    const r = run(['check', 'x.json']);
    expect(r.status).toBe(2);
    expect(r.stderr).toContain('missing --network');
  });

  it('exits 2 for input that is not JSON, read from stdin', () => {
    const r = run(['check', '-', '--network', 'devnet'], 'nope');
    expect(r.status).toBe(2);
    expect(r.stderr).toContain('not valid JSON');
  });

  it('exits 2 and says so in JSON when the network is unreachable', () => {
    const r = run(['check', '-', '--network', 'http://127.0.0.1:9/graphql', '--json'], SHAPE_OK);
    expect(r.status).toBe(2);
    const d = JSON.parse(r.stdout);
    expect(d).toMatchObject({ schemaVersion: 1, status: 'error', exitCode: 2 });
    expect(d.error.kind).toBe('network');
  });

  it('finishes instead of hanging on o1js worker threads', () => {
    const t = Date.now();
    run(['--version']);
    expect(Date.now() - t).toBeLessThan(15_000);
  });
});
