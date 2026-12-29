/** The last of what a microphone heard, so a turn can start a little before speech was detected. */
export function keepSound(rate: number, seconds = 120) {
  let chunks: Float32Array[] = [];
  let first = 0; // position of chunks[0][0]
  let position = 0;
  return {
    /** Samples heard so far (a position for `slice`). */
    get position() {
      return position;
    },
    push(frame: Float32Array): void {
      chunks.push(frame);
      position += frame.length;
      while (chunks.length && position - first - chunks[0].length > seconds * rate) first += chunks.shift()!.length;
    },
    /** The samples between two positions; older ones than are kept are gone. */
    slice(from: number, to = position): Float32Array {
      from = Math.max(from, first);
      const out = new Float32Array(Math.max(0, to - from));
      let at = first;
      for (const c of chunks) {
        const end = at + c.length;
        if (end > from && at < to) {
          const s = Math.max(from, at);
          const e = Math.min(to, end);
          out.set(c.subarray(s - at, e - at), s - from);
        }
        at = end;
        if (at >= to) break;
      }
      return out;
    },
    clear(): void {
      chunks = [];
      first = position;
    },
  };
}
