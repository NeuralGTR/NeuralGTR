import { describe, expect, it } from "vitest";

import { videoLength } from "./video-length";

const be = (value: number, length: number) => Array.from({ length }, (_, i) => Math.floor(value / 256 ** (length - 1 - i)) % 256);
const box = (kind: string, content: number[]) => [...be(content.length + 8, 4), ...Buffer.from(kind), ...content];
const file = (b: number[]) => new Blob([new Uint8Array(b)]);
const mvhd = (scale: number, length: number) => box("mvhd", [0, 0, 0, 0, ...be(0, 8), ...be(scale, 4), ...be(length, 4), ...be(0, 80)]);
/** An element with a size of one byte, or one that doesn't say its own (a recording). */
const element = (id: number[], content: number[], open = false) => [...id, open ? 0xff : 0x80 | content.length, ...content];
const double = (n: number) => [...Buffer.from(new Uint8Array(new Float64Array([n]).buffer)).reverse()];
const webm = (info: number[], open = false) => file([...element([0x1a, 0x45, 0xdf, 0xa3], [0]), ...element([0x18, 0x53, 0x80, 0x67], element([0x15, 0x49, 0xa9, 0x66], info), open)]);

describe("a video's length from its header", () => {
  it("is read from an MP4, wherever its index is", async () => {
    const [ftyp, mdat, moov] = [box("ftyp", be(0, 8)), box("mdat", be(0, 40)), box("moov", mvhd(600, 1500))];
    expect(await videoLength(file([...ftyp, ...moov, ...mdat]))).toBe(2.5);
    expect(await videoLength(file([...ftyp, ...mdat, ...moov]))).toBe(2.5);
    // The long form of both the box's size and the header.
    const long = box("mvhd", [1, 0, 0, 0, ...be(0, 16), ...be(1000, 4), ...be(90_000, 8), ...be(0, 80)]);
    expect(await videoLength(file([...ftyp, ...be(1, 4), ...Buffer.from("moov"), ...be(long.length + 16, 8), ...long]))).toBe(90);
  });

  it("is read from a WebM, by its own clock", async () => {
    expect(await videoLength(webm(element([0x44, 0x89], double(2500))))).toBe(2.5);
    expect(await videoLength(webm([...element([0x2a, 0xd7, 0xb1], be(1_000_000_000, 4)), ...element([0x44, 0x89], double(30))], true))).toBe(30);
  });

  it("is that of its pieces together in an MP4 written while recording", async () => {
    const track = (id: number, clock: number) => box("trak", [...box("tkhd", [...be(0, 12), ...be(id, 4), ...be(0, 68)]), ...box("mdia", box("mdhd", [...be(0, 12), ...be(clock, 4), ...be(0, 8)]))]);
    const usual = (id: number, length: number) => box("trex", [...be(0, 4), ...be(id, 4), ...be(1, 4), ...be(length, 4), ...be(0, 8)]);
    // The header of a recording: nothing is there yet, so its length is 0.
    const moov = box("moov", [...mvhd(1000, 0), ...track(1, 90_000), ...track(2, 48_000), ...box("mvex", [...usual(1, 0), ...usual(2, 1024)])]);
    const piece = (...trafs: number[][]) => [...box("moof", [...box("mfhd", be(1, 8)), ...trafs.flatMap((t) => box("traf", t))]), ...box("mdat", be(0, 40))];
    // Pictures that say how long each is, next to their size; one length for all of a piece; and the track's usual one.
    const each = [...box("tfhd", [...be(0x20000, 4), ...be(1, 4)]), ...box("trun", [...be(0x301, 4), ...be(2, 4), ...be(0, 4), ...be(90_000, 4), ...be(7, 4), ...be(45_000, 4), ...be(7, 4)])];
    const same = [...box("tfhd", [...be(0x2000a, 4), ...be(1, 4), ...be(1, 4), ...be(9_000, 4)]), ...box("trun", [...be(0x200, 4), ...be(5, 4), ...be(0, 20)])];
    const sound = [...box("tfhd", [...be(0x20000, 4), ...be(2, 4)]), ...box("trun", [...be(0x200, 4), ...be(3, 4), ...be(0, 12)])];
    const whole = [...box("ftyp", be(0, 8)), ...moov, ...piece(each, sound), ...piece(same)];
    expect(await videoLength(file(whole))).toBe(2);
    // A recording that was cut off in its last piece still has the ones before it.
    expect(await videoLength(file([...box("ftyp", be(0, 8)), ...moov, ...piece(each, sound), ...piece(same).slice(0, 30)]))).toBe(1.5);
    expect(await videoLength(file([...box("ftyp", be(0, 8)), ...moov]))).toBeNull();
    // One that says it has more pictures than are there.
    const lies = [...box("tfhd", [...be(0, 4), ...be(1, 4)]), ...box("trun", [...be(0x100, 4), ...be(0xffffffff, 4), ...be(1, 4)])];
    await expect(videoLength(file([...moov, ...piece(lies)]))).rejects.toThrow(RangeError);
  });

  it("is null for a file that doesn't say, is cut off or is something else", async () => {
    const mp4 = [...box("ftyp", be(0, 8)), ...box("moov", mvhd(600, 1500))];
    for (const b of [[], [1, 2], [...Buffer.from("not a video at all, only words")], mp4.slice(0, 40), box("moov", mvhd(0, 5)), box("moov", mvhd(600, 0)), be(0, 64)]) expect(await videoLength(file(b))).toBeNull();
    expect(await videoLength(webm([]))).toBeNull();
    expect(await videoLength(file([0x1a, 0x45, 0xdf, 0xa3, 0x00, 0x00, 0x00, 0x00, 0x00]))).toBeNull();
  });
});
