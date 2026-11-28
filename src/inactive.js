// Why an attached session is no longer live: archived, ended or not found (cached per session).

export const LOCATE_TTL_MS = 60_000;

export function createInactiveResolver({ cc, now = Date.now, ttlMs = LOCATE_TTL_MS, log = console.error }) {
  const cache = new Map();

  async function reason(sid) {
    const hit = cache.get(sid);
    if (hit && now() - hit.at < ttlMs) return hit.value;
    let found;
    try {
      found = await cc.locate(sid);
    } catch (err) {
      log(`[code-focus] locate ${sid} failed: ${err.message}`);
      return 'unknown';
    }
    const value = found === null ? 'not found' : found.archived ? 'archived' : 'ended';
    cache.set(sid, { value, at: now() });
    return value;
  }

  return { reason, forget: (sid) => cache.delete(sid) };
}
