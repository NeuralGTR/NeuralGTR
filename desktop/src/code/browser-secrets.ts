/**
 * Secrets in what the agent's developer tools show of a page (docs/product/code.md#developer-tools-in-the-agent-browser):
 * found by the name they are under, or by their own look, and put out of its headers, addresses, forms, bodies and console
 * lines before a model gets any of it. It guards against accidents: a page that means to can write a secret in another way.
 */
import { hideTokens } from "./browser-web-rules.js";

const HIDDEN = "(hidden)";
/** Names of what is a secret: `sid` and `pin` only as words of their own, and not `author`, which has `auth` in it. */
const SECRET_NAME =
  /token|secret|passw|passcode|passphrase|pwd|auth(?!or(?!iz))|session|cookie|credential|api[-_. ]?key|private[-_. ]?key|access[-_. ]?key|csrf|xsrf|jwt|signature|assertion|one.?time|(^|[^a-z])(sid|otp|pin|cvv|cvc|iban|ssn)([^a-z]|$)|card.?(number|num)/i;
/** Numbers under such a name that are only about it (`max_tokens`, `session_count`, `tokenExpiresIn`). */
const ABOUT = /tokens$|count|expir|ttl|age$|length|size|limit|(at|in)$/i;
/** Headers with such a word that say how to sign in, or what is allowed, and hold no secret. */
const OPEN_HEADER = /^(:authority|www-authenticate|proxy-authenticate|access-control-.+)$/i;
/** Secrets that show by themselves: signed tokens, what follows `Bearer`, and the keys of well-known services. */
const BY_LOOK: [RegExp, string][] = [
  [/\beyJ[\w-]{8,}\.[\w-]{8,}(?:\.[\w-]*)?/g, HIDDEN],
  [/\b(Bearer|Basic) +(?=[A-Za-z._~+/=-]*[\dA-Z=])[\w.~+/=-]{8,}/g, `$1 ${HIDDEN}`],
  [/\b(?:sk|pk|rk|ghp|gho|ghu|ghs|ghr|github_pat|glpat|xox[abprs]|hf|npm)[-_][\w-]{16,}/g, HIDDEN],
  [/\b(?:AKIA|ASIA|AIza)[\w-]{16,}/g, HIDDEN],
];
/** Shorter ones are left where else they stand: hiding every `true` or `1234` would say more than it hides. */
const FINDABLE = 6;

type Found = (secret: string) => void;
const secretName = (name: string) => SECRET_NAME.test(name);

/** What is shown in a secret's place, once it was given to `found`. */
const put = (found: Found) => (v: string) => {
  if (v.length >= FINDABLE && v !== HIDDEN) found(v);
  return HIDDEN;
};

/** Text without the secrets it names or that show by themselves. `found` gets their values, to hide them where they come again. */
export function hideNamed(text: string, found: Found = () => {}): string {
  const take = put(found);
  const input = (tag: string) => {
    const at = (name: string) => new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i").exec(tag)?.slice(1).find((x) => x !== undefined) ?? "";
    if (at("type").toLowerCase() !== "password" && ![at("name"), at("id"), at("autocomplete")].some(secretName)) return tag;
    return tag.replace(/(\s(?:value|content)\s*=\s*)("[^"]*"?|'[^']*'?|[^\s>]+)/gi, (_all, before: string, v: string) => `${before}"${take(v.replace(/^["']|["']$/g, ""))}"`);
  };
  const out = text
    .replace(/<(?:input|meta)\b[^>]*>?/gi, input)
    // "name": "value" and name: 'value', also one that was cut before its end.
    .replace(/(["']?)([\w$.-]{1,80})\1(\s*[:=]\s*)("(?:[^"\\\n]|\\.)*"?|'(?:[^'\\\n]|\\.)*'?)/g, (all, q: string, name: string, is: string, v: string) =>
      v.length > 2 && secretName(name) ? `${q}${name}${q}${is}${v[0]}${take(v.slice(1).replace(/["']$/, ""))}${v[0]}` : all,
    )
    // name=value, as forms and addresses have it.
    .replace(/(^|[?&#;\s])([\w.%[\]~-]{1,80})=(?!\(hidden\))([^&#;\s"'<>)]+)/g, (all, before: string, name: string, v: string) => (secretName(name) ? `${before}${name}=${take(plain(v))}` : all))
    // name: value, as a console line has it. Without a digit it is more likely a word of a sentence.
    .replace(/([\w-]{1,80})(: ?)(?=[^\s,;"'{}[\]()<>]*\d)([^\s,;"'{}[\]()<>]{6,})/g, (all, name: string, is: string, v: string) => (secretName(name) ? `${name}${is}${take(v)}` : all));
  return hideTokens(BY_LOOK.reduce((t, [look, with_]) => t.replace(look, with_), out));
}
const plain = (v: string) => {
  try {
    return decodeURIComponent(v.replaceAll("+", " "));
  } catch {
    return v;
  }
};

/** The body of a request or an answer: JSON and forms by their fields, anything else as text. `most`: how much of a long one is looked at. */
export function hideInBody(body: string, most: number, found: Found = () => {}): string {
  let json: unknown;
  try {
    json = JSON.parse(body);
  } catch {
    const text = body.slice(0, most);
    // A form with parts. The value of a part goes on to the next line that starts with the form's own mark.
    const mark = /^--[^\r\n]+/.exec(text)?.[0];
    if (!mark) return hideNamed(text, found);
    return text
      .split(mark)
      .map((part) => {
        const [head, ...value] = part.split(/\r?\n\r?\n/);
        const name = /\bname="([^"]*)"/i.exec(head)?.[1];
        if (name === undefined || !secretName(name)) return hideNamed(part, found);
        return `${head}\r\n\r\n${put(found)(value.join("\n\n").trim())}\r\n`;
      })
      .join(mark);
  }
  if (json === null || typeof json !== "object") return hideNamed(body.slice(0, most), found);
  let hid = false;
  const clean = (v: unknown, name: string): unknown => {
    if (secretName(name) && v !== null && v !== "" && typeof v !== "boolean" && !(typeof v === "number" && ABOUT.test(name))) {
      hid = true;
      return put(found)(typeof v === "string" ? v : "");
    }
    if (Array.isArray(v)) return v.map((x) => clean(x, ""));
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, clean(x, k)]));
    return v;
  };
  const without = clean(json, "");
  return hideNamed(hid ? JSON.stringify(without, null, /^\s*[[{]\s*\n/.test(body) ? 2 : undefined).slice(0, most) : body.slice(0, most), found);
}

/** Headers with the values of secret ones hidden, each value cut. */
export function hideInHeaders(h: Record<string, unknown> | undefined, found: Found = () => {}): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, raw] of Object.entries(h ?? {})) {
    const v = String(raw);
    if (OPEN_HEADER.test(k) || !secretName(k)) {
      out[k] = hideNamed(v, found).slice(0, 2000);
      continue;
    }
    // A cookie's value, or what follows the word that says how it signs in.
    for (const part of /cookie/i.test(k) ? v.split(/[;\n]\s*/).map((c) => c.slice(c.indexOf("=") + 1)) : [v.replace(/^\w+ +/, "")]) if (part.length >= 16) found(part);
    out[k] = HIDDEN;
  }
  return out;
}
