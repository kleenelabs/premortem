import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import {
  PremortemError,
  describeCode,
  findTransaction,
  resolveEndpoints,
  simulate as coreSimulate,
  simulateByHash as coreSimulateByHash,
} from '@premortem/core';
import type { FoundTransaction, SimulationResult } from '@premortem/core';
import { formatReport } from './report.js';

export interface ServerDeps {
  simulate: (tx: string, opts: { network: string | { graphql: string[] } }) => Promise<SimulationResult>;
  simulateByHash: (hash: string, opts: { network: string | { graphql: string[] } }) => Promise<{ result: SimulationResult; tx: string }>;
  findTransaction: (hash: string, endpoints: string[]) => Promise<FoundTransaction>;
  env: Record<string, string | undefined>;
  version: string;
}

export const defaultDeps = (version: string): ServerDeps => ({
  simulate: (tx, o) => coreSimulate(tx, o),
  simulateByHash: (h, o) => coreSimulateByHash(h, o),
  findTransaction,
  env: process.env,
  version,
});

const MAX_TX_BYTES = 1_000_000;

const network = z
  .string()
  .min(1)
  .describe('"mainnet", "devnet", or (only if the server owner enabled it) the URL of a Mina node GraphQL endpoint.');

/** The caller is a model that can be talked into things: it may name mainnet or devnet, other URLs only if enabled. */
function resolveNetwork(n: string, env: ServerDeps['env']): string {
  if (n === 'mainnet' || n === 'devnet') return n;
  if (/^https?:\/\//.test(n)) {
    if (env.PREMORTEM_MCP_ALLOW_CUSTOM_URL === '1') return n;
    throw new PremortemError('Custom endpoints are disabled for this server. Use "mainnet" or "devnet". (The owner can enable them with PREMORTEM_MCP_ALLOW_CUSTOM_URL=1.)', 'invalid-input');
  }
  throw new PremortemError(`Unknown network "${n.slice(0, 60)}". Use "mainnet" or "devnet".`, 'invalid-input');
}

const text = (t: string, extra: Record<string, unknown> = {}) => ({ content: [{ type: 'text' as const, text: t }], ...extra });
const failure = (kind: string, message: string) => ({
  isError: true as const,
  content: [{ type: 'text' as const, text: `premortem could not do this (${kind}): ${message}` }],
});

function asToolError(e: unknown) {
  if (e instanceof PremortemError) return failure(e.kind, e.message);
  return failure('internal', `${(e as Error)?.name ?? 'Error'}: ${(e as Error)?.message ?? 'unknown'}`);
}

export function createServer(deps: ServerDeps): McpServer {
  const server = new McpServer({ name: 'premortem', version: deps.version });

  server.registerTool(
    'simulate_transaction',
    {
      title: 'Simulate a Mina zkApp transaction',
      description:
        'Simulate a Mina zkApp transaction against the real, current state of mainnet or devnet BEFORE it is sent, and explain why it would fail ' +
        '(which account update, which field, expected vs actual, likely cause, fix). Give either `transaction` (the output of o1js `tx.toJSON()`) or `hash` ' +
        '(a transaction hash; looked up in the node pool and the last ~14 hours of blocks). ' +
        'Proofs and signatures are NOT verified. The report lists everything that was assumed or changed. ' +
        'A result of "NO VERDICT" is not a success: say so to the user. A transaction that is already included in a block is replayed against today\'s state, so it will fail for reasons that come from having been applied.',
      inputSchema: {
        transaction: z.string().optional().describe('The transaction JSON (output of tx.toJSON()) as a string.'),
        hash: z.string().optional().describe('A Mina transaction hash, instead of `transaction`.'),
        network,
      },
      annotations: { title: 'Simulate a Mina zkApp transaction', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async ({ transaction, hash, network: n }) => {
      try {
        if (!transaction === !hash) return failure('invalid-input', 'Give exactly one of `transaction` and `hash`.');
        if (transaction !== undefined && transaction.length > MAX_TX_BYTES) return failure('invalid-input', 'The transaction is too large (limit 1 MB).');
        const net = resolveNetwork(n, deps.env);
        const result = hash ? (await deps.simulateByHash(hash, { network: net })).result : await deps.simulate(transaction!, { network: net });
        return text(formatReport(result), { structuredContent: { status: result.status, result } });
      } catch (e) {
        return asToolError(e);
      }
    }
  );

  server.registerTool(
    'explain_failure',
    {
      title: 'Explain a Mina transaction failure code',
      description:
        'Explain a Mina ledger failure code (for example `Account_app_state_precondition_unsatisfied` or `Update_not_permitted_app_state`) copied from a node, ' +
        'an explorer or a log: what it means, the usual causes and how to fix it. Works without a transaction. To explain a failure of a specific transaction, use simulate_transaction instead.',
      inputSchema: { code: z.string().min(1).max(200).describe('The failure code, in any capitalisation; a trailing detail like "(0)" is ignored.') },
      annotations: { title: 'Explain a Mina failure code', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ code }) => {
      const d = describeCode(code);
      if (!d.known) {
        const hint = d.suggestions.length ? ` Similar known codes: ${d.suggestions.join(', ')}.` : '';
        return text(`"${d.code}" is not a failure code premortem knows.${hint} ${d.likelyCause}`, { structuredContent: { known: false, code: d.code, suggestions: d.suggestions } });
      }
      return text(`## ${d.code}: ${d.title}\n\n${d.meaning}\n\nUsual cause: ${d.likelyCause}\n\nFix: ${d.fix}\n`, { structuredContent: { known: true, code: d.code, title: d.title, meaning: d.meaning, likelyCause: d.likelyCause, fix: d.fix } });
    }
  );

  server.registerTool(
    'get_transaction',
    {
      title: 'Load a Mina zkApp transaction by its hash',
      description:
        'Load a zkApp transaction by its hash as JSON (the same format as o1js `tx.toJSON()`). Looks in the node pool, then in the last ~290 blocks (about 14 hours); ' +
        'older transactions are not available. Tells whether it is pending or in which block, and the failure the chain recorded, if any.',
      inputSchema: { hash: z.string().min(1).describe('A Mina transaction hash.'), network },
      annotations: { title: 'Load a transaction by hash', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async ({ hash, network: n }) => {
      try {
        const net = resolveNetwork(n, deps.env);
        const f = await deps.findTransaction(hash, resolveEndpoints(net));
        const where = f.where === 'pool' ? 'pending in the node pool' : `in block ${f.block}${f.failedOnChain ? `, failed on chain: ${f.failedOnChain.join(', ')}` : ', succeeded on chain'}`;
        return text(`Transaction ${f.hash}: ${where}.\n\n${f.tx}`, { structuredContent: { hash: f.hash, where: f.where, block: f.block, failedOnChain: f.failedOnChain, transaction: JSON.parse(f.tx) } });
      } catch (e) {
        return asToolError(e);
      }
    }
  );

  return server;
}
