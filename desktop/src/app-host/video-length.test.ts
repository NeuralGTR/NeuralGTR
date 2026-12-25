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

  it("is null for a file that doesn't say, is cut off or is something else", async () => {
    const mp4 = [...box("ftyp", be(0, 8)), ...box("moov", mvhd(600, 1500))];
    for (const b of [[], [1, 2], [...Buffer.from("not a video at all, only words")], mp4.slice(0, 40), box("moov", mvhd(0, 5)), box("moov", mvhd(600, 0)), be(0, 64)]) expect(await videoLength(file(b))).toBeNull();
    expect(await videoLength(webm([]))).toBeNull();
    expect(await videoLength(file([0x1a, 0x45, 0xdf, 0xa3, 0x00, 0x00, 0x00, 0x00, 0x00]))).toBeNull();
  });
});
