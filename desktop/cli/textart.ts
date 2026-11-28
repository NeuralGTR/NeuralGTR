/**
 * Mermaid diagrams and LaTeX as plain text for ngtr's full-screen interface (docs/product/desktop.md#the-full-screen-interface).
 * A terminal can't draw them, so flowcharts become one row per edge, sequence diagrams one row per message, and math
 * the Unicode it reads as (α, ∑, x², √(x)). What isn't understood comes back as it was, never dropped.
 */

// ---------- Mermaid ----------

/** A node written as `A[Label]`, `A(Label)`, `A{Label}`, `A((Label))`, `A>Label]` or a bare id. */
const NODE = /^\s*([\w.-]+)\s*(?:\[\[(.+?)\]\]|\(\((.+?)\)\)|\[\((.+?)\)\]|\[\/(.+?)\/\]|\[(.+?)\]|\((.+?)\)|\{\{(.+?)\}\}|\{(.+?)\}|>(.+?)\])?\s*$/;
const ARROW = /\s*(-->|---|-\.->|-\.-|==>|===|--[ox]|<-->|--\s*[^-|>]+?\s*-->|==\s*[^=|>]+?\s*==>)\s*(?:\|([^|]*)\|\s*)?/;

const unquote = (s: string) => s.trim().replace(/^"(.*)"$/, "$1");

/** Text rows for a Mermaid diagram, or null when it is a kind this doesn't draw (the source is shown instead). */
export function mermaidText(src: string): string[] | null {
  const lines = src
    .split("\n")
    .map((l) => l.replace(/%%.*$/, "").trim())
    .filter(Boolean);
  const head = lines[0]?.toLowerCase() ?? "";
  if (/^(graph|flowchart)\b/.test(head)) return flowchart(lines.slice(1), /\b(lr|rl)\b/.test(head) ? "→" : "↓");
  if (head.startsWith("sequencediagram")) return sequence(lines.slice(1));
  return null;
}

function flowchart(lines: string[], dir: string): string[] | null {
  const labels = new Map<string, string>();
  const name = (raw: string) => {
    const m = NODE.exec(raw);
    if (!m) return unquote(raw);
    const label = m.slice(2).find((x) => x !== undefined);
    if (label) labels.set(m[1], unquote(label));
    return m[1];
  };
  const edges: { from: string; to: string; text?: string; dotted: boolean }[] = [];
  const alone: string[] = [];
  for (const line of lines) {
    if (/^(subgraph|end|classDef|class|style|linkStyle|click|direction)\b/.test(line)) continue;
    const parts = line.split(ARROW);
    // split with two groups: node, arrow, label, node, arrow, label, node...
    if (parts.length < 4) {
      const n = line.split("&").map((x) => name(x));
      alone.push(...n);
      continue;
    }
    for (let i = 0; i + 3 < parts.length; i += 3) {
      const arrow = parts[i + 1];
      const inArrow = /^(?:--|==)\s*(.+?)\s*(?:-->|==>)$/.exec(arrow)?.[1];
      const text = (parts[i + 2] ?? "").trim() || inArrow;
      for (const from of parts[i].split("&"))
        for (const to of parts[i + 3].split("&")) edges.push({ from: name(from), to: name(to), text: text ? unquote(text) : undefined, dotted: arrow.includes(".") });
    }
  }
  if (!edges.length && !alone.length) return null;
  const show = (id: string) => labels.get(id) ?? id;
  const rows = edges.map((e) => `${show(e.from)} ${e.dotted ? "┄" : "─"}${e.text ? `${e.text}${e.dotted ? "┄" : "─"}` : ""}${dir === "→" ? "▶" : "▼"} ${show(e.to)}`);
  const linked = new Set(edges.flatMap((e) => [e.from, e.to]));
  for (const id of alone) if (!linked.has(id)) rows.push(`□ ${show(id)}`);
  return rows;
}

function sequence(lines: string[]): string[] | null {
  const alias = new Map<string, string>();
  const rows: string[] = [];
  for (const line of lines) {
    const who = /^(participant|actor)\s+(\S+)(?:\s+as\s+(.+))?$/i.exec(line);
    if (who) {
      alias.set(who[2], who[3]?.trim() ?? who[2]);
      continue;
    }
    const msg = /^([^-<>+]+?)\s*(-->>|->>|-->|->|--x|-x|--\)|-\))\s*[+-]?\s*([^:]+?)\s*:\s*(.*)$/.exec(line);
    if (msg) {
      const [, a, arrow, b, text] = msg;
      const n = (x: string) => alias.get(x.trim()) ?? x.trim();
      rows.push(`${n(a)} ${arrow.startsWith("--") ? "┄┄▶" : "──▶"} ${n(b)}: ${text}`);
      continue;
    }
    const note = /^note\s+(?:left of|right of|over)\s+([^:]+):\s*(.*)$/i.exec(line);
    if (note) rows.push(`  [${note[1].trim()}] ${note[2]}`);
    else if (/^(loop|alt|else|opt|par|and|critical|break|rect)\b/i.test(line)) rows.push(`  ${line}`);
  }
  return rows.length ? rows : null;
}

// ---------- LaTeX ----------

const SYMBOLS: Record<string, string> = {
  alpha: "α", beta: "β", gamma: "γ", delta: "δ", epsilon: "ε", varepsilon: "ε", zeta: "ζ", eta: "η", theta: "θ", iota: "ι",
  kappa: "κ", lambda: "λ", mu: "μ", nu: "ν", xi: "ξ", pi: "π", rho: "ρ", sigma: "σ", tau: "τ", upsilon: "υ", phi: "φ",
  varphi: "φ", chi: "χ", psi: "ψ", omega: "ω", Gamma: "Γ", Delta: "Δ", Theta: "Θ", Lambda: "Λ", Xi: "Ξ", Pi: "Π",
  Sigma: "Σ", Phi: "Φ", Psi: "Ψ", Omega: "Ω", sum: "∑", prod: "∏", int: "∫", oint: "∮", infty: "∞", partial: "∂",
  nabla: "∇", pm: "±", mp: "∓", times: "×", div: "÷", cdot: "·", cdots: "⋯", ldots: "…", dots: "…", le: "≤", leq: "≤",
  ge: "≥", geq: "≥", ne: "≠", neq: "≠", approx: "≈", equiv: "≡", sim: "∼", propto: "∝", in: "∈", notin: "∉",
  subset: "⊂", subseteq: "⊆", supset: "⊃", cup: "∪", cap: "∩", emptyset: "∅", forall: "∀", exists: "∃", neg: "¬",
  land: "∧", lor: "∨", to: "→", rightarrow: "→", leftarrow: "←", Rightarrow: "⇒", Leftarrow: "⇐", iff: "⇔",
  leftrightarrow: "↔", mapsto: "↦", circ: "∘", deg: "°", degree: "°", angle: "∠", perp: "⊥", parallel: "∥",
  quad: "  ", qquad: "    ", ",": " ", ";": " ", "!": "", " ": " ", "{": "{", "}": "}", "%": "%", "$": "$",
  mathbb: "", R: "ℝ", N: "ℕ", Z: "ℤ", Q: "ℚ", C: "ℂ", ell: "ℓ", hbar: "ℏ", log: "log", ln: "ln", sin: "sin",
  cos: "cos", tan: "tan", exp: "exp", lim: "lim", max: "max", min: "min", det: "det",
};
const SUP: Record<string, string> = { "0": "⁰", "1": "¹", "2": "²", "3": "³", "4": "⁴", "5": "⁵", "6": "⁶", "7": "⁷", "8": "⁸", "9": "⁹", "+": "⁺", "-": "⁻", "=": "⁼", "(": "⁽", ")": "⁾", n: "ⁿ", i: "ⁱ", x: "ˣ", T: "ᵀ", k: "ᵏ", a: "ᵃ", b: "ᵇ", c: "ᶜ", d: "ᵈ", e: "ᵉ", m: "ᵐ", j: "ʲ", t: "ᵗ", "*": "*", "'": "′" };
const SUB: Record<string, string> = { "0": "₀", "1": "₁", "2": "₂", "3": "₃", "4": "₄", "5": "₅", "6": "₆", "7": "₇", "8": "₈", "9": "₉", "+": "₊", "-": "₋", "=": "₌", "(": "₍", ")": "₎", a: "ₐ", e: "ₑ", i: "ᵢ", j: "ⱼ", k: "ₖ", n: "ₙ", o: "ₒ", x: "ₓ", t: "ₜ", m: "ₘ", r: "ᵣ", s: "ₛ", p: "ₚ" };
const MATHBB: Record<string, string> = { R: "ℝ", N: "ℕ", Z: "ℤ", Q: "ℚ", C: "ℂ" };

/** A `{…}` group (or one character) at `i`: its text and where it ends. */
function group(s: string, i: number): { text: string; end: number } {
  while (s[i] === " ") i++;
  if (s[i] !== "{") {
    if (s[i] === "\\") {
      const m = /^\\([a-zA-Z]+|.)/.exec(s.slice(i));
      return { text: m ? m[0] : "", end: i + (m ? m[0].length : 1) };
    }
    return { text: s[i] ?? "", end: i + 1 };
  }
  let depth = 0;
  for (let j = i; j < s.length; j++) {
    if (s[j] === "{") depth++;
    else if (s[j] === "}" && --depth === 0) return { text: s.slice(i + 1, j), end: j + 1 };
  }
  return { text: s.slice(i + 1), end: s.length };
}

const script = (t: string, map: Record<string, string>, mark: string) => {
  const plain = latexText(t);
  return [...plain].every((c) => map[c]) ? [...plain].map((c) => map[c]).join("") : `${mark}${plain.length > 1 ? `(${plain})` : plain}`;
};
const wrap = (t: string) => (/^[\w.α-ω]+$/.test(t) ? t : `(${t})`);

/** One LaTeX formula as Unicode text: Greek letters and symbols, x², xᵢ, (a)/(b), √(x); unknown commands keep their name. */
export function latexText(src: string): string {
  let out = "";
  for (let i = 0; i < src.length; ) {
    const c = src[i];
    if (c === "^" || c === "_") {
      const g = group(src, i + 1);
      out += script(g.text, c === "^" ? SUP : SUB, c);
      i = g.end;
      continue;
    }
    if (c === "{" || c === "}") {
      i++;
      continue;
    }
    if (c !== "\\") {
      out += c;
      i++;
      continue;
    }
    const m = /^\\([a-zA-Z]+|.)/.exec(src.slice(i))!;
    const cmd = m[1];
    i += m[0].length;
    if (cmd === "frac" || cmd === "dfrac" || cmd === "tfrac") {
      const a = group(src, i);
      const b = group(src, a.end);
      out += `${wrap(latexText(a.text))}/${wrap(latexText(b.text))}`;
      i = b.end;
    } else if (cmd === "sqrt") {
      const n = src[i] === "[" ? /^\[([^\]]*)\]/.exec(src.slice(i)) : null;
      if (n) i += n[0].length;
      const a = group(src, i);
      out += `${n ? script(n[1], SUP, "^") : ""}√${wrap(latexText(a.text))}`;
      i = a.end;
    } else if (cmd === "mathbb") {
      const a = group(src, i);
      out += MATHBB[a.text] ?? a.text;
      i = a.end;
    } else if (["text", "mathrm", "mathbf", "mathit", "operatorname", "textbf", "boldsymbol", "mathcal"].includes(cmd)) {
      const a = group(src, i);
      out += cmd.startsWith("text") ? a.text : latexText(a.text);
      i = a.end;
    } else if (cmd === "left" || cmd === "right" || cmd === "big" || cmd === "Big" || cmd === "displaystyle") {
      // \left( … \right): the bracket alone
    } else if (cmd === "begin" || cmd === "end") {
      i = group(src, i).end;
    } else if (cmd === "\\") out += "; ";
    else out += SYMBOLS[cmd] ?? (cmd.length === 1 ? cmd : `\\${cmd}`);
  }
  return out.replace(/\s*&\s*/g, " ").replace(/ {2,}/g, " ").trim();
}

/** Inline math in a line of prose (`$x^2$`, `\(x^2\)`) turned into Unicode; prices like `$5 and $10` are left alone. */
export function inlineMath(line: string): string {
  return line.replace(/\\\((.+?)\\\)/g, (_, m: string) => latexText(m)).replace(/(^|[^\\$\w])\$(?!\s)([^$\n]+?)(?<!\s)\$(?![\w$])/g, (all, pre: string, m: string) => (/^\d+([.,]\d+)?$/.test(m.trim()) || !/[\\^_{}=+\-*/<>a-zA-Z]/.test(m) ? all : pre + latexText(m)));
}
