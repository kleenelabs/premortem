import { parseArgs } from 'node:util';
import { PremortemError, looksLikeHash, simulate as coreSimulate, simulateByHash as coreSimulateByHash } from '@premortem/core';
import type { SimulationResult } from '@premortem/core';
import { palette } from './ansi.js';
import { formatHuman } from './format.js';

export interface CliIO {
  stdout(s: string): void;
  stderr(s: string): void;
  readStdin(): Promise<string>;
  readFile(path: string): string;
  isTTY: boolean;
  env: Record<string, string | undefined>;
}

export interface CliDeps {
  simulate: (tx: string, opts: { network: string }) => Promise<SimulationResult>;
  simulateByHash: (hash: string, opts: { network: string }) => Promise<{ result: SimulationResult }>;
  version: string;
}

export const EXIT = { SUCCESS: 0, FAILED: 1, TOOL_ERROR: 2 } as const;

const HELP = `premortem: simulate a Mina zkApp transaction against real chain state before you send it,
and explain why it would fail.

Usage
  premortem check <file> --network <mainnet|devnet|url> [options]
  premortem check - --network devnet < tx.json      read the transaction from stdin
  premortem check --hash <tx hash> --network mainnet   load a transaction by its hash

<file> is the output of tx.toJSON(). A hash is looked up in the node's pool and in the blocks the node
still holds (about 14 hours); older transactions need an archive source, which is not available.

Options
  -n, --network <name|url>   mainnet, devnet, or a GraphQL endpoint URL (required)
      --hash <hash>          load the transaction by its hash instead of reading a file
      --json                 print one machine-readable JSON document instead of text
  -v, --verbose              also show pre-flight checks and every change
      --no-color             no colors (also off when not a terminal or NO_COLOR is set)
  -h, --help                 show this help
      --version              show the version

Exit codes
  0  the transaction would succeed
  1  the transaction would fail (the reason is printed)
  2  tool error, or no verdict possible (bad input, network error, unsupported
     transaction). Treat 2 as "stop", never as "ok".
`;

type Envelope = {
  schemaVersion: 1;
  status: 'success' | 'failed' | 'unsupported' | 'error';
  exitCode: 0 | 1 | 2;
  result: SimulationResult | null;
  error: { kind: string; message: string } | null;
};

export async function runCli(argv: string[], io: CliIO, deps?: Partial<CliDeps>): Promise<number> {
  const d: CliDeps = {
    simulate: (tx, opts) => coreSimulate(tx, opts),
    simulateByHash: (hash, opts) => coreSimulateByHash(hash, opts),
    version: '0.0.0',
    ...deps,
  };

  let values: { [k: string]: string | boolean | undefined };
  let positionals: string[];
  try {
    ({ values, positionals } = parseArgs({
      args: argv,
      allowPositionals: true,
      strict: true,
      options: {
        network: { type: 'string', short: 'n' },
        hash: { type: 'string' },
        json: { type: 'boolean' },
        verbose: { type: 'boolean', short: 'v' },
        'no-color': { type: 'boolean' },
        help: { type: 'boolean', short: 'h' },
        version: { type: 'boolean' },
      },
    }));
  } catch (e) {
    io.stderr(`premortem: ${(e as Error).message}\nRun "premortem --help" for usage.\n`);
    return EXIT.TOOL_ERROR;
  }

  if (values.help) {
    io.stdout(HELP);
    return EXIT.SUCCESS;
  }
  if (values.version) {
    io.stdout(`${d.version}\n`);
    return EXIT.SUCCESS;
  }

  const json = !!values.json;
  const toolError = (kind: string, message: string, hint?: string): number => {
    if (json) {
      const env: Envelope = { schemaVersion: 1, status: 'error', exitCode: 2, result: null, error: { kind, message } };
      io.stdout(JSON.stringify(env, null, 2) + '\n');
    } else {
      io.stderr(`premortem: error: ${message}\n${hint ? hint + '\n' : ''}`);
    }
    return EXIT.TOOL_ERROR;
  };

  const [command, file, ...extra] = positionals;
  if (!command) {
    io.stderr(HELP);
    return EXIT.TOOL_ERROR;
  }
  if (command !== 'check') return toolError('usage', `unknown command "${command}"`, 'Run "premortem --help" for usage.');
  // a hash can be given as --hash or as the argument itself
  const hash = (values.hash as string | undefined) ?? (file && file !== '-' && looksLikeHash(file) ? file : undefined);
  if (!file && !hash) return toolError('usage', 'missing <file> or --hash', 'Usage: premortem check <file> --network <mainnet|devnet|url>');
  if (file && values.hash) return toolError('usage', 'give either a file or --hash, not both');
  if (extra.length) return toolError('usage', `unexpected argument "${extra[0]}"`);
  const network = values.network as string | undefined;
  if (!network) return toolError('usage', 'missing --network', 'Choose one: --network mainnet | devnet | <GraphQL URL>');

  let text = '';
  if (!hash) {
    try {
      text = file === '-' ? await io.readStdin() : io.readFile(file!);
    } catch (e) {
      return toolError('input', `cannot read ${file === '-' ? 'stdin' : `"${file}"`}: ${(e as Error).message}`);
    }
  }

  let result: SimulationResult;
  try {
    result = hash ? (await d.simulateByHash(hash, { network })).result : await d.simulate(text, { network });
  } catch (e) {
    if (e instanceof PremortemError) return toolError(e.kind, e.message);
    const err = e as Error;
    return toolError('internal', `unexpected error: ${err.message}`, values.verbose ? err.stack : 'Re-run with --verbose for a stack trace.');
  }

  const exitCode = result.status === 'success' ? EXIT.SUCCESS : result.status === 'failed' ? EXIT.FAILED : EXIT.TOOL_ERROR;
  if (json) {
    const env: Envelope = { schemaVersion: 1, status: result.status, exitCode, result, error: null };
    io.stdout(JSON.stringify(env, null, 2) + '\n');
  } else {
    const color = !values['no-color'] && !io.env.NO_COLOR && (io.isTTY || !!io.env.FORCE_COLOR);
    io.stdout(formatHuman(result, palette(color), { verbose: !!values.verbose }));
  }
  return exitCode;
}
