import { renderUnicodeCompact } from "uqr";

/** A link as a QR code a phone can scan from a terminal: two rows of modules per line, with the quiet border. */
export const qrText = (link: string): string => renderUnicodeCompact(link, { border: 2, ecc: "L" });
