import { PremortemError, looksLikeHash, resolveEndpoints, simulate as coreSimulate, simulateByHash as coreSimulateByHash } from '@premortem/core';
import type { SimulateOptions, SimulationResult, StateSource } from '@premortem/core';
import type { Network } from '../format';
import { checkCustomEndpoint, PolicyEnv } from './policy';

export const LIMITS = {
  /** the largest request body we read */
  bodyBytes: 1_000_000,
  /** simulations running or waiting; more are turned away instead of queued without end */
  inFlight: 6,
};

export type WireEvent =
  | { type: 'stage'; stage: 'fetch' | 'mirror' | 'apply' }
  | { type: 'result'; result: unknown; /** the transaction JSON, when the server loaded it by hash */ tx?: string }
  | { type: 'error'; kind: string; message: string; endpoints?: string[] };

export interface HandlerDeps {
  env: PolicyEnv;
  getDemoSource: () => Promise<StateSource>;
  simulate?: (tx: string, opts: SimulateOptions) => Promise<unknown>;
  simulateByHash?: (hash: string, opts: SimulateOptions & { network: NonNullable<SimulateOptions['network']> }) => Promise<{ result: SimulationResult | unknown; tx: string }>;
  /** for tests */
  resolve?: (host: string) => Promise<string[]>;
}

let inFlight = 0;
export const currentInFlight = () => inFlight;

const json = (status: number, kind: string, message: string) =>
  new Response(JSON.stringify({ type: 'error', kind, message } satisfies WireEvent), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });

function parseNetwork(x: unknown): Network | null {
  if (!x || typeof x !== 'object') return null;
  const n = x as { kind?: unknown; url?: unknown };
  if (n.kind === 'mainnet' || n.kind === 'devnet' || n.kind === 'demo') return { kind: n.kind };
  if (n.kind === 'custom' && typeof n.url === 'string') return { kind: 'custom', url: n.url };
  return null;
}

/**
 * POST /api/simulate. Request: `{ tx: string | hash: string, network: {kind:'mainnet'|'devnet'|'demo'} | {kind:'custom', url} }`.
 * Response: NDJSON events (stage..., then result or error). Nothing about the transaction is logged or kept.
 */
export async function handleSimulate(req: Request, deps: HandlerDeps): Promise<Response> {
  const text = await req.text();
  if (text.length > LIMITS.bodyBytes) return json(413, 'too-large', 'The transaction is too large (limit 1 MB).');

  let body: { tx?: unknown; hash?: unknown; network?: unknown };
  try {
    body = JSON.parse(text);
  } catch {
    return json(400, 'usage', 'The request body is not JSON.');
  }
  const byHash = typeof body.hash === 'string';
  if (byHash && !looksLikeHash(body.hash as string)) return json(400, 'usage', '"hash" does not look like a Mina transaction hash.');
  if (!byHash && (typeof body.tx !== 'string' || body.tx.trim() === '')) return json(400, 'usage', 'Missing "tx": the transaction JSON as a string (or "hash").');
  const network = parseNetwork(body.network);
  if (!network) return json(400, 'usage', 'Missing or unknown "network".');
  if (byHash && network.kind === 'demo') return json(400, 'usage', 'The demo chain has no transaction hashes. Use mainnet, devnet or a custom endpoint.');

  let endpoints: string[] = [];
  let source: StateSource | undefined;
  try {
    if (network.kind === 'demo') {
      source = await deps.getDemoSource();
    } else if (network.kind === 'custom') {
      const ok = await checkCustomEndpoint(network.url, deps.env, deps.resolve);
      if (!ok.ok) return json(403, 'forbidden', ok.reason);
      endpoints = [ok.url];
    } else {
      endpoints = resolveEndpoints(network.kind);
    }
  } catch (e) {
    return json(400, 'usage', e instanceof PremortemError ? e.message : 'Could not set up the network.');
  }

  if (inFlight >= LIMITS.inFlight) return json(429, 'busy', 'The server is busy. Try again in a few seconds.');
  inFlight++;

  const run = deps.simulate ?? ((tx: string, o: SimulateOptions) => coreSimulate(tx, o));
  const runByHash = deps.simulateByHash ?? ((h: string, o: SimulateOptions & { network: NonNullable<SimulateOptions['network']> }) => coreSimulateByHash(h, o));
  const enc = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let open = true;
      const send = (e: WireEvent) => {
        if (!open) return;
        try {
          controller.enqueue(enc.encode(JSON.stringify(e) + '\n'));
        } catch {
          open = false; // the client went away
        }
      };
      try {
        if (byHash) {
          send({ type: 'stage', stage: 'fetch' }); // looking the transaction up is part of fetching
          const found = await runByHash((body.hash as string).trim(), {
            network: { graphql: endpoints },
            onProgress: (stage) => send({ type: 'stage', stage }),
          });
          send({ type: 'result', result: found.result, tx: found.tx });
        } else {
          const result = await run(body.tx as string, {
            ...(source ? { source } : { network: { graphql: endpoints } }),
            onProgress: (stage) => send({ type: 'stage', stage }),
          });
          send({ type: 'result', result });
        }
      } catch (e) {
        if (e instanceof PremortemError) {
          send({ type: 'error', kind: e.kind, message: e.message, endpoints: e.kind === 'network' ? endpoints : undefined });
        } else {
          // log the kind only: messages can quote parts of the transaction
          console.error('premortem: internal error while simulating:', (e as Error)?.name ?? 'Error');
          send({ type: 'error', kind: 'internal', message: `${(e as Error)?.name ?? 'Error'}: ${(e as Error)?.message ?? 'unknown'}` });
        }
      } finally {
        inFlight--;
        if (open) {
          try {
            controller.close();
          } catch {
            /* already closed */
          }
        }
      }
    },
  });

  return new Response(stream, {
    status: 200,
    headers: { 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' },
  });
}
