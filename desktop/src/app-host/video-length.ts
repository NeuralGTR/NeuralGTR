/**
 * How long a video is, from its own header: there is no page here to play it (docs/product/web.md#video). MP4 and QuickTime
 * have it in `moov/mvhd`, WebM and Matroska in `Segment/Info`. Every size read is checked against the file.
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

async function ofMp4(file: Blob): Promise<number | null> {
  const moov = await box(file, "moov", 0, file.size);
  const mvhd = moov && (await box(file, "mvhd", ...moov));
  if (!mvhd) return null;
  const v = await bytes(file, mvhd[0], 32);
  if (v.byteLength < 32) return null;
  const long = v.getUint8(0) === 1;
  const scale = v.getUint32(long ? 20 : 12);
  return scale ? (long ? Number(v.getBigUint64(24)) : v.getUint32(16)) / scale : null;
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
