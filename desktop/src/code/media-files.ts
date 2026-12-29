/**
 * Pictures and PDFs as the model gets them (docs/product/code.md#pictures-and-pdfs), for `read_file` and ngtr's
 * attachments (cli/attach.ts): a picture scaled down to a data URL, a PDF as its text. Everything here is JavaScript, so
 * the one-file bundles and ngtr's npm package keep no native parts, and a broken file can't harm the process.
 */

import path from "node:path";

import { pdfText } from "@/lib/agent/node/pdf";
import { MAX_IMAGE_SIDE } from "@/lib/chat/attachment-content";

export const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
export const MAX_PDF_BYTES = 20 * 1024 * 1024;

const IMAGE_TYPES: Record<string, string> = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp" };

/** The type of a picture a model can look at, by its name's ending; undefined for any other file. */
export const imageType = (file: string): string | undefined => {
  const ext = path.extname(file).toLowerCase();
  return Object.hasOwn(IMAGE_TYPES, ext) ? IMAGE_TYPES[ext] : undefined;
};
export const isPdf = (file: string) => path.extname(file).toLowerCase() === ".pdf";

/** The picture library, loaded when the first picture is read. WebP has no decoder in it. */
const loadJimp = async () => {
  const [{ createJimp }, gif, jpeg, png, { methods }] = await Promise.all([import("@jimp/core"), import("@jimp/js-gif"), import("@jimp/js-jpeg"), import("@jimp/js-png"), import("@jimp/plugin-resize")]);
  return createJimp({ formats: [png.default, jpeg.default, gif.default], plugins: [methods] });
};
let jimp: ReturnType<typeof loadJimp> | null = null;

/**
 * An image as it goes to the model, the same as in the app (lib/chat/attachments.ts): at most MAX_IMAGE_SIDE on its
 * longest side, a JPEG at quality 85 on white. A WebP, which can't be decoded here, goes as it is.
 */
export async function imageDataUrl(data: Buffer, mime: string, name: string): Promise<string> {
  if (mime === "image/webp") return `data:${mime};base64,${data.toString("base64")}`;
  const img = await (await (jimp ??= loadJimp())).fromBuffer(data).catch(() => {
    throw new Error(`${name} isn't an image that can be read.`);
  });
  const scale = Math.min(1, MAX_IMAGE_SIDE / Math.max(img.width, img.height));
  if (scale < 1) img.resize({ w: Math.max(1, Math.round(img.width * scale)), h: Math.max(1, Math.round(img.height * scale)) });
  // JPEG has no transparency: blend every pixel onto white, as the app's canvas does.
  const px = img.bitmap.data;
  for (let i = 0; i < px.length; i += 4) {
    const a = px[i + 3] / 255;
    for (let c = 0; c < 3; c++) px[i + c] = Math.round(px[i + c] * a + 255 * (1 - a));
    px[i + 3] = 255;
  }
  return `data:image/jpeg;base64,${(await img.getBuffer("image/jpeg", { quality: 85 })).toString("base64")}`;
}

/** A PDF's text, page by page. Throws, in words for the user or the model, when there is none to read. */
export async function readPdf(data: Buffer, name: string): Promise<string> {
  const text = await pdfText(data).catch((e: unknown) => {
    const locked = e instanceof Error && e.name === "PasswordException";
    throw new Error(locked ? `${name} is locked with a password.` : `${name} isn't a PDF that can be read.`);
  });
  if (text === null) throw new Error(`${name} is a scanned PDF: its pages are pictures, with no text to read. Attached to a message in the app, its pages are shown to a model that reads images.`);
  return text;
}
