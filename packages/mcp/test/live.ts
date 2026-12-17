// Manual check against the live network: npx tsx packages/mcp/test/live.ts <hash>
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const hash = process.argv[2]!;
const env = Object.fromEntries(Object.entries(process.env).filter(([, v]) => v !== undefined)) as Record<string, string>;
const client = new Client({ name: 'live-check', version: '0' });
await client.connect(new StdioClientTransport({ command: 'node', args: ['packages/mcp/bin/premortem-mcp.js'], env }));
const r: any = await client.callTool({ name: 'simulate_transaction', arguments: { hash, network: 'mainnet' } });
console.log('isError:', !!r.isError, '| structured status:', r.structuredContent?.status);
console.log(r.content[0].text.split('\n').slice(0, 24).join('\n'));
const g: any = await client.callTool({ name: 'get_transaction', arguments: { hash, network: 'mainnet' } });
console.log('\nget_transaction ->', g.content[0].text.split('\n')[0]);
await client.close();
process.exit(0);
