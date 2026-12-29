/**
 * A page's accessibility tree (CDP `Accessibility.getFullAXTree`) as the text the model reads: one line per meaningful
 * node, indented by depth, controls tagged with a ref (`[e12]`) that the other tools act on. Pure, so it is tested
 * without a browser (snapshot.test.ts). Shared by the browser extension and the desktop app's built-in browser.
 */

/** The parts of a CDP AXNode this reads. */
export interface AXNode {
  nodeId: string;
  ignored?: boolean;
  role?: { value?: unknown };
  name?: { value?: unknown };
  value?: { value?: unknown };
  description?: { value?: unknown };
  properties?: { name: string; value: { value?: unknown } }[];
  childIds?: string[];
  parentId?: string;
  backendDOMNodeId?: number;
}

/** Element refs of one document: the same element keeps its ref across snapshots until the page navigates. */
export class Refs {
  private next = 1;
  private byNode = new Map<number, string>();
  private byRef = new Map<string, number>();
  ref(backendId: number): string {
    let r = this.byNode.get(backendId);
    if (!r) {
      r = `e${this.next++}`;
      this.byNode.set(backendId, r);
      this.byRef.set(r, backendId);
    }
    return r;
  }
  node(ref: string): number | undefined {
    return this.byRef.get(ref.trim().replace(/^\[|\]$/g, ""));
  }
  clear() {
    this.byNode.clear();
    this.byRef.clear();
  }
}

const CONTROLS = new Set([
  "button",
  "link",
  "textbox",
  "searchbox",
  "combobox",
  "listbox",
  "checkbox",
  "radio",
  "option",
  "switch",
  "tab",
  "menuitem",
  "menuitemcheckbox",
  "menuitemradio",
  "slider",
  "spinbutton",
  "treeitem",
  "textarea",
]);
/** Roles that only wrap others: their children are shown in their place. */
const WRAPPERS = new Set(["generic", "none", "presentation", "group", "div", "section", "paragraph", "Section", "LineBreak", "InlineTextBox", "LayoutTable", "LayoutTableRow", "LayoutTableCell"]);
const SHOWN_PROPS = ["checked", "pressed", "selected", "expanded", "disabled", "required", "invalid", "level", "focused"];

const text = (v: { value?: unknown } | undefined) => (v && v.value !== undefined && v.value !== null ? String(v.value).replace(/\s+/g, " ").trim() : "");
const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s);

export interface SnapshotOptions {
  /** Controls only, without the page's text (a long page). */
  interactive?: boolean;
  /** Stop after this many characters (the rest is summed up in a line). */
  maxChars?: number;
  /** A node whose value and content are left out: what a field for a secret holds. */
  secret?: (backendId: number) => boolean;
  /** What to do about a page that is too long, or that has nothing yet, in the names of the tools at hand. */
  hints?: { long: string; empty: string };
}

/** Gives a control its ref, or none when the tools can't act on it. */
export interface RefGiver {
  ref(backendId: number): string | undefined;
}

const HINTS = {
  long: "use user_browser_find, or user_browser_snapshot with interactive true",
  empty: "Try user_browser_wait, then a new snapshot",
};

/** The tree as text, refs added to `refs`; the first line is the page's title and address. */
export function formatTree(nodes: readonly AXNode[], refs: RefGiver, page: { title: string; url: string }, o: SnapshotOptions = {}): string {
  const max = o.maxChars ?? 24_000;
  const hints = o.hints ?? HINTS;
  const byId = new Map(nodes.map((n) => [n.nodeId, n]));
  const root = nodes.find((n) => !n.parentId || !byId.has(n.parentId)) ?? nodes[0];
  const lines: string[] = [`Page: ${cut(page.title || "(no title)", 200)} · ${page.url}`];
  let size = lines[0].length;
  let dropped = 0;

  const walk = (n: AXNode | undefined, depth: number, seen: Set<string>) => {
    if (!n || seen.has(n.nodeId)) return;
    seen.add(n.nodeId);
    const role = text(n.role);
    const name = text(n.name);
    const kids = () => {
      for (const c of n.childIds ?? []) walk(byId.get(c), depth, seen);
    };
    if (n.ignored || role === "RootWebArea" || role === "WebArea" || (WRAPPERS.has(role) && !name) || role === "InlineTextBox") {
      // A wrapper: its children in its place (a named group keeps a line of its own below).
      if (!(WRAPPERS.has(role) && name && !n.ignored)) return kids();
    }
    const control = CONTROLS.has(role) || (role === "generic" && n.properties?.some((p) => p.name === "focusable" && p.value.value === true) && !!name);
    if (role === "StaticText" || role === "text") {
      if (!o.interactive && name) push(depth, `text: ${cut(name, 300)}`);
      return;
    }
    if (o.interactive && !control) {
      // Controls only: keep looking inside without a line for this node.
      for (const c of n.childIds ?? []) walk(byId.get(c), depth, seen);
      return;
    }
    let line = `- ${role || "node"}`;
    if (name) line += ` "${cut(name, 200)}"`;
    const secret = n.backendDOMNodeId !== undefined && !!o.secret?.(n.backendDOMNodeId);
    const value = secret ? "" : text(n.value);
    if (secret) line += " (secret: only the user types here)";
    if (value && value !== name) line += ` value="${cut(value, 200)}"`;
    for (const p of n.properties ?? []) {
      if (!SHOWN_PROPS.includes(p.name)) continue;
      const v = p.value.value;
      if (v === false || v === undefined || v === "false") continue;
      line += v === true || v === "true" ? ` ${p.name}` : ` ${p.name}=${String(v)}`;
    }
    const ref = control && n.backendDOMNodeId !== undefined ? refs.ref(n.backendDOMNodeId) : undefined;
    if (ref) line += ` [${ref}]`;
    push(depth, line);
    // What was typed into a field is also the text inside it.
    if (secret) return;
    // A named node's text is its name already (a button's label, a heading): don't repeat it as text below.
    for (const c of n.childIds ?? []) {
      const k = byId.get(c);
      if (k && name && text(k.role) === "StaticText" && (control || text(k.name) === name)) continue;
      walk(k, depth + 1, seen);
    }
  };

  function push(depth: number, line: string) {
    const full = `${"  ".repeat(Math.min(depth, 12))}${line}`;
    if (size + full.length + 1 > max) {
      dropped++;
      return;
    }
    // Two text lines in a row at the same depth read as one.
    const last = lines.at(-1)!;
    if (line.startsWith("text: ") && last.trimStart().startsWith("text: ") && last.length - last.trimStart().length === full.length - full.trimStart().length && last.length < 400) {
      lines[lines.length - 1] = `${last} ${line.slice(6)}`;
      size += line.length - 5;
      return;
    }
    lines.push(full);
    size += full.length + 1;
  }

  walk(root, 0, new Set());
  if (dropped) lines.push(`… ${dropped} more lines not shown (the page is long): ${hints.long}.`);
  if (lines.length === 1) lines.push(`(The page has nothing to show yet: it may still be loading. ${hints.empty}.)`);
  return lines.join("\n");
}

/** Nodes whose name, value or role match every word of the query, as snapshot lines with refs (at most `limit`). */
export function findNodes(nodes: readonly AXNode[], refs: Refs, query: string, limit = 25): string {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const found: string[] = [];
  for (const n of nodes) {
    if (n.ignored) continue;
    const role = text(n.role);
    const name = text(n.name);
    if (!name && !text(n.value)) continue;
    if (role === "InlineTextBox" || role === "StaticText") continue;
    const hay = `${role} ${name} ${text(n.value)} ${text(n.description)}`.toLowerCase();
    if (!words.every((w) => hay.includes(w))) continue;
    const ref = n.backendDOMNodeId !== undefined ? ` [${refs.ref(n.backendDOMNodeId)}]` : "";
    found.push(`- ${role} "${cut(name, 200)}"${text(n.value) ? ` value="${cut(text(n.value), 100)}"` : ""}${ref}`);
    if (found.length >= limit) break;
  }
  return found.length ? found.join("\n") : `Nothing on the page matches “${query}”. Take a user_browser_snapshot to see what is there.`;
}
