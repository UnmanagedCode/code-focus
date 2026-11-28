// Read-only client for cc's REST API. Every call is bounded by a timeout and a byte cap.

export const CC_TIMEOUT_MS = 3000;
export const CC_MAX_BYTES = 8 * 1024 * 1024;

export class CcUnavailable extends Error {
  constructor(message) {
    super(message);
    this.code = 'CC_UNAVAILABLE';
    this.status = 503;
  }
}

function validBase(url) {
  try {
    const u = new URL(url);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.origin : null;
  } catch {
    return null;
  }
}

export function createCcClient({ baseUrl, fetch: doFetch = globalThis.fetch, timeoutMs = CC_TIMEOUT_MS, maxBytes = CC_MAX_BYTES }) {
  const base = validBase(baseUrl);
  const available = base !== null;
  let inflight = null;

  async function get(pathname) {
    if (!available) throw new CcUnavailable(baseUrl ? 'CONDUCTOR_URL is not a valid http(s) URL' : 'CONDUCTOR_URL is not set');
    let res;
    try {
      res = await doFetch(`${base}${pathname}`, { signal: AbortSignal.timeout(timeoutMs) });
    } catch (err) {
      throw new CcUnavailable(`cc unreachable: ${err.message}`);
    }
    const chunks = [];
    let size = 0;
    try {
      if (res.body) {
        for await (const chunk of res.body) {
          size += chunk.length;
          if (size > maxBytes) throw new CcUnavailable(`cc response exceeds ${maxBytes} bytes`);
          chunks.push(chunk);
        }
      }
    } catch (err) {
      await res.body?.cancel?.().catch(() => {});
      if (err instanceof CcUnavailable) throw err;
      throw new CcUnavailable(`cc unreachable: ${err.message}`);
    }
    return { status: res.status, text: Buffer.concat(chunks).toString('utf8') };
  }

  /** The /api/instances list; concurrent callers share one request. */
  function instances() {
    inflight ??= (async () => {
      const { status, text } = await get('/api/instances');
      if (status !== 200) throw new CcUnavailable(`cc answered ${status} for /api/instances`);
      let body;
      try { body = JSON.parse(text); } catch { throw new CcUnavailable('cc returned invalid JSON for /api/instances'); }
      if (!Array.isArray(body)) throw new CcUnavailable('cc returned a non-array for /api/instances');
      return body;
    })().finally(() => { inflight = null; });
    return inflight;
  }

  /** {archived} for a known session, null when cc has never heard of it. */
  async function locate(sid) {
    const { status, text } = await get(`/api/sessions/${encodeURIComponent(sid)}/locate`);
    if (status === 404) return null;
    if (status !== 200) throw new CcUnavailable(`cc answered ${status} for locate`);
    try { return { archived: !!JSON.parse(text).archived }; } catch { throw new CcUnavailable('cc returned invalid JSON for locate'); }
  }

  return { available, instances, locate };
}
