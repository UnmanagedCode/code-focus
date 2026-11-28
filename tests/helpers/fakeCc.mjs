// A fake cc: /api/instances from a mutable list, /api/sessions/:sid/locate from a map. Records requests.
import http from 'node:http';

export async function startFakeCc({ instances = [], locate = {} } = {}) {
  const state = { instances, locate, requests: [], instancesStatus: 200, delayMs: 0 };
  const server = http.createServer((req, res) => {
    state.requests.push(`${req.method} ${req.url}`);
    const reply = () => {
      if (req.url === '/api/instances') {
        res.writeHead(state.instancesStatus, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify(state.instances));
      }
      const m = req.url.match(/^\/api\/sessions\/([^/]+)\/locate$/);
      if (m) {
        const v = state.locate[decodeURIComponent(m[1])] ?? 404;
        if (typeof v === 'number') { res.writeHead(v); return res.end('{}'); }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ project: 'p', worktreeName: null, ...v }));
      }
      res.writeHead(404);
      return res.end();
    };
    if (state.delayMs) setTimeout(reply, state.delayMs); else reply();
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  state.url = `http://127.0.0.1:${server.address().port}`;
  state.close = () => new Promise((r) => { server.closeAllConnections(); server.close(r); });
  state.count = (prefix) => state.requests.filter((r) => r.includes(prefix)).length;
  return state;
}
