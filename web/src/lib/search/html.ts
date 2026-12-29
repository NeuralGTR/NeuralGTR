/** Turns a fetched HTML page into plain readable text (no DOM needed, runs anywhere). */

const DROP_BLOCKS = /<(script|style|noscript|svg|template|iframe|nav|footer|header|aside|form|button|select)\b[^>]*>[\s\S]*?<\/\1>/gi;
const BLOCK_TAGS = /<\/?(p|div|section|article|main|br|li|ul|ol|h[1-6]|tr|table|blockquote|pre|dd|dt|figcaption)\b[^>]*>/gi;
/**
 * Reference lists and footnote markers (Wikipedia's `ol.references`, `sup.reference`, edit links):
 * lists of other articles' titles, which mention other subjects and read like facts out of context.
 */
const DROP_REFERENCES =
  /<(ol|ul|div)\b[^>]*class="[^"]*\b(references|reflist|refbegin|mw-references-wrap)\b[^"]*"[^>]*>[\s\S]*?<\/\1>|<(sup|span)\b[^>]*class="[^"]*\b(reference|mw-editsection|noprint)\b[^"]*"[^>]*>[\s\S]*?<\/\3>/gi;
/**
 * Table cells stay apart (`a | b`) and rows end with `;`, so a comparison table doesn't read as
 * one run of words (passages join lines with spaces).
 */
const CELL_END = /<\/t[dh]\s*>/gi;
const ROW_END = /<\/tr\s*>/gi;

const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", hellip: "…", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“" };

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const code = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : m;
    }
    return NAMED[e.toLowerCase()] ?? m;
  });
}

export function htmlToText(html: string): { title: string; text: string } {
  const title = decodeEntities(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? "")
    .replace(/\s+/g, " ")
    .trim();
  // Prefer the main content when the page marks it.
  const main = /<(main|article)\b[^>]*>([\s\S]*)<\/\1>/i.exec(html)?.[2] ?? html;
  const text = decodeEntities(
    main
      .replace(/<!--[\s\S]*?-->/g, " ")
      .replace(DROP_BLOCKS, " ")
      .replace(DROP_REFERENCES, " ")
      .replace(CELL_END, " | ")
      .replace(ROW_END, " ;\n")
      .replace(BLOCK_TAGS, "\n")
      .replace(/<[^>]+>/g, " "),
  )
    .split("\n")
    .map((line) =>
      line
        .replace(/[ \t\r\f\v]+/g, " ")
        .replace(/(\s*\|\s*)+(;?)$/, "$2")
        .trim(),
    )
    .filter(Boolean)
    .join("\n");
  return { title, text };
}
