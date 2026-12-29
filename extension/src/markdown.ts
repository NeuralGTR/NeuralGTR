/**
 * The small part of Markdown that replies use (paragraphs, headings, lists, quotes, code blocks, inline code, bold,
 * italics, links), parsed into a plain tree. The side panel builds DOM nodes from it with textContent only, so text
 * from the model or a web page can never become markup. Links are kept only for http(s) addresses.
 */

export type Inline = { t: "text"; v: string } | { t: "code"; v: string } | { t: "b"; c: Inline[] } | { t: "i"; c: Inline[] } | { t: "a"; href: string; c: Inline[] };

export type Block =
  | { t: "p"; c: Inline[] }
  | { t: "h"; level: 1 | 2 | 3; c: Inline[] }
  | { t: "code"; lang: string; v: string }
  | { t: "ul" | "ol"; items: Inline[][] }
  | { t: "quote"; c: Inline[] };

const safeHref = (href: string) => (/^https?:\/\//i.test(href) ? href : null);

/** Inline spans, earliest match first: `code`, [text](url), **bold**, *italic* / _italic_, bare URLs. */
export function inline(src: string): Inline[] {
  const out: Inline[] = [];
  const text = (v: string) => {
    if (!v) return;
    const last = out.at(-1);
    if (last?.t === "text") last.v += v;
    else out.push({ t: "text", v });
  };
  const re = /`([^`\n]+)`|\[([^\]\n]+)\]\(([^)\s]+)\)|\*\*([^*\n]+?)\*\*|__([^_\n]+?)__|(?<![\w*])\*([^*\n]+?)\*(?!\w)|(?<!\w)_([^_\n]+?)_(?!\w)|(https?:\/\/[^\s<>()]+[^\s<>().,;:!?'"])/g;
  let at = 0;
  for (const m of src.matchAll(re)) {
    text(src.slice(at, m.index));
    at = m.index + m[0].length;
    if (m[1] !== undefined) out.push({ t: "code", v: m[1] });
    else if (m[2] !== undefined) {
      const href = safeHref(m[3]);
      if (href) out.push({ t: "a", href, c: inline(m[2]) });
      else text(m[2]);
    } else if (m[4] !== undefined || m[5] !== undefined) out.push({ t: "b", c: inline(m[4] ?? m[5]) });
    else if (m[6] !== undefined || m[7] !== undefined) out.push({ t: "i", c: inline(m[6] ?? m[7]) });
    else if (m[8] !== undefined) out.push({ t: "a", href: m[8], c: [{ t: "text", v: m[8] }] });
  }
  text(src.slice(at));
  return out;
}

const BULLET = /^\s{0,3}[-*+]\s+(.*)$/;
const NUMBER = /^\s{0,3}\d{1,3}[.)]\s+(.*)$/;

/** Blocks of a reply. An unclosed code fence (a reply still streaming) runs to the end. */
export function parse(src: string): Block[] {
  const lines = src.replace(/\r\n?/g, "\n").split("\n");
  const out: Block[] = [];
  let para: string[] = [];
  const flush = () => {
    if (para.length) out.push({ t: "p", c: inline(para.join("\n")) });
    para = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fence = /^\s{0,3}(```+|~~~+)\s*([\w+#.-]*)/.exec(line);
    if (fence) {
      flush();
      const body: string[] = [];
      for (i++; i < lines.length && !lines[i].trimStart().startsWith(fence[1]); i++) body.push(lines[i]);
      out.push({ t: "code", lang: fence[2], v: body.join("\n") });
      continue;
    }
    if (!line.trim()) {
      flush();
      continue;
    }
    const h = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (h) {
      flush();
      out.push({ t: "h", level: Math.min(3, h[1].length) as 1 | 2 | 3, c: inline(h[2]) });
      continue;
    }
    const list = BULLET.exec(line) ? "ul" : NUMBER.exec(line) ? "ol" : null;
    if (list) {
      flush();
      const re = list === "ul" ? BULLET : NUMBER;
      const items: string[] = [];
      for (; i < lines.length; i++) {
        const m = re.exec(lines[i]);
        if (m) items.push(m[1]);
        // A wrapped line of the item before it.
        else if (lines[i].trim() && /^\s{2,}/.test(lines[i]) && items.length) items[items.length - 1] += ` ${lines[i].trim()}`;
        else break;
      }
      i--;
      out.push({ t: list, items: items.map(inline) });
      continue;
    }
    if (/^\s{0,3}>/.test(line)) {
      flush();
      const body: string[] = [];
      for (; i < lines.length && /^\s{0,3}>/.test(lines[i]); i++) body.push(lines[i].replace(/^\s{0,3}>\s?/, ""));
      i--;
      out.push({ t: "quote", c: inline(body.join("\n")) });
      continue;
    }
    para.push(line);
  }
  flush();
  return out;
}
