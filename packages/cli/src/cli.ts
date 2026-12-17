import { readFileSync } from 'node:fs';
import { runCli } from './run.js';

const version = (JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string }).version;

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString('utf8');
}

const code = await runCli(
  process.argv.slice(2),
  {
    stdout: (s) => process.stdout.write(s),
    stderr: (s) => process.stderr.write(s),
    readStdin,
    readFile: (p) => readFileSync(p, 'utf8'),
    isTTY: !!process.stdout.isTTY,
    env: process.env,
  },
  { version }
);
// o1js keeps worker threads alive, so exit explicitly once the report is flushed
process.stdout.write('', () => process.exit(code));
