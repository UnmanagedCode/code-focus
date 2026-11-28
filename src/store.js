// Persistence: one JSON document, a serialised mutation queue, atomic writes.
import nodeFs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { FocusError, emptyDoc } from './model.js';

const FILE = 'focus.json';

const errno = (err) => err?.code ?? 'UNKNOWN';

export function createStore({ dir, fs = nodeFs, newId = randomUUID, log = console.error }) {
  const file = path.join(dir, FILE);
  let doc = null;
  let unreadable = null;
  let queue = Promise.resolve();

  async function load() {
    let raw;
    try {
      raw = await fs.readFile(file, 'utf8');
    } catch (err) {
      if (err.code === 'ENOENT') { doc = emptyDoc(); return; }
      log(`[code-focus] cannot read ${file}:`, err);
      unreadable = new FocusError('STORE_UNREADABLE', 500, `cannot read ${FILE} (${errno(err)})`);
      return;
    }
    let parsed;
    try { parsed = JSON.parse(raw); } catch (err) {
      log(`[code-focus] ${file} is not valid JSON:`, err);
      unreadable = new FocusError('STORE_UNREADABLE', 500, `${FILE} is not valid JSON`);
      return;
    }
    if (parsed?.version !== 1) {
      unreadable = new FocusError('STORE_VERSION_UNSUPPORTED', 500, `${FILE} has unsupported version ${parsed?.version}`);
      return;
    }
    doc = parsed;
  }

  const ready = () => { if (unreadable) throw unreadable; if (!doc) throw new Error('store is not loaded'); };

  function snapshot() {
    ready();
    return structuredClone(doc);
  }

  async function write(next) {
    const tmp = path.join(dir, `.${FILE}.${process.pid}.${newId()}.tmp`);
    try {
      await fs.mkdir(dir, { recursive: true, mode: 0o700 });
      const handle = await fs.open(tmp, 'w', 0o600);
      try {
        await handle.writeFile(`${JSON.stringify(next, null, 2)}\n`);
        await handle.sync();
      } finally {
        await handle.close();
      }
      await fs.rename(tmp, file);
    } catch (err) {
      await fs.rm(tmp, { force: true }).catch(() => {});
      log(`[code-focus] cannot write ${file}:`, err);
      throw new FocusError('STORE_WRITE_FAILED', 500, `cannot write ${FILE} (${errno(err)})`);
    }
  }

  /** Applies op to a clone of the latest committed doc; commits it only after the write succeeds. */
  function mutate(op) {
    const run = queue.then(async () => {
      ready();
      const clone = structuredClone(doc);
      const result = op(clone);
      await write(clone);
      doc = clone;
      return result;
    });
    queue = run.catch(() => {});
    return run;
  }

  return { load, snapshot, mutate };
}
