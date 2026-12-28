/**
 * The page that draws Mermaid diagrams and AVIF pictures for the native app (docs/product/desktop-core.md#diagrams). Mermaid needs a browser to
 * measure its words, so the window opens this page in the system's web view, too small to be seen, and gets each diagram back
 * as a picture. AVIF is read here too: every web view can, and a damaged file stays in its process. A diagram's text comes from a model: the page reaches no network and has no frames, and the text is never part
 * of the page itself.
 */

import { randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export type Drawer = { kind: "drawer"; page: string; parts: string[] };

/** Mermaid, compressed and as text (scripts/build-main.mjs puts it beside the host). */
const FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), "app-host-mermaid.txt");
/** Told to the page in pieces: a page may be 2 MB at most on Windows. */
const PIECE = 400_000;

/**
 * Words with tags in them, which are HTML in the web app: a drawing can have none, so their looks are drawn. Written out as text into
 * the page too, so it uses nothing from around it.
 */
export function wording() {
  /** The kinds whose words are HTML in the web app. In the others a tag is shown as it is written, there too. */
  const HTML = /^(flowchart|graph|state|class|er|mindmap|block|kanban|requirement)/;
  const LOOKS: Record<string, [string, string]> = { b: ["font-weight", "bold"], i: ["font-style", "italic"], u: ["text-decoration", "underline"], s: ["text-decoration", "line-through"] };
  const SAME: Record<string, string> = { strong: "b", em: "i", ins: "u", del: "s", strike: "s" };
  // Marks that have no width and that nothing draws, as a drawing has no tags. One of MARKS alone begins a look, one after END
  // ends it. Two ENDs, digits and an END change the color to that one of `colors`.
  const MARKS = "\u2061\u2062\u2063\u2064";
  const END = String.fromCharCode(0x2060);
  let colors = [""];

  /** The color that a tag gives its words. Only what is plainly one: it becomes part of the drawing's style. */
  function colorOf(tag: string): string {
    const said = /(?:^|[\s"';])color\s*[:=]\s*["']?\s*(#[\da-f]{3,8}|[a-z]+|(?:rgb|hsl)a?\([\d\s.,%/-]+\))(?=[\s"';]|$)/i.exec(tag);
    return said?.[1] ?? "";
  }

  /** A diagram's text without the tags in its words: those for a look or a color become marks, the others go. */
  function untagged(text: string): string {
    const plain = text.replace(new RegExp(`[${MARKS}${END}]`, "g"), "").replace(/<\/(?:p|div|li|h[1-6])>\s*(?=<(?:p|div|li|h[1-6])\b)/gi, "<br/>");
    colors = [""];
    // Which color each open tag left behind, by its name.
    const open: { name: string; before: number }[] = [];
    let color = 0;
    const turn = (to: number) => {
      if (to === color) return "";
      color = to;
      return END + END + [...to.toString(4)].map((d) => MARKS[Number(d)]).join("") + END;
    };
    return plain.replace(/<(\/?)(b|strong|i|em|u|ins|s|del|strike|span|small|big|font|code|sub|sup|mark|center|p|div|ul|ol|li|h[1-6])(\s[^<>]*)?>/gi, (_, end: string, tag: string, more = "") => {
      const name = tag.toLowerCase();
      const look = Object.keys(LOOKS).indexOf(SAME[name] ?? name);
      const mark = look < 0 ? "" : (end ? END : "") + MARKS[look];
      if (end) {
        const at = open.map((o) => o.name).lastIndexOf(name);
        return at < 0 ? mark : turn(open.splice(at)[0].before) + mark;
      }
      open.push({ name, before: color });
      const said = colorOf(more);
      return mark + (said ? turn(colors.push(said) - 1) : "");
    });
  }

  /** Gives the words between the marks their look, and takes the marks out. Mermaid may break a line anywhere, in a mark too. */
  function styled(svg: SVGSVGElement) {
    for (const words of svg.querySelectorAll("text")) {
      const on = new Set<string>();
      let [mark, color] = ["", ""];
      const walk = document.createTreeWalker(words, NodeFilter.SHOW_TEXT);
      const all: Text[] = [];
      while (walk.nextNode()) all.push(walk.currentNode as Text);
      for (const node of all) {
        const made: SVGTSpanElement[] = [];
        let piece = "";
        const put = () => {
          if (!piece) return;
          const span = document.createElementNS("http://www.w3.org/2000/svg", "tspan");
          span.textContent = piece;
          for (const look of on) span.style.setProperty(...LOOKS[look]);
          if (color) span.style.setProperty("fill", color, "important");
          made.push(span);
          piece = "";
        };
        for (const c of node.data) {
          const digit = MARKS.indexOf(c);
          if (digit < 0 && c !== END) {
            piece += c;
            continue;
          }
          put();
          const look = Object.keys(LOOKS)[digit];
          if (mark.length > 1 && c === END) {
            color = colors[parseInt([...mark.slice(2)].map((d) => MARKS.indexOf(d)).join(""), 4)] ?? "";
            mark = "";
          } else if (mark.length > 1 || c === END) mark += c;
          else {
            if (mark) on.delete(look);
            else on.add(look);
            mark = "";
          }
        }
        if (!made.length && piece === node.data && !on.size && !color) continue;
        put();
        node.replaceWith(...made);
      }
    }
  }

  /** The words of a state in the middle of its box: Mermaid begins them at the left when they aren't HTML. */
  function centered(svg: SVGSVGElement) {
    for (const label of svg.querySelectorAll<SVGGElement>("g.node > g.label")) {
      const words = label.querySelector("text");
      if (!words?.textContent?.trim()) continue;
      words.style.textAnchor = "middle";
      const box = label.getBBox();
      const y = label.transform.baseVal.consolidate()?.matrix.f ?? 0;
      label.setAttribute("transform", `translate(${-(box.x + box.width / 2)}, ${y})`);
    }
  }

  return {
    /** What Mermaid is given to draw. */
    before: (text: string, kind: string) => (HTML.test(kind) ? untagged(text) : text),
    /** What becomes of its drawing. */
    after(svg: SVGSVGElement, kind: string) {
      styled(svg);
      if (kind.startsWith("state")) centered(svg);
    },
  };
}

/** What runs in the page. It is written out as text, so it uses nothing from around it. */
/* v8 ignore start */
function run(nonce: string, words: ReturnType<typeof wording>): void {
  type Mermaid = { initialize(o: object): void; detectType(text: string): string; render(id: string, text: string, room: Element): Promise<{ svg: string }> };
  const say = (m: object) => (window as unknown as { ipc: { postMessage(s: string): void } }).ipc.postMessage(JSON.stringify(m));
  const room = document.getElementById("room")!;
  const parts: string[] = [];
  let count = 0;

  async function load() {
    const packed = Uint8Array.from(atob(parts.splice(0).join("")), (c) => c.charCodeAt(0));
    const script = document.createElement("script");
    script.nonce = nonce;
    script.textContent = await new Response(new Blob([packed]).stream().pipeThrough(new DecompressionStream("gzip"))).text();
    document.head.append(script);
    say({ loaded: true });
  }

  async function picture(source: string, dark: boolean) {
    const mermaid = (window as unknown as { mermaid: Mermaid }).mermaid;
    mermaid.initialize({
      startOnLoad: false,
      theme: dark ? "dark" : "default",
      securityLevel: "strict",
      suppressErrorRendering: true,
      // Words as shapes of the drawing: HTML in one can't be made a picture.
      htmlLabels: false,
      flowchart: { htmlLabels: false },
      secure: ["secure", "securityLevel", "startOnLoad", "maxTextSize", "maxEdges", "suppressErrorRendering", "htmlLabels"],
    });
    let kind = "";
    try {
      kind = mermaid.detectType(source);
    } catch {
      // Drawing it says what is wrong.
    }
    room.innerHTML = (await mermaid.render(`d${++count}`, words.before(source, kind), room)).svg;
    const svg = room.querySelector("svg")!;
    words.after(svg, kind);
    const box = svg.viewBox.baseVal;
    const width = Math.max(1, Math.ceil(box?.width || svg.getBoundingClientRect().width));
    const height = Math.max(1, Math.ceil(box?.height || svg.getBoundingClientRect().height));
    svg.setAttribute("width", String(width));
    svg.setAttribute("height", String(height));
    const drawn = new XMLSerializer().serializeToString(svg);
    const image = new Image();
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(drawn)}`;
    await image.decode();
    const by = Math.min(2, 4096 / width, 4096 / height);
    const sheet = document.createElement("canvas");
    sheet.width = Math.max(1, Math.round(width * by));
    sheet.height = Math.max(1, Math.round(height * by));
    sheet.getContext("2d")!.drawImage(image, 0, 0, sheet.width, sheet.height);
    return { width, svg: drawn, png: sheet.toDataURL("image/png").split(",")[1] };
  }

  /** A picture as a PNG, its longer side at most `side`. The browser turns it upright and refuses one that is too large. */
  async function png(data: string, side: number) {
    const image = new Image();
    image.src = `data:image/avif;base64,${data}`;
    await image.decode();
    const by = Math.min(1, side / Math.max(image.naturalWidth, image.naturalHeight));
    const sheet = document.createElement("canvas");
    sheet.width = Math.max(1, Math.round(image.naturalWidth * by));
    sheet.height = Math.max(1, Math.round(image.naturalHeight * by));
    sheet.getContext("2d")!.drawImage(image, 0, 0, sheet.width, sheet.height);
    return sheet.toDataURL("image/png").split(",")[1];
  }

  const why = (e: unknown) => String((e as Error)?.message ?? e);
  addEventListener("everglass", (e) => {
    const m = JSON.parse(String((e as CustomEvent).detail)) as { part?: string; load?: true; id?: number; text?: string; side?: number };
    if (typeof m.part === "string") parts.push(m.part);
    else if (m.load) load().catch((e) => say({ failed: why(e) }));
    else if (typeof m.side === "number") {
      const { id, side } = m;
      png(parts.splice(0).join(""), side).then((png) => say({ id, png }), (e) => say({ id, error: why(e) }));
    } else if (typeof m.text === "string") {
      const { id, text } = m;
      (async () => say({ id, light: await picture(text, false), dark: await picture(text, true) }))()
        .catch((e) => say({ id, error: why(e) }))
        .finally(() => room.replaceChildren());
    }
  });
  say({ ready: true });
}
/* v8 ignore stop */

export function drawerPage(): string {
  const nonce = randomBytes(18).toString("base64");
  const policy = `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; img-src data:; frame-src 'none'; connect-src 'none'; base-uri 'none'; form-action 'none'`;
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy}"><title>Diagrams</title>
<style>html,body{margin:0;overflow:hidden}#room{position:absolute;top:0;left:0;width:800px}</style></head>
<body><div id="room"></div><script nonce="${nonce}">(${run.toString()})(${JSON.stringify(nonce)},(${wording.toString()})());</script></body></html>`;
}

export function drawer(): Drawer {
  if (!existsSync(FILE)) throw new Error("This build can't draw diagrams.");
  const packed = readFileSync(FILE, "utf8");
  return { kind: "drawer", page: drawerPage(), parts: packed.match(new RegExp(`.{1,${PIECE}}`, "gs")) ?? [] };
}
