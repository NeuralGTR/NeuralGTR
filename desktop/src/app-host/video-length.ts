/**
 * How long a video is, from its own header: there is no page here to play it (docs/product/web.md#video). MP4 and QuickTime
 * have it in `moov/mvhd`, or in their pieces when they were written while recording, as OBS and browsers do; WebM and Matroska in
 * `Segment/Info`. Every size read is checked against the file.
 */

/** A header's own table is small; a longer one isn't a video anybody attaches. */
const MAX_HEAD = 64 * 1024 * 1024;

const bytes = async (file: Blob, from: number, length: number) => new DataView(await file.slice(from, from + length).arrayBuffer());

/** Of the box of this kind between two places: where its content is. */
async function box(file: Blob, kind: string, from: number, to: number): Promise<[number, number] | null> {
  for (let at = from; at + 8 <= to; ) {
    const v = await bytes(file, at, 16);
    if (v.byteLength < 8) return null;
    const name = String.fromCharCode(v.getUint8(4), v.getUint8(5), v.getUint8(6), v.getUint8(7));
    let [head, size] = [8, v.getUint32(0)];
    if (size === 1 && v.byteLength === 16) [head, size] = [16, Number(v.getBigUint64(8))];
    if (size === 0) size = to - at;
    if (size < head) return null;
    if (name === kind) return [at + head, Math.min(at + size, to)];
    at += size;
  }
  return null;
}

/** The boxes of this kind in a part that was read, one after the other. */
function* boxes(v: DataView, kind: string): Generator<DataView> {
  for (let at = 0; at + 8 <= v.byteLength; ) {
    const size = v.getUint32(at);
    if (size < 8 || at + size > v.byteLength) return;
    if (String.fromCharCode(v.getUint8(at + 4), v.getUint8(at + 5), v.getUint8(at + 6), v.getUint8(at + 7)) === kind) yield new DataView(v.buffer, v.byteOffset + at + 8, size - 8);
    at += size;
  }
}
const inside = (v: DataView | undefined, ...kinds: string[]) => kinds.reduce<DataView | undefined>((v, kind) => v && boxes(v, kind).next().value, v);

/** How long one piece (`traf`) of a track is, in the track's own clock; `usual`: a sample that doesn't say. */
function pieceLength(traf: DataView, usual: number): number {
  const head = inside(traf, "tfhd");
  if (!head) return 0;
  const has = head.getUint32(0);
  // What comes before it, when it is there: where the data begins, and which description it has.
  if (has & 0x8) usual = head.getUint32(8 + (has & 0x1 ? 8 : 0) + (has & 0x2 ? 4 : 0));
  let length = 0;
  for (const run of boxes(traf, "trun")) {
    const says = run.getUint32(0);
    const count = run.getUint32(4);
    if (!(says & 0x100)) {
      length += count * usual;
      continue;
    }
    const each = 4 * [0x100, 0x200, 0x400, 0x800].filter((field) => says & field).length;
    const first = 8 + (says & 0x1 ? 4 : 0) + (says & 0x4 ? 4 : 0);
    for (let i = 0; i < count; i++) length += run.getUint32(first + i * each);
  }
  return length;
}

/** Of a file written piece by piece, whose header was there before its pictures: the longest track's pieces together. */
async function ofPieces(file: Blob, moov: DataView): Promise<number> {
  const tracks = new Map<number, { clock: number; usual: number; length: number }>();
  for (const trak of boxes(moov, "trak")) {
    const [head, media] = [inside(trak, "tkhd"), inside(trak, "mdia", "mdhd")];
    if (head && media) tracks.set(head.getUint32(head.getUint8(0) === 1 ? 20 : 12), { clock: media.getUint32(media.getUint8(0) === 1 ? 20 : 12), usual: 0, length: 0 });
  }
  const pieces = inside(moov, "mvex");
  for (const usual of pieces ? boxes(pieces, "trex") : []) {
    const track = tracks.get(usual.getUint32(4));
    if (track) track.usual = usual.getUint32(12);
  }
  for (let from = 0; ; ) {
    const at = await box(file, "moof", from, file.size);
    if (!at || at[1] - at[0] > MAX_HEAD) break;
    for (const traf of boxes(await bytes(file, at[0], at[1] - at[0]), "traf")) {
      const track = tracks.get(inside(traf, "tfhd")?.getUint32(4) ?? 0);
      if (track) track.length += pieceLength(traf, track.usual);
    }
    from = at[1];
  }
  return Math.max(0, ...[...tracks.values()].map((t) => (t.clock ? t.length / t.clock : 0)));
}

async function ofMp4(file: Blob): Promise<number | null> {
  const at = await box(file, "moov", 0, file.size);
  if (!at || at[1] - at[0] > MAX_HEAD) return null;
  const moov = await bytes(file, at[0], at[1] - at[0]);
  const v = inside(moov, "mvhd");
  if (!v || v.byteLength < 32) return null;
  const long = v.getUint8(0) === 1;
  const scale = v.getUint32(long ? 20 : 12);
  const length = scale ? (long ? Number(v.getBigUint64(24)) : v.getUint32(16)) / scale : 0;
  return inside(moov, "mvex") ? Math.max(length, await ofPieces(file, moov)) : length;
}

/** An EBML number at `at`: an element's id keeps the bits that say its length, a size doesn't. */
function number(v: DataView, at: number, id: boolean): { value: number; next: number; open: boolean } | null {
  if (at >= v.byteLength) return null;
  const first = v.getUint8(at);
  const length = Math.clz32(first) - 23;
  if (length > 8 || at + length > v.byteLength) return null;
  let value = id ? first : first & (0xff >> length);
  let open = (first & (0xff >> length)) === 0xff >> length;
  for (let i = 1; i < length; i++) {
    const b = v.getUint8(at + i);
    value = value * 256 + b;
    open &&= b === 0xff;
  }
  return { value, next: at + length, open };
}

const [SEGMENT, INFO, SCALE, DURATION] = [0x18538067, 0x1549a966, 0x2ad7b1, 0x4489];

function ofWebm(v: DataView): number | null {
  let scale = 1_000_000;
  let length: number | null = null;
  const walk = (from: number, to: number, inside: number): void => {
    for (let at = from; at < to; ) {
      const id = number(v, at, true);
      const size = id && number(v, id.next, false);
      if (!id || !size) return;
      const end = size.open ? to : Math.min(size.next + size.value, to);
      if (id.value === SEGMENT && !inside) return walk(size.next, end, SEGMENT);
      if (id.value === INFO && inside === SEGMENT) return walk(size.next, end, INFO);
      if (inside === INFO && id.value === SCALE) {
        scale = 0;
        for (let i = size.next; i < end; i++) scale = scale * 256 + v.getUint8(i);
      }
      if (inside === INFO && id.value === DURATION) length = end - size.next === 8 ? v.getFloat64(size.next) : end - size.next === 4 ? v.getFloat32(size.next) : null;
      if (end <= at) return;
      at = end;
    }
  };
  walk(0, v.byteLength, 0);
  return length === null ? null : (length * scale) / 1e9;
}

/** In seconds; null for a file that isn't one of these, or doesn't say. */
export async function videoLength(file: Blob): Promise<number | null> {
  const head = await bytes(file, 0, 8);
  if (head.byteLength < 8) return null;
  const seconds = head.getUint32(0) === 0x1a45dfa3 ? ofWebm(await bytes(file, 0, Math.min(file.size, MAX_HEAD))) : await ofMp4(file);
  return seconds !== null && Number.isFinite(seconds) && seconds > 0 ? seconds : null;
}
