// Copies what a website keeps in localStorage and IndexedDB, in a world of our own beside its scripts (sites.rs). It only reads,
// and leaves nothing that the site can find. Gives JSON, or the words "too much", "busy" or "none".
//
// A value is itself when JSON has it, and else a list: its kind, then what is in it. "r" is one that came before, by its number, as
// values may be inside themselves. What has no kind here can't be copied, and then its whole database isn't kept: never half of one.
async (most, forMs) => {
  const end = performance.now() + forMs;
  const NO = Symbol(), BUSY = Symbol(), MUCH = Symbol();
  let size = 0;
  const grow = (by) => { if ((size += by) > most) throw MUCH; };
  const base64 = (bytes) => bytes.toBase64();
  const copier = () => {
    const seen = new Map(), blobs = [];
    const copy = (v, deep = 0) => {
      if (deep > 35) throw NO;
      grow(8);
      if (v === null || typeof v === "boolean") return v;
      if (v === undefined) return ["u"];
      if (typeof v === "number") return Number.isFinite(v) && !Object.is(v, -0) ? v : ["n", Object.is(v, -0) ? "-0" : String(v)];
      if (typeof v === "bigint") { const s = v.toString(16); grow(s.length); return ["i", s]; }
      if (typeof v === "string") {
        grow(v.length);
        if (v.isWellFormed()) return v;
        grow(v.length * 2);
        return ["s", Array.from(v, (_, i) => v.charCodeAt(i))];
      }
      if (typeof v !== "object") throw NO;
      if (seen.has(v)) return ["r", seen.get(v)];
      seen.set(v, seen.size);
      const next = (x) => copy(x, deep + 1);
      const bytes = (buffer, from, long) => (grow(long * 1.4), base64(new Uint8Array(buffer, from, long)));
      const kind = Object.prototype.toString.call(v).slice(8, -1);
      if (Array.isArray(v)) return ["a", v.length, Object.keys(v).map((k) => (grow(k.length), [k, next(v[k])]))];
      if (kind === "Object") return ["o", Object.keys(v).map((k) => { if (!k.isWellFormed()) throw NO; grow(k.length); return [k, next(v[k])]; })];
      if (v instanceof Date) return ["d", Number.isNaN(v.getTime()) ? null : v.getTime()];
      if (v instanceof RegExp) return ["x", next(v.source), v.flags];
      if (v instanceof Map) return ["m", [...v].map(([k, x]) => [next(k), next(x)])];
      if (v instanceof Set) return ["e", [...v].map(next)];
      if (v instanceof Boolean || v instanceof Number || v instanceof String) return ["w", next(v.valueOf())];
      if (v instanceof ArrayBuffer) { if (v.resizable) throw NO; return ["b", bytes(v, 0, v.byteLength)]; }
      if (ArrayBuffer.isView(v)) return ["v", kind, next(v.buffer), v.byteOffset, v instanceof DataView ? v.byteLength : v.length];
      if (v instanceof Blob) {
        grow(v.size * 1.4);
        const its = v instanceof File ? ["f", null, next(v.type), next(v.name), v.lastModified] : ["f", null, next(v.type)];
        blobs.push([its, v]);
        return its;
      }
      throw NO;
    };
    return { copy, blobs };
  };
  const asked = (r) => new Promise((done, no) => { r.onsuccess = () => done(r.result); r.onerror = () => no(NO); r.onblocked = () => no(BUSY); });
  const database = async (name) => {
    const r = indexedDB.open(name);
    // It is gone by now, and none is made.
    r.onupgradeneeded = () => r.transaction.abort();
    const db = await asked(r);
    let gone = false;
    // The site changes it, or takes it away, and mustn't wait for us.
    db.onversionchange = () => { gone = true; db.close(); };
    try {
      const names = [...db.objectStoreNames], stores = [];
      if (names.length) {
        const t = db.transaction(names, "readonly"), left = [];
        try {
          for (const its of names) {
            const s = t.objectStore(its);
            const store = { name: its, path: s.keyPath, auto: s.autoIncrement, indexes: [...s.indexNames].map((i) => s.index(i)).map((i) => ({ name: i.name, path: i.keyPath, unique: i.unique, multi: i.multiEntry })), rows: [] };
            grow(JSON.stringify(store).length);
            stores.push(store);
            // Many at a time, as one by one takes far longer, and fewer where they are large, so that it stops in time at what is too much.
            await new Promise((done, no) => {
              const next = (after, many) => {
                const range = after === undefined ? undefined : IDBKeyRange.lowerBound(after, true);
                const keys = s.getAllKeys(range, many), values = s.getAll(range, many);
                keys.onerror = values.onerror = () => no(gone ? BUSY : NO);
                values.onsuccess = () => {
                  try {
                    const before = size, got = keys.result;
                    got.forEach((k, i) => {
                      if (gone || performance.now() > end) throw BUSY;
                      const { copy, blobs } = copier();
                      store.rows.push([copy(k), copy(values.result[i])]);
                      left.push(...blobs);
                    });
                    if (got.length < many) return done();
                    next(got.at(-1), Math.min(1000, many * 4, Math.max(1, Math.floor(1e6 / ((size - before) / many)))));
                  } catch (e) { no(e); }
                };
              };
              next(undefined, 4);
            });
          }
        } catch (e) { try { t.abort(); } catch {} throw e; }
        // Their bytes are read after the transaction, which would end while it waits for them.
        for (const [its, blob] of left) {
          its[1] = base64(new Uint8Array(await blob.arrayBuffer().catch(() => { throw NO; })));
          if (performance.now() > end) throw BUSY;
        }
      }
      return { name, version: db.version, stores };
    } finally { db.close(); }
  };
  const all = { local: [], databases: [] };
  try {
    let local;
    // A page without a site of its own may not even look.
    try { local = localStorage; } catch { return "none"; }
    for (let i = 0; i < local.length; i++) {
      const { copy } = copier(), k = local.key(i), v = local.getItem(k);
      if (v !== null) all.local.push([copy(k), copy(v)]);
    }
    for (const { name } of await indexedDB.databases()) {
      const before = size;
      try { all.databases.push(await database(name)); } catch (e) { if (e !== NO) throw e; size = before; }
    }
  } catch (e) { return e === MUCH ? "too much" : "busy"; }
  // In a fixed order, so that what didn't change is the same.
  all.local.sort((a, b) => (String(a[0]) < String(b[0]) ? -1 : 1));
  all.databases.sort((a, b) => (a.name < b.name ? -1 : 1));
  const text = JSON.stringify(all);
  return text.length > most ? "too much" : text;
}
