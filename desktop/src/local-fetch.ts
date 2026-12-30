/**
 * One file of a model, downloaded to a path (docs/product/local-models.md#how-a-download-connects): a large one in pieces
 * over a few connections at once where the server gives ranges, anything else in one request. No words and no state
 * of a download here: local-core.ts has both, for the app and `ngtr` alike.
 */

import { createWriteStream } from "node:fs";
import { open } from "node:fs/promises";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { setTimeout as wait } from "node:timers/promises";

/** Hugging Face gives one connection about 24 MB/s, two 47, four 71 and six no more than four (measured 2026-12-30). */
const CONNECTIONS = 4;
/** Smaller files are here before more connections would pay. */
const LARGE = 64e6;
/** Pieces are fetched in the file's order, so that a disk that fills gaps with zeros (NTFS, exFAT) has only small ones to fill. */
const PIECE = 128e6;
/** How often one piece is asked for before the download fails; each time only for what is missing. */
const TRIES = 4;
/** The whole download ends after this long without data on any connection; one that stands still alone is asked again sooner. */
const STALLED = 60_000;
const PIECE_STALLED = 30_000;

/** The server's answer when it isn't the file. */
export class HttpStatus extends Error {
  constructor(readonly status: number) {
    super(`HTTP ${status}`);
  }
}

/** The server doesn't give the pieces asked for, or the file is another one by now. */
class NotInPieces extends Error {}

/** A signal that aborts once `alive` hasn't been called for `ms`. */
function watch(ms: number) {
  const ctl = new AbortController();
  let timer = setTimeout(() => ctl.abort(), ms);
  return {
    signal: ctl.signal,
    alive: () => {
      clearTimeout(timer);
      timer = setTimeout(() => ctl.abort(), ms);
    },
    stop: () => clearTimeout(timer),
  };
}

/**
 * Downloads `url` to `file`, which is left as it is when this throws. `size` is what the file should have, 0 when not
 * known. `got` hears of every bit of data, and of less than nothing when the download starts over.
 */
export async function fetchFile(url: string, file: string, size: number, signal: AbortSignal, got: (bytes: number) => void): Promise<void> {
  const stall = watch(STALLED);
  const either = AbortSignal.any([signal, stall.signal]);
  const heard = (bytes: number) => {
    stall.alive();
    got(bytes);
  };
  try {
    if (size >= LARGE && (await inPieces(url, file, size, either, heard))) return;
    const res = await fetch(url, { signal: either, redirect: "follow" });
    if (!res.ok || !res.body) throw new HttpStatus(res.status);
    const body = Readable.fromWeb(res.body as import("node:stream/web").ReadableStream<Uint8Array>);
    body.on("data", (c: Buffer) => heard(c.length));
    await pipeline(body, createWriteStream(file));
  } finally {
    stall.stop();
  }
}

/** The file over several connections; false when the server doesn't do that, and the file has to come in one request. */
async function inPieces(url: string, file: string, size: number, signal: AbortSignal, got: (bytes: number) => void): Promise<boolean> {
  /** The bytes from `from` up to `to`, which the answer has to be, of a file of this size. */
  const ask = async (from: number, to: number, until: AbortSignal) => {
    const res = await fetch(url, { headers: { range: `bytes=${from}-${to - 1}` }, signal: until, redirect: "follow" });
    if (res.status === 206 && res.body && res.headers.get("content-range") === `bytes ${from}-${to - 1}/${size}`) return { body: res.body, etag: res.headers.get("etag") };
    await res.body?.cancel();
    throw res.ok || res.status === 416 ? new NotInPieces() : new HttpStatus(res.status);
  };

  // One byte first: whether there are ranges, and the ETag that every piece must have. A weak one ("W/") doesn't promise the same bytes.
  let etag: string | null;
  try {
    const first = await ask(0, 1, signal);
    await new Response(first.body).arrayBuffer(); // read, not cancelled, so that its connection is used again
    etag = first.etag;
  } catch (e) {
    // The one request that follows says what is wrong, if anything is.
    if (e instanceof NotInPieces || e instanceof HttpStatus) return false;
    throw e;
  }
  if (!etag?.startsWith('"')) return false;

  const count = Math.max(CONNECTIONS, Math.ceil(size / PIECE));
  const step = Math.ceil(size / count);
  const failed = new AbortController();
  const until = AbortSignal.any([signal, failed.signal]);
  const out = await open(file, "w");
  let received = 0;

  async function piece(i: number): Promise<void> {
    let at = i * step;
    const end = Math.min(size, at + step);
    for (let tries = 1; at < end; tries++) {
      const alone = watch(PIECE_STALLED);
      try {
        const res = await ask(at, end, AbortSignal.any([until, alone.signal]));
        if (res.etag !== etag) {
          await res.body.cancel();
          throw new NotInPieces();
        }
        for await (const chunk of res.body) {
          alone.alive();
          if (at + chunk.length > end) throw new NotInPieces();
          for (let written = 0; written < chunk.length; ) written += (await out.write(chunk, written, chunk.length - written, at + written)).bytesWritten;
          at += chunk.length;
          received += chunk.length;
          got(chunk.length);
        }
        // Like a connection that broke, which `fetch` reports as a TypeError.
        if (at < end) throw new TypeError("The answer ended early");
      } catch (e) {
        const passes = alone.signal.aborted || e instanceof TypeError || (e instanceof HttpStatus && (e.status === 429 || e.status >= 500));
        if (until.aborted || !passes || tries === TRIES) throw e;
        await wait(tries * 1000, undefined, { signal: until });
      } finally {
        alone.stop();
      }
    }
  }

  let next = 0;
  const connections = Array.from({ length: CONNECTIONS }, async () => {
    while (next < count) await piece(next++);
  });
  try {
    await Promise.all(connections);
    if ((await out.stat()).size !== size) throw new NotInPieces();
    return true;
  } catch (e) {
    // Nothing writes to the file any more once this returns or throws.
    failed.abort();
    await Promise.allSettled(connections);
    if (!(e instanceof NotInPieces)) throw e;
    got(-received);
    return false;
  } finally {
    await out.close();
  }
}
