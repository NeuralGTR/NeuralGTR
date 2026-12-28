// Puts back what take.js copied, in an empty page of ours at the website's address, before anything of the site runs (sites.rs).
// What it gets is data and never run. Gives "in", or why not.
async (all) => {
  const VIEWS = { DataView, Int8Array, Uint8Array, Uint8ClampedArray, Int16Array, Uint16Array, Int32Array, Uint32Array, Float32Array, Float64Array, BigInt64Array, BigUint64Array };
  if (typeof Float16Array === "function") VIEWS.Float16Array = Float16Array;
  const maker = () => {
    const seen = [];
    const set = (o, k, value) => Object.defineProperty(o, k, { value, writable: true, enumerable: true, configurable: true });
    const make = (v) => {
      if (!Array.isArray(v)) return v;
      const [kind, a, b, c, d] = v;
      if (kind === "u") return undefined;
      if (kind === "n") return Number(a);
      if (kind === "i") return a[0] === "-" ? -BigInt("0x" + a.slice(1)) : BigInt("0x" + a);
      if (kind === "s") return a.map((u) => String.fromCharCode(u)).join("");
      if (kind === "r") { if (!(a in seen)) throw new Error("no such value"); return seen[a]; }
      const at = seen.push(undefined) - 1, is = (o) => (seen[at] = o);
      if (kind === "a") { const o = is([]); for (const [k, x] of b) set(o, k, make(x)); o.length = a; return o; }
      if (kind === "o") { const o = is({}); for (const [k, x] of a) set(o, k, make(x)); return o; }
      if (kind === "d") return is(new Date(a ?? NaN));
      if (kind === "x") return is(new RegExp(make(a), b));
      if (kind === "m") { const o = is(new Map()); for (const [k, x] of a) o.set(make(k), make(x)); return o; }
      if (kind === "e") { const o = is(new Set()); for (const x of a) o.add(make(x)); return o; }
      if (kind === "w") return is(Object(make(a)));
      if (kind === "b") return is(Uint8Array.fromBase64(a).buffer);
      if (kind === "v" && Object.hasOwn(VIEWS, a)) return is(new VIEWS[a](make(b), c, d));
      if (kind === "f") {
        const its = [Uint8Array.fromBase64(a)], type = make(b);
        return is(v.length > 3 ? new File(its, make(c), { type, lastModified: d }) : new Blob(its, { type }));
      }
      throw new Error("no such kind");
    };
    return make;
  };
  if (localStorage.length || (await indexedDB.databases()).length) return "not empty";
  for (const { name, version, stores } of all.databases) {
    await new Promise((done, no) => {
      const r = indexedDB.open(name, version);
      // All of it in the one step that makes it, so it is there whole or not at all.
      r.onupgradeneeded = () => {
        try {
          for (const s of stores) {
            const store = r.result.createObjectStore(s.name, { keyPath: s.path, autoIncrement: s.auto });
            for (const i of s.indexes) store.createIndex(i.name, i.path, { unique: i.unique, multiEntry: i.multi });
            for (const [k, v] of s.rows) s.path === null ? store.put(maker()(v), maker()(k)) : store.put(maker()(v));
          }
        } catch (e) { r.transaction.abort(); no(e); }
      };
      r.onsuccess = () => (r.result.close(), done());
      r.onerror = () => no(r.error);
      r.onblocked = () => no(new Error("blocked"));
    });
  }
  for (const [k, v] of all.local) localStorage.setItem(maker()(k), maker()(v));
  return "in";
}
