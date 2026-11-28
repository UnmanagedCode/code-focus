import fs from 'node:fs';
import path from 'node:path';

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

export function createApp({ publicDir }) {
  const files = staticAllowlist(publicDir);

  return async function handler(req, res) {
    const send = (code, body, type = 'text/plain; charset=utf-8') => {
      res.writeHead(code, baseHeaders({ 'Content-Type': type }));
      res.end(body);
    };
    try {
      const p = new URL(req.url, 'http://localhost').pathname;
      if (p === '/api/health' && req.method === 'GET') return send(200, '{"ok":true}', 'application/json');
      if (req.method !== 'GET' && req.method !== 'HEAD') return send(405, 'Method not allowed');
      let decoded;
      try { decoded = decodeURIComponent(p); } catch { return send(404, 'Not found'); }
      const file = decoded.includes('..') || decoded.includes('\0') ? null : files.get(decoded);
      if (!file) return send(404, 'Not found');
      const body = await fs.promises.readFile(file);
      res.writeHead(200, baseHeaders({ 'Content-Type': TYPES[path.extname(file)] }));
      return res.end(req.method === 'HEAD' ? undefined : body);
    } catch (err) {
      console.error('[code-focus] request failed:', err);
      if (!res.headersSent) return send(500, 'Internal error');
      res.end();
      return undefined;
    }
  };
}
