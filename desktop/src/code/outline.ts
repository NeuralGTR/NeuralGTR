/**
 * `outline` (docs/product/desktop.md#tools): a file's declarations with their line numbers, so the agent can read just
 * the part it needs (read_file with offset/limit) instead of the whole file. Line patterns per language, not a parser:
 * quick, no dependencies, and good enough to point at the right lines. Pure, so it is tested as a table.
 */

const JS = [
  /^\s*(export\s+)?(default\s+)?(declare\s+)?(abstract\s+)?(async\s+)?(function\*?|class|interface|type|enum|namespace)\s+[\w$]/,
  /^\s*(export\s+)?(declare\s+)?const\s+[\w$]+\s*(:[^=]+)?=\s*(async\s+)?(\([^)]*\)|[\w$]+)\s*(:[^=]+)?=>/,
  /^\s*export\s+(const|let|var)\s+[\w$]/,
  // Methods in a class body: indented, a name and parameters, then a body.
  /^\s+(public\s+|private\s+|protected\s+|static\s+|readonly\s+|override\s+|async\s+|get\s+|set\s+|\*\s*)*(?!(if|for|while|switch|catch|return|function|await|new|else)\b)[\w$#]+\s*(<[^>]*>)?\([^;]*\)\s*(:\s*[^=;{]+)?\{\s*$/,
];

const LANGS: Record<string, RegExp[]> = {
  js: JS,
  py: [/^\s*(async\s+)?(def|class)\s+\w/],
  go: [/^func\s/, /^type\s+\w+\s+(struct|interface)\b/, /^type\s+\w/],
  rs: [/^\s*(pub(\([\w:]+\))?\s+)?(async\s+)?(unsafe\s+)?(fn|struct|enum|trait|impl|mod|type|const|static|macro_rules!)\b/],
  // Java, Kotlin, C#, Swift, Scala, Dart: declarations by keyword.
  jvm: [
    /^\s*(@\w+\s+)*((public|private|protected|internal|static|final|abstract|open|override|sealed|data|async|virtual|partial|fileprivate)\s+)*(class|interface|enum|struct|record|object|fun|func|def|protocol|extension|trait)\s+[\w<]/,
    /^\s+((public|private|protected|internal|static|final|abstract|override|virtual|async|synchronized)\s+)+[\w<>[\],\s?]+\s+\w+\s*\([^;]*$/,
  ],
  rb: [/^\s*(def|class|module)\s+\S/],
  c: [/^(struct|class|enum|union|typedef|namespace|template)\b/, /^[A-Za-z_][\w\s*&:<>,]*[\s*&]\**~?[\w:]+\s*\([^;]*$/],
  php: [/^\s*((abstract|final|public|private|protected|static)\s+)*(function|class|interface|trait|enum)\s+\w/],
  sh: [/^\s*(function\s+)?[\w-]+\s*\(\)\s*\{?/, /^\s*function\s+[\w-]+/],
  md: [/^#{1,6}\s/],
  css: [/^[^\s@/*][^{]*\{\s*$/, /^@(media|supports|layer|keyframes|font-face)\b/],
  sql: [/^\s*create\s+(or\s+replace\s+)?(table|view|function|procedure|index|trigger|type)\b/i],
};

const EXT: Record<string, string> = {
  ts: "js", tsx: "js", js: "js", jsx: "js", mjs: "js", cjs: "js", mts: "js", cts: "js", vue: "js", svelte: "js",
  py: "py", pyi: "py",
  go: "go",
  rs: "rs",
  java: "jvm", kt: "jvm", kts: "jvm", cs: "jvm", swift: "jvm", scala: "jvm", dart: "jvm", groovy: "jvm",
  rb: "rb",
  c: "c", h: "c", cc: "c", cpp: "c", cxx: "c", hpp: "c", hh: "c", m: "c", mm: "c",
  php: "php",
  sh: "sh", bash: "sh", zsh: "sh",
  md: "md", mdx: "md", markdown: "md",
  css: "css", scss: "css", less: "css",
  sql: "sql",
};

/** The language `outline` reads a file name as, or null when it has no patterns for it. */
export const outlineLang = (file: string): string | null => EXT[/\.([^./\\]+)$/.exec(file)?.[1]?.toLowerCase() ?? ""] ?? null;

/** The declaration lines of `text` as `line: text`, at most `max`; null when the language isn't known. */
export function outlineOf(text: string, file: string, max = 400): string[] | null {
  const lang = outlineLang(file);
  if (!lang) return null;
  const patterns = LANGS[lang];
  const out: string[] = [];
  const lines = text.split(/\r?\n/);
  let fence = false;
  for (let i = 0; i < lines.length && out.length < max; i++) {
    const line = lines[i];
    // A heading-looking line inside a Markdown code block isn't a heading.
    if (lang === "md" && /^\s*(```|~~~)/.test(line)) fence = !fence;
    if (fence || !line.trim()) continue;
    if (patterns.some((p) => p.test(line))) {
      const shown = line.trimEnd();
      out.push(`${i + 1}: ${shown.length > 160 ? `${shown.slice(0, 159)}…` : shown}`);
    }
  }
  return out;
}
