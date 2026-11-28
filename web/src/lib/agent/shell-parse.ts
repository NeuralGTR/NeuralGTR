/**
 * The shell parser behind command permission rules (docs/product/desktop.md#permission-rules). It splits a command
 * line into the simple commands that will run (through `;`, `&&`, `||`, pipes, subshells, `$(…)`, backticks, process
 * substitution, heredocs, `bash -c '…'`, `find -exec`, wrappers such as `sudo` and `env`) for Bash, Zsh and sh
 * ("posix"), cmd.exe ("cmd", what agent commands run in on Windows) and PowerShell, and judges the line against a
 * list of `command(...)` rules.
 *
 * It fails closed. A line it can't read for sure (`eval`, broken quoting, a heredoc that never ends, `case`, a
 * function definition, an encoded PowerShell command, a script built at run time) is "unreadable": no allow rule
 * covers it, and when any deny rule is in force it is refused, since that rule might apply to what can't be seen. A
 * part known only when the command runs (`$VAR`, `$(…)`, a glob, `{a,b}`) counts as anything for deny rules, and
 * for allow rules only where the rule already covers whatever it could become.
 *
 * Pure and dependency-free: desktop/src/shell-parse.ts is a byte-for-byte copy for the desktop main process (which
 * can't import the web app's code), kept identical by a desktop test. Edit this file, then copy it there.
 */

export type Dialect = "posix" | "cmd" | "powershell";

/** The shell agent commands run in on this platform: cmd.exe on Windows, bash or zsh elsewhere (desktop/src/code/rules.ts). */
export const shellDialect = (platform: string | undefined): Dialect => (platform === "win32" ? "cmd" : "posix");

/** One way a command reads: its text, and how much of it is fixed before the parts known only when it runs. */
export interface CommandForm {
  /** The words, quotes removed, joined by single spaces. */
  text: string;
  /** Whether part of it is known only when it runs (`$X`, `$(…)`, a glob). */
  dynamic: boolean;
  /** The text before the first such part, cut mid-word: what deny rules compare (fails closed). */
  prefix: string;
  /** The whole words before the first such part: what allow rules must already cover. */
  whole: string;
}

export interface ShellCommand extends CommandForm {
  /** Other ways the same command reads, for deny rules: the program's base name, the command a wrapper runs. */
  forms: CommandForm[];
  /** Output goes to a file (`> out`, `>> log`), not only to the terminal, `/dev/null` or another stream. */
  writes: boolean;
  /** Seen inside another command (`bash -c '…'`, `find -exec`): deny rules apply to it; allow rules judge the outer one. */
  checkOnly: boolean;
  /** A `cd` into a folder inside the start folder (relative, no `..`): needs no rule of its own. */
  localCd: boolean;
  /** The folder it runs in relative to the start folder ("" for the start folder), or null after a `cd` elsewhere. */
  cwd: string | null;
}

export type ParsedLine = { ok: true; commands: ShellCommand[] } | { ok: false; why: string; commands: ShellCommand[] };

const MAX_LINE = 64_000;
const MAX_DEPTH = 32;
const MAX_COMMANDS = 500;

class Unreadable extends Error {}

interface Word {
  value: string;
  /** Index in `value` where a part known only at run time starts, or -1. */
  dyn: number;
  /** The source text, for assignments and reserved words (which only count unquoted). */
  raw: string;
}

interface Cmd {
  words: Word[];
  writes: boolean;
  checkOnly: boolean;
}

const lower = (d: Dialect) => d !== "posix";

/** The parser for one dialect over one string; commands found anywhere inside go to `out`. */
class Parser {
  i = 0;
  private heredocs: { delim: string; strip: boolean; quoted: boolean }[] = [];

  // Plain fields, not parameter properties: Node's type stripping (scripts/app-prompts/bridge.mjs) can't run those.
  private s: string;
  private d: Dialect;
  private depth: number;
  private out: Cmd[];
  private checkOnly: boolean;

  constructor(s: string, d: Dialect, depth: number, out: Cmd[], checkOnly: boolean) {
    this.s = s;
    this.d = d;
    this.depth = depth;
    this.out = out;
    this.checkOnly = checkOnly;
  }

  private get c(): string {
    return this.s[this.i] ?? "";
  }

  private push(cmd: Cmd) {
    if (this.out.length >= MAX_COMMANDS) throw new Unreadable("it has too many commands");
    this.out.push(cmd);
  }

  /** A nested string (`bash -c`'s script, a backtick substitution) parsed in `dialect`. */
  private nested(text: string, dialect: Dialect, checkOnly: boolean) {
    const p = new Parser(text, dialect, this.depth + 1, this.out, checkOnly);
    p.list(null);
  }

  /** Commands until `end` (consumed) or the end of the string; a missing `end` is unreadable. */
  list(end: string | null): void {
    // Every group, substitution and nested script counts towards one limit, so a deep line fails closed, not with a stack overflow.
    if (++this.depth > MAX_DEPTH) throw new Unreadable("it nests too deeply");
    try {
      this.items(end);
    } finally {
      this.depth--;
    }
  }

  private items(end: string | null): void {
    for (;;) {
      this.blanks();
      const c = this.c;
      if (!c) {
        if (end) throw new Unreadable(`a "${end === ")" ? "(" : "{"}" is never closed`);
        if (this.heredocs.length) throw new Unreadable("a heredoc never ends");
        return;
      }
      if (end && c === end) {
        this.i++;
        return;
      }
      if (c === "\n") {
        this.i++;
        this.readHeredocs();
        continue;
      }
      if (this.d === "posix" && this.s.startsWith(";;", this.i)) throw new Unreadable("it uses case");
      if (c === ";" || c === "|" || c === "&") {
        // PowerShell's `&` at the start of a command is the call operator: what follows is the command.
        this.i += this.s.startsWith("&&", this.i) || this.s.startsWith("||", this.i) || this.s.startsWith("|&", this.i) ? 2 : 1;
        continue;
      }
      if (this.d !== "cmd" && c === "#") {
        this.comment();
        continue;
      }
      if (this.d === "powershell" && this.s.startsWith("<#", this.i)) {
        const j = this.s.indexOf("#>", this.i + 2);
        if (j < 0) throw new Unreadable("a <# comment is never closed");
        this.i = j + 2;
        continue;
      }
      if (c === "(") {
        this.i++;
        if (this.d === "posix" && this.c === "(") this.arithmetic(this.i - 1);
        else this.list(")");
        continue;
      }
      if (this.d === "powershell" && c === "{") {
        this.i++;
        this.list("}");
        continue;
      }
      if (this.d === "powershell" && this.s.startsWith("@(", this.i)) {
        this.i += 2;
        this.list(")");
        continue;
      }
      if (c === ")" || (this.d === "powershell" && c === "}")) throw new Unreadable(`a "${c}" has no opening pair`);
      this.command(end);
    }
  }

  private blanks() {
    for (;;) {
      const c = this.c;
      if (c === " " || c === "\t" || c === "\r") this.i++;
      else if ((this.d === "posix" && c === "\\") || (this.d === "powershell" && c === "`") || (this.d === "cmd" && c === "^")) {
        if (this.s[this.i + 1] === "\n") this.i += 2;
        else if (this.s.startsWith("\r\n", this.i + 1)) this.i += 3;
        else return;
      } else if (this.d === "cmd" && c === "@" && this.atCommandStart()) this.i++;
      else return;
    }
  }

  private atCommandStart(): boolean {
    const before = this.s.slice(0, this.i).trimEnd();
    return !before || /[\n&|(]$/.test(before);
  }

  private comment() {
    const j = this.s.indexOf("\n", this.i);
    this.i = j < 0 ? this.s.length : j;
  }

  /** `((…))` / `$((…))` from `start`: arithmetic; a command inside it is unreadable. */
  private arithmetic(start: number) {
    const j = this.s.indexOf("))", start);
    if (j < 0) throw new Unreadable("an arithmetic (( is never closed");
    const body = this.s.slice(start, j);
    if (body.includes("$(") || body.includes("`")) throw new Unreadable("it runs a command inside arithmetic");
    this.i = j + 2;
  }

  private readHeredocs() {
    while (this.heredocs.length) {
      const h = this.heredocs.shift()!;
      for (;;) {
        if (this.i >= this.s.length) throw new Unreadable(`the heredoc ${h.delim} never ends`);
        let j = this.s.indexOf("\n", this.i);
        if (j < 0) j = this.s.length;
        const line = this.s.slice(this.i, j).replace(/\r$/, "");
        this.i = Math.min(j + 1, this.s.length);
        if ((h.strip ? line.replace(/^\t+/, "") : line) === h.delim) break;
        // An unquoted heredoc expands `$(…)` and backticks: commands this parser doesn't follow into the body.
        if (!h.quoted && (line.includes("$(") || line.includes("`"))) throw new Unreadable("a heredoc runs commands inside it");
      }
    }
  }

  /** One simple command: words and redirections until an operator, a newline or `end`. */
  private command(end: string | null) {
    const cmd: Cmd = { words: [], writes: false, checkOnly: this.checkOnly };
    // Its place is taken now, so it comes before the commands found inside it (substitutions, `bash -c`).
    const slot = this.out.length;
    this.push(cmd);
    const done = () => {
      if (!cmd.words.length) this.out.splice(this.out.indexOf(cmd, slot), 1);
    };
    let leading = true;
    for (;;) {
      this.blanks();
      const c = this.c;
      if (!c || c === "\n" || c === ";" || c === "|" || (end && c === end)) break;
      if (c === "&" && !(this.d === "posix" && this.s[this.i + 1] === ">") && (this.d !== "powershell" || cmd.words.length)) break;
      if (c === ")" || (this.d === "powershell" && c === "}")) {
        if (end) break;
        throw new Unreadable(`a "${c}" has no opening pair`);
      }
      if (this.d === "posix" && c === "(") {
        if (cmd.words.length) throw new Unreadable("it defines a function");
        break;
      }
      if (this.d !== "cmd" && c === "#") {
        this.comment();
        break;
      }
      if (this.redirect(cmd)) continue;
      const start = this.i;
      const w = this.word();
      if (leading && this.d === "posix" && !cmd.words.length) {
        // Reserved words start or end a compound command; the commands inside are read like any other.
        if (/^(if|then|elif|else|fi|do|done|while|until|\{|\}|!|time)$/.test(w.raw)) continue;
        if (/^(for|select)$/.test(w.raw)) {
          if (this.s.startsWith("((", this.i) || this.s.startsWith(" ((", this.i)) {
            this.blanks();
            this.arithmetic(this.i);
            return done();
          }
          // `for NAME in words…`: the words are read (substitutions in them are commands), nothing runs as one.
          while (this.c && !"\n;&|".includes(this.c)) {
            this.blanks();
            const at = this.i;
            if (this.c && !"\n;&|".includes(this.c)) this.word();
            if (this.i === at && this.c && !"\n;&|".includes(this.c)) throw new Unreadable(`it has an unexpected "${this.c}" in a for loop`);
          }
          return done();
        }
        if (/^(case|function|coproc|select)$/.test(w.raw)) throw new Unreadable(`it uses ${w.raw}`);
        if (w.raw === "[[") {
          const j = this.s.indexOf("]]", this.i);
          if (j < 0) throw new Unreadable("a [[ is never closed");
          const body = this.s.slice(this.i, j);
          if (body.includes("$(") || body.includes("`") || body.includes("<(")) throw new Unreadable("it runs a command inside [[ ]]");
          this.i = j + 2;
          return done();
        }
        // Settings before the command (`CI=1 npm test`) aren't part of it.
        if (/^[A-Za-z_][A-Za-z0-9_]*(\[[^\]]*\])?\+?=/.test(w.raw)) {
          if (this.c === "(") throw new Unreadable("it assigns an array");
          continue;
        }
      }
      if (leading && this.d === "cmd" && !cmd.words.length && /^(for|if)$/i.test(w.value)) throw new Unreadable(`it uses ${w.value.toLowerCase()}`);
      if (leading && this.d === "cmd" && !cmd.words.length && /^rem$/i.test(w.value)) {
        this.comment();
        return done();
      }
      leading = false;
      if (this.i === start) throw new Unreadable(`it has an unexpected "${c}"`);
      cmd.words.push(w);
    }
    done();
    if (cmd.words.length) this.inner(cmd);
  }

  /** A redirection at the cursor, read with its target; false when there is none. */
  private redirect(cmd: Cmd): boolean {
    const rest = this.s.slice(this.i, this.i + 8);
    let m: RegExpExecArray | null;
    if (this.d === "posix") {
      if (/^[<>]\(/.test(rest)) return false; // process substitution: a word
      m = /^(\d*|&)(<<<|<<-|<<|>>|>&|>\||<>|<&|>|<)/.exec(rest);
    } else if (this.d === "cmd") {
      m = /^(\d?)(>>|>&|<&|>|<)/.exec(rest);
    } else {
      m = /^(\d|\*)?(>>|>&|>|<)/.exec(rest);
    }
    if (!m) return false;
    // `2>` only counts as a redirection when the digits start a word.
    if (m[1] && /\d/.test(m[1]) && this.i > 0 && !/[\s;&|(]/.test(this.s[this.i - 1])) return false;
    this.i += m[0].length;
    const op = m[2];
    this.blanks();
    if (op === "<<" || op === "<<-") {
      const w = this.word();
      if (!w.value) throw new Unreadable("a heredoc has no end word");
      this.heredocs.push({ delim: w.value, strip: op === "<<-", quoted: /['"\\]/.test(w.raw) });
      return true;
    }
    const target = this.word();
    if (op === "<" || op === "<<<" || op === "<&") return true;
    if (op === ">&" && /^(\d+|-)$/.test(target.value)) return true;
    if (target.dyn < 0 && /^(\/dev\/null|nul|\$null)$/i.test(target.value)) return true;
    cmd.writes = true;
    return true;
  }

  /** One word, quotes removed, with where its run-time part starts. */
  private word(): Word {
    const start = this.i;
    let value = "";
    let dyn = -1;
    const mark = () => {
      if (dyn < 0) dyn = value.length;
    };
    const d = this.d;
    for (;;) {
      const c = this.c;
      if (!c) break;
      if (d === "posix") {
        if (" \t\r\n;&|()".includes(c)) break;
        if (c === "<" || c === ">") {
          if (this.s[this.i + 1] !== "(") break;
          mark();
          value += `${c}(…)`;
          this.i += 2;
          this.list(")");
          continue;
        }
        if (c === "\\") {
          const n = this.s[this.i + 1];
          if (n === undefined) throw new Unreadable("it ends with a backslash");
          if (n !== "\n") value += n;
          this.i += 2;
          continue;
        }
        if (c === "'") {
          const j = this.s.indexOf("'", this.i + 1);
          if (j < 0) throw new Unreadable("a ' quote is never closed");
          value += this.s.slice(this.i + 1, j);
          this.i = j + 1;
          continue;
        }
        if (c === '"') {
          this.i++;
          value = this.dquote(value, mark);
          continue;
        }
        if (c === "$") {
          value = this.dollar(value, mark, false);
          continue;
        }
        if (c === "`") {
          mark();
          value += "`…`";
          this.backtick();
          continue;
        }
        // Globs and brace expansion fill in at run time; a lone `[` (the test command) or `{}` doesn't.
        const rest = /^[^\s;&|()<>]*/.exec(this.s.slice(this.i))![0];
        if (c === "*" || c === "?" || (c === "[" && rest.includes("]") && rest !== "[") || (c === "{" && /,|\.\./.test(rest)) || (c === "~" && !value)) mark();
        value += c;
        this.i++;
        continue;
      }
      if (d === "cmd") {
        if (" \t\r\n&|<>".includes(c) || (c === ")" && this.parenDepth())) break;
        if (c === "^") {
          const n = this.s[this.i + 1];
          if (n === undefined) throw new Unreadable("it ends with a ^");
          if (n !== "\n") value += n;
          this.i += 2;
          continue;
        }
        if (c === '"') {
          const j = this.s.indexOf('"', this.i + 1);
          if (j < 0) throw new Unreadable('a " quote is never closed');
          const body = this.s.slice(this.i + 1, j);
          if (/%[^%\s]+%|![^!\s]+!/.test(body)) mark();
          value += body;
          this.i = j + 1;
          continue;
        }
        if (c === "%" || c === "!") {
          const j = this.s.indexOf(c, this.i + 1);
          if (j > this.i + 1 && !/[\s"]/.test(this.s.slice(this.i + 1, j))) {
            mark();
            value += this.s.slice(this.i, j + 1);
            this.i = j + 1;
            continue;
          }
        }
        if ("*?".includes(c)) mark();
        value += c;
        this.i++;
        continue;
      }
      // PowerShell
      if (" \t\r\n;|&)}".includes(c) || ((c === ">" || c === "<") && !value)) break;
      if (c === ">" || c === "<") break;
      if (c === "`") {
        const n = this.s[this.i + 1];
        if (n === undefined) throw new Unreadable("it ends with a backtick");
        if (n !== "\n") value += n;
        this.i += 2;
        continue;
      }
      if (c === "@" && (this.s[this.i + 1] === '"' || this.s[this.i + 1] === "'") && /^\r?\n/.test(this.s.slice(this.i + 2))) {
        const q = this.s[this.i + 1];
        const j = this.s.indexOf(`\n${q}@`, this.i + 2);
        if (j < 0) throw new Unreadable("a here-string is never closed");
        const body = this.s.slice(this.i + 2, j);
        if (q === '"' && (body.includes("$(") || body.includes("@("))) throw new Unreadable("a here-string runs commands inside it");
        if (q === '"' && body.includes("$")) mark();
        value += body.trim();
        this.i = j + 3;
        continue;
      }
      if (c === "'") {
        let j = this.i + 1;
        let text = "";
        for (;;) {
          if (j >= this.s.length) throw new Unreadable("a ' quote is never closed");
          if (this.s[j] === "'") {
            if (this.s[j + 1] === "'") {
              text += "'";
              j += 2;
              continue;
            }
            break;
          }
          text += this.s[j++];
        }
        value += text;
        this.i = j + 1;
        continue;
      }
      if (c === '"') {
        this.i++;
        value = this.psDquote(value, mark);
        continue;
      }
      if (c === "$" || (c === "@" && this.s[this.i + 1] === "(")) {
        value = this.psDollar(value, mark);
        continue;
      }
      if (c === "(" || c === "{") {
        mark();
        value += c === "(" ? "(…)" : "{…}";
        this.i++;
        this.list(c === "(" ? ")" : "}");
        continue;
      }
      if (c === "*" || c === "?") mark();
      value += c;
      this.i++;
    }
    return { value, dyn, raw: this.s.slice(start, this.i) };
  }

  /** Whether the cursor is inside a cmd `( … )` group (a `)` then ends the word). */
  private parenDepth(): boolean {
    let depth = 0;
    let quoted = false;
    for (let k = 0; k < this.i; k++) {
      const ch = this.s[k];
      if (ch === '"') quoted = !quoted;
      else if (!quoted && ch === "^") k++;
      else if (!quoted && ch === "(") depth++;
      else if (!quoted && ch === ")") depth = Math.max(0, depth - 1);
    }
    return depth > 0;
  }

  private dquote(value: string, mark: () => void): string {
    for (;;) {
      const c = this.c;
      if (!c) throw new Unreadable('a " quote is never closed');
      if (c === '"') {
        this.i++;
        return value;
      }
      if (c === "\\") {
        const n = this.s[this.i + 1] ?? "";
        if (n === "\n") this.i += 2;
        else if ("$`\"\\".includes(n) && n) {
          value += n;
          this.i += 2;
        } else {
          value += "\\";
          this.i++;
        }
        continue;
      }
      if (c === "$") {
        value = this.dollar(value, mark, true);
        continue;
      }
      if (c === "`") {
        mark();
        value += "`…`";
        this.backtick();
        continue;
      }
      value += c;
      this.i++;
    }
  }

  private dollar(value: string, mark: () => void, quoted: boolean): string {
    const n = this.s[this.i + 1] ?? "";
    if (n === "(") {
      mark();
      if (this.s[this.i + 2] === "(") {
        this.arithmetic(this.i + 1);
        return value + "$((…))";
      }
      this.i += 2;
      this.list(")");
      return value + "$(…)";
    }
    if (n === "{") {
      const j = this.s.indexOf("}", this.i + 2);
      if (j < 0) throw new Unreadable("a ${ is never closed");
      const body = this.s.slice(this.i + 2, j);
      if (body.includes("$(") || body.includes("`") || body.includes("{")) throw new Unreadable("it runs a command inside ${…}");
      mark();
      value += this.s.slice(this.i, j + 1);
      this.i = j + 1;
      return value;
    }
    if (n === "'" && !quoted) {
      // $'…' (ANSI-C quoting): fixed text, but its escapes aren't decoded here, so it counts as unknown.
      let j = this.i + 2;
      while (j < this.s.length && this.s[j] !== "'") j += this.s[j] === "\\" ? 2 : 1;
      if (j >= this.s.length) throw new Unreadable("a $' quote is never closed");
      const body = this.s.slice(this.i + 2, j);
      if (body.includes("\\")) mark();
      value += body;
      this.i = j + 1;
      return value;
    }
    if (n === '"' && !quoted) {
      this.i += 2;
      return this.dquote(value, mark);
    }
    const name = /^([A-Za-z_][A-Za-z0-9_]*|[0-9@*#?$!-])/.exec(this.s.slice(this.i + 1));
    if (name) {
      mark();
      value += "$" + name[1];
      this.i += 1 + name[1].length;
      return value;
    }
    this.i++;
    return value + "$";
  }

  private backtick() {
    let j = this.i + 1;
    let inner = "";
    for (;;) {
      if (j >= this.s.length) throw new Unreadable("a ` substitution is never closed");
      const ch = this.s[j];
      if (ch === "`") break;
      if (ch === "\\" && "`\\$".includes(this.s[j + 1] ?? "x")) {
        inner += this.s[j + 1];
        j += 2;
        continue;
      }
      inner += ch;
      j++;
    }
    this.i = j + 1;
    this.nested(inner, "posix", this.checkOnly);
  }

  private psDquote(value: string, mark: () => void): string {
    for (;;) {
      const c = this.c;
      if (!c) throw new Unreadable('a " quote is never closed');
      if (c === '"') {
        if (this.s[this.i + 1] === '"') {
          value += '"';
          this.i += 2;
          continue;
        }
        this.i++;
        return value;
      }
      if (c === "`") {
        value += this.s[this.i + 1] ?? "";
        this.i += 2;
        continue;
      }
      if (c === "$") {
        value = this.psDollar(value, mark);
        continue;
      }
      value += c;
      this.i++;
    }
  }

  private psDollar(value: string, mark: () => void): string {
    const n = this.s[this.i + 1] ?? "";
    if (n === "(") {
      mark();
      this.i += 2;
      this.list(")");
      return value + "$(…)";
    }
    if (n === "{") {
      const j = this.s.indexOf("}", this.i + 2);
      if (j < 0) throw new Unreadable("a ${ is never closed");
      mark();
      value += this.s.slice(this.i, j + 1);
      this.i = j + 1;
      return value;
    }
    const name = /^(?:[A-Za-z_][\w]*:)?[A-Za-z_?^$][\w]*|^[?^$_]/.exec(this.s.slice(this.i + 1));
    if (name) {
      mark();
      value += "$" + name[0];
      this.i += 1 + name[0].length;
      return value;
    }
    this.i++;
    return value + "$";
  }

  /** Commands another command runs: `bash -c '…'`, `cmd /c …`, `powershell -Command …`, `eval`, `find -exec`. */
  private inner(cmd: Cmd) {
    for (const words of unwrapped(cmd.words, this.d)) {
      const name = programName(words[0], this.d);
      if (name === null) continue;
      const rest = words.slice(1);
      if (name === "eval" || name === "invoke-expression" || name === "iex") throw new Unreadable(`it uses ${name}`);
      if (/^(sh|bash|zsh|dash|ksh|ash|fish)$/.test(name)) {
        const k = rest.findIndex((w) => /^-[A-Za-z]*c[A-Za-z]*$/.test(w.value));
        if (k < 0) continue;
        const script = rest[k + 1];
        if (!script) throw new Unreadable(`${name} -c has no script`);
        if (script.dyn >= 0) throw new Unreadable("it runs a script built at run time");
        this.nested(script.value, "posix", true);
      } else if (name === "cmd") {
        const k = rest.findIndex((w) => /^\/[ck]$/i.test(w.value));
        if (k < 0) continue;
        const script = rest.slice(k + 1);
        if (script.some((w) => w.dyn >= 0)) throw new Unreadable("it runs a script built at run time");
        this.nested(script.map((w) => w.value).join(" "), "cmd", true);
      } else if (name === "powershell" || name === "pwsh") {
        if (rest.some((w) => /^-e(n(c(o(d(e(d(c(o(m(m(a(n(d)?)?)?)?)?)?)?)?)?)?)?)?|c)$/i.test(w.value))) throw new Unreadable("it runs an encoded PowerShell command");
        const k = rest.findIndex((w) => /^-c(o(m(m(a(n(d)?)?)?)?)?)?$/i.test(w.value));
        if (k < 0) continue;
        const script = rest.slice(k + 1);
        if (script.some((w) => w.dyn >= 0)) throw new Unreadable("it runs a script built at run time");
        this.nested(script.map((w) => w.value).join(" "), "powershell", true);
      }
    }
  }
}

/** A program's name for matching: its base name, lower-cased on Windows shells without `.exe`; null when it isn't fixed. */
function programName(w: Word | undefined, d: Dialect): string | null {
  if (!w || w.dyn >= 0) return null;
  let name = w.value.replace(/^.*[/\\]/, "");
  if (lower(d) || /\.exe$/i.test(name)) name = name.toLowerCase().replace(/\.(exe|cmd|bat|com)$/, "");
  return name;
}

/** Wrappers that run the command after their options, and their options that take a value. */
const WRAPPERS: Record<string, Set<string>> = {
  sudo: new Set(["-u", "-g", "-h", "-p", "-C", "-D", "-r", "-t", "-U"]),
  doas: new Set(["-u", "-C"]),
  env: new Set(["-u", "-C", "-S", "--unset", "--chdir"]),
  command: new Set(),
  builtin: new Set(),
  exec: new Set(["-a"]),
  nohup: new Set(),
  time: new Set(["-f", "-o"]),
  nice: new Set(["-n"]),
  ionice: new Set(["-c", "-n", "-p"]),
  timeout: new Set(["-s", "-k", "--signal", "--kill-after"]),
  stdbuf: new Set(["-i", "-o", "-e"]),
  xargs: new Set(["-I", "-L", "-P", "-n", "-d", "-E", "-s", "-a"]),
  noglob: new Set(),
  caffeinate: new Set(["-t", "-w"]),
  unbuffer: new Set(),
  chronic: new Set(),
  call: new Set(),
  start: new Set(["/d"]),
  "start-process": new Set(["-argumentlist", "-workingdirectory"]),
};

/** PowerShell's and cmd's common names for the same command, so a deny rule on one also covers the others. */
const ALIASES: Record<string, string> = {
  rm: "remove-item", del: "remove-item", erase: "remove-item", rd: "remove-item", rmdir: "remove-item", ri: "remove-item",
  iwr: "invoke-webrequest", curl: "invoke-webrequest", wget: "invoke-webrequest", irm: "invoke-restmethod",
  cd: "set-location", sl: "set-location", chdir: "set-location", cat: "get-content", gc: "get-content", type: "get-content",
  ls: "get-childitem", dir: "get-childitem", gci: "get-childitem", cp: "copy-item", copy: "copy-item", cpi: "copy-item",
  mv: "move-item", move: "move-item", mi: "move-item", ren: "rename-item", saps: "start-process", start: "start-process",
};

/** The words a command really runs: itself, then what each wrapper runs (`sudo env X=1 rm -rf x` → `rm -rf x`), and `find -exec`'s. */
function unwrapped(words: Word[], d: Dialect): Word[][] {
  const found: Word[][] = [words];
  let w = words;
  for (let n = 0; n < 8; n++) {
    const name = programName(w[0], d);
    if (name === null) break;
    if (name === "find") {
      for (let k = 1; k < w.length; k++) {
        if (!/^-(exec|execdir|ok|okdir)$/.test(w[k].value)) continue;
        const end = w.findIndex((x, j) => j > k && (x.value === ";" || x.value === "+"));
        const run = w.slice(k + 1, end < 0 ? w.length : end);
        if (run.length) found.push(run);
      }
      break;
    }
    const opts = WRAPPERS[name];
    if (!opts) break;
    let j = 1;
    while (j < w.length) {
      const v = w[j].value;
      if (name === "env" && /^[A-Za-z_][A-Za-z0-9_]*=/.test(v)) j++;
      else if (v.startsWith("-") || (lower(d) && v.startsWith("/") && v.length <= 3)) j += opts.has(lower(d) ? v.toLowerCase() : v) ? 2 : 1;
      else break;
    }
    if (name === "timeout" && j < w.length) j++; // the duration
    if (j >= w.length) break;
    w = w.slice(j);
    found.push(w);
  }
  return found;
}

const join = (words: readonly string[]) => words.join(" ").replace(/\s+/g, " ").trim();

function form(words: Word[], d: Dialect, nameAs?: string): CommandForm {
  const values = words.map((w, k) => (k === 0 && nameAs !== undefined ? nameAs : w.value));
  const k = words.findIndex((w) => w.dyn >= 0);
  const fold = (t: string) => (lower(d) ? t.toLowerCase() : t);
  const text = fold(join(values));
  if (k < 0) return { text, dynamic: false, prefix: text, whole: text };
  const before = values.slice(0, k);
  const partial = k === 0 && nameAs !== undefined ? "" : words[k].value.slice(0, words[k].dyn);
  return {
    text,
    dynamic: true,
    // Cut mid-word, and not trimmed: `git pu$X` is compared as "git pu", `git $X` as "git ".
    prefix: fold((before.length ? join(before) + " " : "") + partial).replace(/\s+/g, " ").replace(/^ /, ""),
    whole: fold(join(before)),
  };
}

/** Whether `cd`'s target stays inside the start folder: fixed, relative, no `..`, not `~` or `-`. */
function localTarget(words: Word[], d: Dialect): string | null {
  const args = words.slice(1).filter((w) => !(lower(d) && /^(\/d|-literalpath|-path)$/i.test(w.value)));
  if (args.length !== 1) return null;
  const t = args[0];
  if (t.dyn >= 0 || !t.value || /^([/\\~-]|[A-Za-z]:)/.test(t.value)) return null;
  const parts = t.value.split(/[/\\]+/).filter((p) => p && p !== ".");
  if (parts.some((p) => p === "..")) return null;
  return parts.join("/");
}

/** A command line's simple commands, or why it can't be read for sure (with what was read before that). */
export function parseCommand(line: string, dialect: Dialect): ParsedLine {
  const out: Cmd[] = [];
  let why: string | null = null;
  if (line.length > MAX_LINE) why = "it is too long";
  else {
    try {
      new Parser(line, dialect, 0, out, false).list(null);
    } catch (e) {
      if (!(e instanceof Unreadable)) throw e;
      why = e.message;
    }
  }
  let cwd: string | null = "";
  const commands = out.map((c): ShellCommand => {
    const name = programName(c.words[0], dialect);
    const isCd = name !== null && /^(cd|chdir|pushd|popd|set-location|sl)$/.test(name);
    const target = isCd && name !== "popd" ? localTarget(c.words, dialect) : null;
    const here = cwd;
    if (isCd && !c.checkOnly) cwd = name === "popd" ? cwd : target !== null && cwd !== null ? [cwd, target].filter(Boolean).join("/") : null;
    const forms: CommandForm[] = [];
    for (const words of unwrapped(c.words, dialect)) {
      const n = programName(words[0], dialect);
      forms.push(form(words, dialect));
      if (n !== null && n !== (lower(dialect) ? words[0].value.toLowerCase() : words[0].value)) forms.push(form(words, dialect, n));
      if (n !== null && dialect !== "posix" && ALIASES[n]) forms.push(form(words, dialect, ALIASES[n]));
    }
    return { ...forms[0], forms: forms.slice(1), writes: c.writes, checkOnly: c.checkOnly, localCd: isCd && target !== null && here !== null, cwd: here };
  });
  return why === null ? { ok: true, commands } : { ok: false, why, commands };
}

/**
 * Whether a command rule matches a command's text: a word prefix (`git status` covers `git status -s`), or with `*`
 * a pattern, where a trailing " *" also matches nothing (`npm run *` covers `npm run`).
 */
export function ruleMatches(rule: string, text: string, dialect: Dialect = "posix"): boolean {
  const fold = (t: string) => (lower(dialect) ? t.toLowerCase() : t);
  const r = fold(rule.trim().replace(/\s+/g, " "));
  const c = fold(text.trim().replace(/\s+/g, " "));
  if (!r) return false;
  if (r === "*") return true;
  if (!r.includes("*")) return c === r || c.startsWith(r + " ");
  const body = r.endsWith(" *") ? r.slice(0, -2) : r;
  const re = body.split("*").map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*");
  return new RegExp(`^${re}${r.endsWith(" *") ? "( .*)?" : ""}$`, "s").test(c);
}

/** Whether a deny rule could match some way the command reads, whatever its run-time parts turn out to be. */
function denyMatches(rule: string, f: CommandForm, d: Dialect): boolean {
  // On Windows shells a rule on one name of a command also covers its other names (`rm *` covers `Remove-Item x`).
  const first = rule.trim().split(/\s+/)[0].toLowerCase();
  if (d !== "posix" && ALIASES[first] && denyMatches(ALIASES[first] + rule.trim().slice(first.length), f, "posix")) return true;
  if (ruleMatches(rule, f.text, d)) return true;
  if (!f.dynamic) return false;
  const r = lower(d) ? rule.trim().replace(/\s+/g, " ").toLowerCase() : rule.trim().replace(/\s+/g, " ");
  const star = r.indexOf("*");
  const fixed = star < 0 ? r : r.slice(0, star);
  // The rule's fixed start could still be spelled out by what the command fills in at run time…
  if (fixed.startsWith(f.prefix)) return true;
  // …or the command's fixed start already contains it.
  return star < 0 ? f.prefix === fixed || f.prefix.startsWith(fixed + " ") : f.prefix.startsWith(fixed);
}

/** An allow rule covers a command only when it covers the text and every way the run-time parts could fill it in. */
const allowMatches = (rule: string, f: CommandForm, d: Dialect) => ruleMatches(rule, f.text, d) && (!f.dynamic || ruleMatches(rule, f.whole, d));

export interface CommandRule {
  effect: "allow" | "deny";
  /** The text inside `command(...)`. */
  rule: string;
}

export type Judgement =
  | { verdict: "deny"; rule: number; unreadable?: string }
  | { verdict: "allow"; rule: number }
  | { verdict: "none"; unreadable?: string };

/**
 * A command line against command rules, in order (the last rule that matches a command decides it):
 * - deny when a deny rule decides any command in it (also inside substitutions, `bash -c`, wrappers and
 *   `find -exec`), or when the line can't be read and any deny rule is in force;
 * - allow when an allow rule decides every command in it (a `cd` inside the start folder needs none), nothing writes
 *   to a file, no command runs after a `cd` elsewhere, and the line was read for sure;
 * - otherwise none: the permission mode decides.
 * `rule` is the index of the deciding rule (for an unreadable line, the last deny rule).
 */
export function judgeCommand(line: string, dialect: Dialect, rules: readonly CommandRule[]): Judgement {
  const parsed = parseCommand(line, dialect);
  const empty: CommandForm = { text: "", dynamic: false, prefix: "", whole: "" };
  const commands: ShellCommand[] = parsed.commands.length ? parsed.commands : [{ ...empty, forms: [], writes: false, checkOnly: false, localCd: false, cwd: "" }];
  const deciders = commands.map((c) => {
    const canAllow = parsed.ok && !c.writes && !c.checkOnly && c.cwd !== null;
    for (let k = rules.length - 1; k >= 0; k--) {
      const r = rules[k];
      if (r.effect === "deny" ? [c, ...c.forms].some((f) => denyMatches(r.rule, f, dialect)) : canAllow && allowMatches(r.rule, c, dialect)) return k;
    }
    return -1;
  });
  const denied = deciders.find((k) => k >= 0 && rules[k].effect === "deny");
  if (denied !== undefined) return { verdict: "deny", rule: denied };
  if (!parsed.ok) {
    const lastDeny = rules.findLastIndex((r) => r.effect === "deny");
    return lastDeny >= 0 ? { verdict: "deny", rule: lastDeny, unreadable: parsed.why } : { verdict: "none", unreadable: parsed.why };
  }
  const needed = commands.map((c, k) => ({ c, k: deciders[k] })).filter(({ c }) => !c.checkOnly && !c.localCd);
  if (parsed.commands.length && needed.length && needed.every(({ k }) => k >= 0 && rules[k].effect === "allow")) {
    return { verdict: "allow", rule: Math.max(...needed.map(({ k }) => k)) };
  }
  return { verdict: "none" };
}
