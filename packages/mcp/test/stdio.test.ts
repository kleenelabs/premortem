// The real server as a child process, spoken to over stdio the way Claude Code does.
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const bin = fileURLToPath(new URL('../bin/premortem-mcp.js', import.meta.url));
let client: Client;

beforeAll(async () => {
  execFileSync('pnpm', ['build'], { cwd: root, stdio: 'pipe' });
  const env = Object.fromEntries(Object.entries(process.env).filter(([, v]) => v !== undefined)) as Record<string, string>;
  delete env.PREMORTEM_MCP_ALLOW_CUSTOM_URL;
  client = new Client({ name: 'stdio-test', version: '0' });
  await client.connect(new StdioClientTransport({ command: 'node', args: [bin], env }));
}, 300_000);
afterAll(async () => {
  await client?.close();
});

describe('premortem-mcp over stdio', () => {
  it('introduces itself and lists its tools', async () => {
    expect(client.getServerVersion()?.name).toBe('premortem');
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(['explain_failure', 'get_transaction', 'simulate_transaction']);
  });

  it('explains a failure code (no network needed)', async () => {
    const r: any = await client.callTool({ name: 'explain_failure', arguments: { code: 'Update_not_permitted_permissions' } });
    expect(r.isError).toBeFalsy();
    expect(r.content[0].text).toMatch(/setPermissions/);
  });

  it('refuses a custom endpoint by default, as a tool error, without touching the network', async () => {
    const r: any = await client.callTool({ name: 'simulate_transaction', arguments: { transaction: '{}', network: 'http://127.0.0.1:9/graphql' } });
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toMatch(/Custom endpoints are disabled/);
  });

  it('turns a transaction that is not a zkApp transaction into a tool error with the reason', async () => {
    const r: any = await client.callTool({ name: 'simulate_transaction', arguments: { transaction: 'nope', network: 'mainnet' } });
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toMatch(/not valid JSON/);
  });

  it('rejects arguments that do not fit the schema', async () => {
    const r: any = await client.callTool({ name: 'explain_failure', arguments: {} }).catch((e) => ({ isError: true, content: [{ text: String(e) }] }));
    expect(r.isError).toBe(true);
  });
});
