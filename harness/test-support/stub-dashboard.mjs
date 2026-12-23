// Minimal server.mjs with the dashboard handshake, for tests that start a real process.
// STUB_DASHBOARD=crash exits at once instead.

import { createServer } from 'node:http';
import { parseArgs } from 'node:util';

if (process.env.STUB_DASHBOARD === 'crash') {
  console.error('stub dashboard: refusing to start');
  process.exit(9);
}
const { values } = parseArgs({ options: { port: { type: 'string' }, host: { type: 'string' } } });
const port = Number(values.port);
const server = createServer((request, response) => {
  response.setHeader('content-type', 'application/json');
  response.setHeader('connection', 'close');
  response.end(JSON.stringify({ ok: true, service: 'roadmap-dashboard', pid: process.pid, port, schemaVersion: 1 }));
});
server.listen(port, values.host);
process.on('SIGTERM', () => server.close(() => process.exit(0)));
