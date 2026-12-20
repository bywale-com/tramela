// Stdio MCP entry point: for MCP clients that launch servers as subprocesses.
// Uses the same data directory, services and (lease-safe) worker as `npm start`.
// stdout is reserved for MCP; logs go to stderr.
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createApp } from '../../app.js';
import { createMcpServer } from './tools.js';

const app = createApp({}, { log: (m) => console.error(`[tramela-stdio] ${m}`), workerLabel: 'stdio-worker' });
app.worker.start();
const server = createMcpServer(app);
await server.connect(new StdioServerTransport());
console.error(`[tramela-stdio] MCP server ready (data: ${app.config.dataDir})`);
const shutdown = () => { app.close().finally(() => process.exit(0)); };
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
process.stdin.on('close', shutdown);
