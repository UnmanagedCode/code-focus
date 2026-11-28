// The plugin's own HTTP API, by relative URL only (the page is served under a plugin prefix).
// Every result is {ok, status, body}; a network failure is {ok:false, status:0, body:null}.

export function createApi(fetchImpl = (...a) => globalThis.fetch(...a)) {
  async function request(method, path, init) {
    try {
      const res = await fetchImpl(path, { method, ...init });
      let body = null;
      try { body = await res.json(); } catch { /* 204 or non-JSON */ }
      return { ok: res.ok, status: res.status, body };
    } catch {
      return { ok: false, status: 0, body: null };
    }
  }
  return {
    getJson: (path) => request('GET', path),
    // Every state-changing request is JSON, including DELETE: the server refuses anything else.
    send: (method, path, body = {}) => request(method, path, { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  };
}
