import fs from 'node:fs';
import path from 'node:path';
import { FocusError } from '../model.js';

export const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; connect-src 'self'; frame-ancestors 'self'; base-uri 'none'; form-action 'none'";

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };

/** The headers every response carries, errors included. */
export function baseHeaders(extra = {}) {
  return { 'Content-Security-Policy': CSP, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store', ...extra };
}

/** URL path → absolute file, for every .html/.js/.css under publicDir. Nothing else is ever served. */
export function staticAllowlist(publicDir) {
  const map = new Map();
  const walk = (dir, prefix) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const rel = `${prefix}/${e.name}`;
      if (e.isDirectory()) walk(path.join(dir, e.name), rel);
      else if (TYPES[path.extname(e.name)]) map.set(rel, path.join(dir, e.name));
    }
  };
  walk(publicDir, '');
  if (map.has('/index.html')) map.set('/', map.get('/index.html'));
  return map;
}

export const BODY_MAX = 64 * 1024;

const ROUTES = [
  ['GET', /^\/api\/view$/, (svc) => svc.view(), 200],
  ['GET', /^\/api\/picker$/, (svc) => svc.picker(), 200],
  ['POST', /^\/api\/cards$/, (svc, _p, body) => svc.createCard(body), 201],
  ['PATCH', /^\/api\/cards\/([^/]+)$/, (svc, p, body) => svc.updateCard(p[0], body), 200],
  ['DELETE', /^\/api\/cards\/([^/]+)$/, (svc, p) => svc.deleteCard(p[0]), 204],
  ['POST', /^\/api\/cards\/([^/]+)\/move$/, (svc, p, body) => svc.moveCard(p[0], body), 204],
  ['POST', /^\/api\/cards\/([^/]+)\/todos$/, (svc, p, body) => svc.addTodo(p[0], body), 201],
  ['PATCH', /^\/api\/cards\/([^/]+)\/todos\/([^/]+)$/, (svc, p, body) => svc.updateTodo(p[0], p[1], body), 200],
  ['DELETE', /^\/api\/cards\/([^/]+)\/todos\/([^/]+)$/, (svc, p) => svc.deleteTodo(p[0], p[1]), 204],
  ['POST', /^\/api\/cards\/([^/]+)\/sessions$/, async (svc, p, body) => {
    const { attachment, created } = await svc.attach(p[0], body);
    return { status: created ? 201 : 200, body: attachment };
  }, 201],
  ['DELETE', /^\/api\/cards\/([^/]+)\/sessions\/([^/]+)$/, (svc, p) => svc.detach(p[0], p[1]), 204],
];

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let over = false;
    req.on('data', (c) => {
      if (over) return;
      size += c.length;
      if (size > BODY_MAX) { over = true; reject(new FocusError('BODY_TOO_LARGE', 413, `body exceeds ${BODY_MAX} bytes`)); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

export function createApp({ service, publicDir }) {
  const files = staticAllowlist(publicDir);

  return async function handler(req, res) {
    const send = (code, body, type = 'text/plain; charset=utf-8') => {
      res.writeHead(code, baseHeaders({ 'Content-Type': type }));
      res.end(body);
    };
    const json = (code, value) => send(code, JSON.stringify(value), 'application/json');
    const fail = (status, code, error) => json(status, { error, code });
    try {
      const p = new URL(req.url, 'http://localhost').pathname;

      if (p === '/api/health' && req.method === 'GET') return json(200, { ok: true });

      if (p.startsWith('/api/')) {
        let decoded;
        try { decoded = p.split('/').map(decodeURIComponent).join('/'); } catch { return fail(404, 'NOT_FOUND', 'not found'); }
        const matches = ROUTES.map(([method, re, run, status]) => ({ method, m: decoded.match(re), run, status })).filter((r) => r.m);
        if (!matches.length) return fail(404, 'NOT_FOUND', 'not found');
        const route = matches.find((r) => r.method === req.method);
        if (!route) return fail(405, 'METHOD_NOT_ALLOWED', 'method not allowed');
        let body;
        if (req.method !== 'GET') {
          if (!/^application\/json\s*(;|$)/i.test(req.headers['content-type'] ?? '')) {
            req.resume();
            return fail(415, 'UNSUPPORTED_MEDIA_TYPE', 'Content-Type must be application/json');
          }
          const raw = await readBody(req);
          try { body = JSON.parse(raw); } catch { return fail(400, 'INVALID_ARGUMENT', 'body is not valid JSON'); }
        }
        const result = await route.run(service, route.m.slice(1), body);
        if (route.status === 204) return send(204, undefined);
        if (result && typeof result === 'object' && 'status' in result && 'body' in result) return json(result.status, result.body);
        return json(route.status, result);
      }

      if (req.method !== 'GET' && req.method !== 'HEAD') return send(405, 'Method not allowed');
      let decoded;
      try { decoded = decodeURIComponent(p); } catch { return send(404, 'Not found'); }
      const file = decoded.includes('..') || decoded.includes('\0') ? null : files.get(decoded);
      if (!file) return send(404, 'Not found');
      const content = await fs.promises.readFile(file);
      res.writeHead(200, baseHeaders({ 'Content-Type': TYPES[path.extname(file)] }));
      return res.end(req.method === 'HEAD' ? undefined : content);
    } catch (err) {
      if (res.headersSent) { res.end(); return undefined; }
      if (typeof err?.status === 'number' && typeof err?.code === 'string') return fail(err.status, err.code, err.message);
      console.error('[code-focus] request failed:', err);
      return fail(500, 'INTERNAL', 'internal error');
    }
  };
}
