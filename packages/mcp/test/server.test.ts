import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { beforeEach, describe, expect, it } from 'vitest';
import { PremortemError } from '@premortem/core';
import { createServer, ServerDeps } from '../src/server.js';
import { failedResult, fakeResult } from '../../cli/test/helpers.js';

const HASH = '5Jtgz9cWhDpNxhZmYM7GgemmiaUsCRgYrpJVzSbUur7vdRnEa1Jm';
const calls: { fn: string; args: unknown[] }[] = [];

function deps(over: Partial<ServerDeps> = {}): ServerDeps {
  return {
    simulate: async (tx, o) => (calls.push({ fn: 'simulate', args: [tx, o.network] }), fakeResult()),
    simulateByHash: async (h, o) => (calls.push({ fn: 'simulateByHash', args: [h, o.network] }), { result: fakeResult({ transaction: { hash: h, where: 'block', block: 7 } }), tx: '{}' }),
    findTransaction: async (h) => ({ hash: h, tx: '{"feePayer":{},"accountUpdates":[]}', where: 'block', block: 582372 }),
    env: {},
    version: '9.9.9',
    ...over,
  };
}

async function connect(d: ServerDeps) {
  const [ct, st] = InMemoryTransport.createLinkedPair();
  await createServer(d).connect(st);
  const client = new Client({ name: 'test', version: '0' });
  await client.connect(ct);
  const call = async (name: string, args: Record<string, unknown>) => (await client.callTool({ name, arguments: args })) as { isError?: boolean; content: { type: string; text: string }[]; structuredContent?: any };
  return { client, call };
}
const textOf = (r: { content: { text: string }[] }) => r.content.map((c) => c.text).join('\n');

beforeEach(() => void (calls.length = 0));

describe('tools', () => {
  it('lists three tools, all read-only, each with a description that says what it does and does not do', async () => {
    const { client } = await connect(deps());
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(['explain_failure', 'get_transaction', 'simulate_transaction']);
    for (const t of tools) {
      expect(t.annotations?.readOnlyHint).toBe(true);
      expect(t.annotations?.destructiveHint).toBe(false);
      expect((t.description ?? '').length).toBeGreaterThan(80);
    }
    const sim = tools.find((t) => t.name === 'simulate_transaction')!;
    expect(sim.description).toMatch(/NOT verified/);
    expect(sim.description).toMatch(/not a success/);
  });
});

describe('simulate_transaction', () => {
  it('returns a readable report and the structured result', async () => {
    const { call } = await connect(deps());
    const r = await call('simulate_transaction', { transaction: '{"feePayer":{}}', network: 'mainnet' });
    expect(r.isError).toBeFalsy();
    expect(textOf(r)).toContain('# SUCCESS');
    expect(textOf(r)).toContain('NOT verified');
    expect(r.structuredContent.status).toBe('success');
    expect(calls).toEqual([{ fn: 'simulate', args: ['{"feePayer":{}}', 'mainnet'] }]);
  });

  it('a failing transaction is a result, not a tool error, with cause and fix', async () => {
    const { call } = await connect(deps({ simulate: async () => failedResult() }));
    const r = await call('simulate_transaction', { transaction: '{}', network: 'devnet' });
    expect(r.isError).toBeFalsy();
    const t = textOf(r);
    expect(t).toContain('# FAILED');
    expect(t).toContain('Account_app_state_precondition_unsatisfied');
    expect(t).toMatch(/expected: appState\[0\] = 11/);
    expect(t).toMatch(/fix: Rebuild the transaction/);
    expect(t).toMatch(/also cancelled .*AU #0/);
  });

  it('never presents "no verdict" as a success', async () => {
    const { call } = await connect(deps({ simulate: async () => fakeResult({ status: 'unsupported', limitations: ['custom token owner is not in the transaction'] }) }));
    const r = await call('simulate_transaction', { transaction: '{}', network: 'mainnet' });
    expect(r.isError).toBeFalsy();
    expect(textOf(r)).toContain('# NO VERDICT');
    expect(textOf(r)).toContain('NOT a success');
    expect(textOf(r)).not.toContain('# SUCCESS');
    expect(r.structuredContent.status).toBe('unsupported');
  });

  it('always lists what was changed and assumed', async () => {
    const { call } = await connect(deps());
    const t = textOf(await call('simulate_transaction', { transaction: '{}', network: 'mainnet' }));
    expect(t).toContain('Changed on the ledger copy (nothing is hidden)');
    expect(t).toContain('Assumptions');
  });

  it('looks a transaction up by hash', async () => {
    const { call } = await connect(deps());
    const r = await call('simulate_transaction', { hash: HASH, network: 'mainnet' });
    expect(calls).toEqual([{ fn: 'simulateByHash', args: [HASH, 'mainnet'] }]);
    expect(textOf(r)).toContain(`transaction ${HASH} (in block 7)`);
  });

  it.each([
    [{ network: 'mainnet' }, 'exactly one'],
    [{ transaction: '{}', hash: HASH, network: 'mainnet' }, 'exactly one'],
    [{ transaction: 'x'.repeat(1_000_001), network: 'mainnet' }, 'too large'],
    [{ transaction: '{}', network: 'solana' }, 'Unknown network'],
  ])('refuses %j as a tool error: %s', async (args, why) => {
    const { call } = await connect(deps());
    const r = await call('simulate_transaction', args as Record<string, unknown>);
    expect(r.isError).toBe(true);
    expect(textOf(r)).toContain(why);
    expect(calls).toEqual([]);
  });

  it('refuses custom endpoints unless the owner enabled them', async () => {
    const off = await connect(deps());
    const r = await off.call('simulate_transaction', { transaction: '{}', network: 'https://my.node/graphql' });
    expect(r.isError).toBe(true);
    expect(textOf(r)).toMatch(/Custom endpoints are disabled/);
    const on = await connect(deps({ env: { PREMORTEM_MCP_ALLOW_CUSTOM_URL: '1' } }));
    expect((await on.call('simulate_transaction', { transaction: '{}', network: 'https://my.node/graphql' })).isError).toBeFalsy();
    expect(calls).toEqual([{ fn: 'simulate', args: ['{}', 'https://my.node/graphql'] }]);
  });

  it('reports failures of the tool itself as tool errors with their kind', async () => {
    const net = await connect(deps({ simulate: async () => { throw new PremortemError('node unreachable', 'network'); } }));
    const r = await net.call('simulate_transaction', { transaction: '{}', network: 'mainnet' });
    expect(r.isError).toBe(true);
    expect(textOf(r)).toBe('premortem could not do this (network): node unreachable');
    const crash = await connect(deps({ simulate: async () => { throw new TypeError('boom'); } }));
    const c = await crash.call('simulate_transaction', { transaction: '{}', network: 'mainnet' });
    expect(c.isError).toBe(true);
    expect(textOf(c)).toContain('(internal): TypeError: boom');
    expect(textOf(c)).not.toMatch(/\n\s+at /);
  });
});

describe('explain_failure', () => {
  it('explains a code in any spelling, with meaning, cause and fix', async () => {
    const { call } = await connect(deps());
    for (const spelling of ['Account_app_state_precondition_unsatisfied', 'account app state precondition unsatisfied', 'ACCOUNT-APP-STATE-PRECONDITION-UNSATISFIED (0)']) {
      const r = await call('explain_failure', { code: spelling });
      expect(r.isError).toBeFalsy();
      expect(r.structuredContent).toMatchObject({ known: true, code: 'Account_app_state_precondition_unsatisfied' });
      expect(textOf(r)).toMatch(/Usual cause:/);
      expect(textOf(r)).toMatch(/Fix:/);
    }
  });
  it('says so, with similar codes, when it does not know the code', async () => {
    const { call } = await connect(deps());
    const r = await call('explain_failure', { code: 'Account_flux_precondition' });
    expect(r.structuredContent.known).toBe(false);
    expect(r.structuredContent.suggestions.length).toBeGreaterThan(0);
    expect(textOf(r)).toContain('is not a failure code premortem knows');
  });
  it('knows every code the engine can report', async () => {
    const { ALL_CODES } = await import('@premortem/core');
    const { call } = await connect(deps());
    for (const c of ALL_CODES) expect((await call('explain_failure', { code: c })).structuredContent.known, c).toBe(true);
  });
});

describe('get_transaction', () => {
  it('returns the transaction and where it is', async () => {
    const { call } = await connect(deps());
    const r = await call('get_transaction', { hash: HASH, network: 'mainnet' });
    expect(textOf(r)).toContain(`Transaction ${HASH}: in block 582372, succeeded on chain.`);
    expect(r.structuredContent).toMatchObject({ where: 'block', block: 582372, transaction: { feePayer: {}, accountUpdates: [] } });
  });
  it('turns "not found" into a tool error with the reason', async () => {
    const { call } = await connect(deps({ findTransaction: async () => { throw new PremortemError('not in the last 290 blocks', 'not-found'); } }));
    const r = await call('get_transaction', { hash: HASH, network: 'mainnet' });
    expect(r.isError).toBe(true);
    expect(textOf(r)).toContain('(not-found): not in the last 290 blocks');
  });
});
