/**
 * Links the website (app/page.tsx) and the Code page share (docs/product/web.md#website). Each is null until it
 * exists, and the pages say so plainly instead of linking nowhere.
 */

/** Where the desktop app downloads from (the repository's latest release). Null: "Coming soon". */
export const DOWNLOAD_URL: string | null = null;

/**
 * The public source repository. Null hides every "open source" mention: the code is AGPL-3.0, but pages say it only
 * while anyone can read the repository (docs/product/direction.md).
 */
export const SOURCE_URL: string | null = "https://github.com/yourscemal/NeuralGTR";
