import { readFileSync } from 'node:fs';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createServer, defaultDeps } from './server.js';

// stdout is the protocol channel: anything else written there would corrupt it
console.log = console.error;
console.info = console.error;
console.debug = console.error;

const version = (JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string }).version;
const server = createServer(defaultDeps(version));
await server.connect(new StdioServerTransport());
