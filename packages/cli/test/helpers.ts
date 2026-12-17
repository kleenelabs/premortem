import type { SimulationResult } from '@premortem/core';
import type { CliIO } from '../src/run.js';

export function fakeResult(over: Partial<SimulationResult> = {}): SimulationResult {
  return {
    status: 'success',
    failures: [],
    accountUpdates: [
      { index: 0, publicKey: 'B62qpVMpzoXj6ZcvdfNCb32SJRgva5UaCaaeju5GWWmUdZk9q8PR8h7', tokenId: 'wSHV2S4qX9jFsLjQo8r1BsMLH2ZRKsZx6EJd1sbozGPieEC4Jf', authorization: 'signature', balanceChange: '-1 MINA', status: 'ok' },
    ],
    feePayer: { publicKey: 'B62qpVMpzoXj6ZcvdfNCb32SJRgva5UaCaaeju5GWWmUdZk9q8PR8h7', fee: '100000000', nonce: '3' },
    diff: [],
    preflight: [],
    normalizations: [{ kind: 'alias-keys', description: 'keys replaced', checkedIn: 'not-checked' }],
    assumptions: ['Proofs are not verified; they are assumed valid.'],
    limitations: [],
    meta: { source: 'test chain', blockchainLength: '100', globalSlotSinceGenesis: '200', o1js: '3.1.0', durationMs: 5 },
    ...over,
  };
}

export const failedResult = (): SimulationResult =>
  fakeResult({
    status: 'failed',
    failures: [
      {
        code: 'Account_app_state_precondition_unsatisfied',
        title: 'App state precondition not met',
        accountUpdate: 1,
        detail: 0,
        origin: 'ledger',
        explanation: {
          summary: 'AU #1 expected appState[0] to be 11, but the chain has 55.',
          expected: 'appState[0] = 11',
          actual: 'appState[0] = 55',
          likelyCause: 'Another transaction changed the state.',
          fix: 'Rebuild the transaction against the current chain state.',
        },
        cancelledAccountUpdates: [0],
      },
    ],
    accountUpdates: [
      { index: 0, publicKey: 'B62qpVMpzoXj6ZcvdfNCb32SJRgva5UaCaaeju5GWWmUdZk9q8PR8h7', tokenId: 'wSHV2S4qX9jFsLjQo8r1BsMLH2ZRKsZx6EJd1sbozGPieEC4Jf', authorization: 'signature', balanceChange: '-1 MINA', status: 'cancelled' },
      { index: 1, publicKey: 'B62qpVMpzoXj6ZcvdfNCb32SJRgva5UaCaaeju5GWWmUdZk9q8PR8h7', tokenId: 'wSHV2S4qX9jFsLjQo8r1BsMLH2ZRKsZx6EJd1sbozGPieEC4Jf', authorization: 'proof', balanceChange: '0 MINA', status: 'failed' },
    ],
  });

/** Captures output; `files` is a fake file system, `stdin` the piped input. */
export function makeIO(opts: { files?: Record<string, string>; stdin?: string; tty?: boolean; env?: Record<string, string> } = {}) {
  let out = '';
  let err = '';
  const io: CliIO = {
    stdout: (s) => void (out += s),
    stderr: (s) => void (err += s),
    readStdin: async () => opts.stdin ?? '',
    readFile: (p) => {
      if (opts.files && p in opts.files) return opts.files[p]!;
      throw new Error(`ENOENT: no such file ${p}`);
    },
    isTTY: opts.tty ?? false,
    env: opts.env ?? {},
  };
  return { io, out: () => out, err: () => err };
}
