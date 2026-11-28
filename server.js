// Thin wiring: config → store → service → HTTP server on loopback. Feature logic lives under src/.
import http from 'node:http';
import path from 'node:path';
import { resolveConfig } from './src/config.js';
import { createStore } from './src/store.js';
import { createCcClient } from './src/ccClient.js';
import { createInactiveResolver } from './src/inactive.js';
import { createService } from './src/service.js';
import { createApp, baseHeaders } from './src/http/app.js';

let config;
try {
  config = resolveConfig(process.env);
} catch (err) {
  console.error(`[code-focus] ${err.message}`);
  process.exit(1);
}

const store = createStore({ dir: config.dataDir });
await store.load();
const cc = createCcClient({ baseUrl: config.conductorUrl });
if (!cc.available) console.error('[code-focus] CONDUCTOR_URL is unset or invalid: session status is unavailable');
const service = createService({ store, cc, inactive: createInactiveResolver({ cc }) });
const app = createApp({ service, publicDir: path.resolve(import.meta.dirname, 'public') });

const server = http.createServer((req, res) => {
  req.on('error', () => {});
  res.on('error', () => {});
  app(req, res);
});
server.on('clientError', (_err, socket) => {
  if (!socket.writable) return socket.destroy();
  const h = Object.entries(baseHeaders({ 'Content-Type': 'text/plain; charset=utf-8', Connection: 'close' })).map(([k, v]) => `${k}: ${v}`);
  socket.end(`HTTP/1.1 400 Bad Request\r\n${h.join('\r\n')}\r\n\r\n`);
});
server.listen(config.port, '127.0.0.1', () => console.log(`[code-focus] listening on 127.0.0.1:${config.port}`));

const stop = () => server.close(() => process.exit(0));
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
