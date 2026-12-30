/**
 * Links the website (app/page.tsx) and the Code page share (docs/product/web.md#website). Each is null until it
 * exists, and the pages say so plainly instead of linking nowhere.
 */

/** The latest release on GitHub, with every file and checksum; set once the desktop app is out. The site's buttons start a download through /download/<package> (lib/changelog/downloads.ts). Null: "Coming soon". */
export const DOWNLOAD_URL: string | null = "https://github.com/NeuralGTR/NeuralGTR/releases/latest";

/** Whether our own Windows installer carries a signature. While it doesn't, the download page says that Windows may warn, with the file's SHA-256. */
export const WINDOWS_SIGNED: boolean = false;

/** `/download/<this>`: the last desktop app before the native one, which the native app links to (lib/changelog/downloads.ts). */
export const EARLIER = "earlier";

/**
 * Whether a published desktop release has Local Anywhere (docs/product/local-anywhere.md). True since
 * 0.2.0; false makes the website, the comparison and the model say it comes with the next release.
 */
export const ANYWHERE_OUT: boolean = true;

/** The browser extension's Chrome Web Store page. Null: not in the store yet (the model says so, lib/models/products.ts). */
export const EXTENSION_URL: string | null = null;

/**
 * The public source repository. Null hides every "open source" mention: the code is AGPL-3.0, but pages say it only
 * while anyone can read the repository (docs/product/direction.md).
 */
export const SOURCE_URL: string | null = "https://github.com/NeuralGTR/NeuralGTR";

/** Where people and companies write to us (the /contact and legal pages, and the structured data; the footer links to /contact). */
export const CONTACT_EMAIL = "neuralgtr@gmail.com";

/** A `mailto:` link to CONTACT_EMAIL with a subject, so messages arrive sorted by what they're about. */
export const contactHref = (subject?: string) => `mailto:${CONTACT_EMAIL}${subject ? `?subject=${encodeURIComponent(subject)}` : ""}`;

export type SocialId = "discord" | "x" | "instagram" | "tiktok" | "youtube";

/** NeuralGTR's Discord server and social accounts: the footer, the /contact page and the Organization structured data's
 * `sameAs`. The README and its translations list the same ones. */
export const SOCIAL_LINKS: { id: SocialId; name: string; handle: string; url: string }[] = [
  { id: "discord", name: "Discord", handle: "NeuralGTR", url: "https://discord.gg/GC95BDGfcW" },
  { id: "x", name: "X", handle: "@neuralgtr", url: "https://x.com/neuralgtr" },
  { id: "instagram", name: "Instagram", handle: "@neuralgtr", url: "https://www.instagram.com/neuralgtr" },
  { id: "tiktok", name: "TikTok", handle: "@neuralgtr_", url: "https://www.tiktok.com/@neuralgtr_" },
  { id: "youtube", name: "YouTube", handle: "@neuralgtr", url: "https://www.youtube.com/@neuralgtr" },
];
