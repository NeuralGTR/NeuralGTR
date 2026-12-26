/**
 * Secrets in what the agent's developer tools show of a page (docs/product/code.md#developer-tools-in-the-agent-browser):
 * found by the name they are under, or by their own look, and put out of its headers, addresses, forms, bodies and console
 * lines before a model gets any of it. It guards against accidents: a page that means to can write a secret in another way.
 */
import { hideTokens } from "./browser-web-rules.js";

const HIDDEN = "(hidden)";
/** Names of what is a secret: `sid`, `pin` and `pass` only as words of their own, and not `author`, which has `auth` in it. */
const SECRET_NAME =
  /token|secret|passw|passcode|passphrase|pwd|auth(?!or(?!iz))|session|cookie|credential|api[-_. ]?key|private[-_. ]?key|access[-_. ]?key|csrf|xsrf|jwt|signature|assertion|one.?time|(^|[^a-z])(sid|otp|pin|cvv|cvc|iban|ssn|pass|pw)([^a-z]|$)|card.?(number|num)/i;
/** Numbers under such a name that are only about it (`max_tokens`, `session_count`, `tokenExpiresIn`). */
const ABOUT = /tokens$|count|expir|ttl|age$|length|size|limit|pass$|(at|in)$/i;
/** Names that hold a secret as often as not: only a value that looks like one is taken for it, not `404` or `ENOENT`. */
const MAYBE_NAME = /^(code|key|refresh)$/i;
const LOOKS_SECRET = /^(?:\d{4,10}|(?=\S*\d)(?=\S*[a-z])\S{12,})$/i;
/** What stands before a secret in the path of a link that signs in, and the fields that name another field beside them. */
const LINK_WORD = /^(magic|reset|verify|verification|activate|invite|invitation|confirm)/i;
const NAMES = /^(name|key|field|header|id)$/i;
const NAMED = /^(value|val)$/i;
/** Headers with such a word that say how to sign in, or what is allowed, and hold no secret. */
const OPEN_HEADER = /^(:authority|www-authenticate|proxy-authenticate|access-control-.+)$/i;
/** Secrets that show by themselves: signed tokens, what follows `Bearer`, and the keys of well-known services. */
const BY_LOOK: [RegExp, string][] = [
  [/\beyJ[\w-]{8,}\.[\w-]{8,}(?:\.[\w-]*)?/g, HIDDEN],
  [/\b(Bearer|Basic) +(?=[A-Za-z._~+/=-]*[\dA-Z=])[\w.~+/=-]{8,}/g, `$1 ${HIDDEN}`],
  [/\bbearer([ ,]+)(?=[\w.~+/=-]{0,200}\d)[\w.~+/=-]{8,}/gi, `bearer$1${HIDDEN}`],
  [/-----BEGIN [A-Z ]{0,40}PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]{0,40}PRIVATE KEY-----|$)/g, HIDDEN],
  [/\b(?:sk|pk|rk|ghp|gho|ghu|ghs|ghr|github_pat|glpat|xox[abprs]|hf|npm)[-_][\w-]{16,}/g, HIDDEN],
  [/\b(?:AKIA|ASIA|AIza)[\w-]{16,}/g, HIDDEN],
];
/** Shorter ones are left where else they stand: hiding every `true` or `1234` would say more than it hides. */
const FINDABLE = 6;

type Found = (secret: string) => void;
const secretName = (name: string) => SECRET_NAME.test(name);
const secretUnder = (name: string, v: string) => secretName(name) || (MAYBE_NAME.test(name) && LOOKS_SECRET.test(v));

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
    // <password>value</password>, and a text box by its name.
    .replace(/<([\w:.-]{1,80})((?:\s[^<>]{0,300})?)>([^<]{1,4000})(?=<\/)/g, (all, tag: string, rest: string, v: string) =>
      secretName(tag) || (/^textarea$/i.test(tag) && secretName(/\bname\s*=\s*["']?([^"'\s>]+)/i.exec(rest)?.[1] ?? "")) ? `<${tag}${rest}>${take(v.trim())}` : all,
    )
    // name:password@ in an address.
    .replace(/(\b[a-z][\w+.-]{0,20}:\/\/[^\s/:@"'<>]{0,200}:)(?!\(hidden\))([^\s/@"'<>]{1,200})@/gi, (_all, before: string, v: string) => `${before}${take(plain(v))}@`)
    // An address inside another, as ?next=%2Fcb%3Ftoken%3Dvalue.
    .replace(/(%(?:25)*(?:3F|26|23))([\w.~-]{1,80})(%(?:25)*3D)((?:(?!%(?:25)*(?:26|23))[^&#\s"'<>)]){1,4000})/gi, (all, before: string, name: string, is: string, v: string) =>
      secretName(name) || MAYBE_NAME.test(name) ? `${before}${name}${is}${take(plain(v))}` : all,
    )
    // /magic/value, a link that signs in.
    .replace(/\/([\w-]{1,80})\/(?=[\w~.=-]{0,200}\d)([\w~.=-]{12,})/g, (all, word: string, v: string) => (LINK_WORD.test(word) || secretName(word) ? `/${word}/${take(v)}` : all))
    // JSON inside a string: \"name\": \"value\".
    .replace(/([\w$.-]{1,80})(\\{0,7}["']?\s{0,9}[:=]\s{0,9}\\{1,7}(["']))((?:(?!\\{1,7}["'])[^\n])*)/g, (all, name: string, is: string, _q: string, v: string) =>
      v && v !== HIDDEN && secretUnder(name, v) ? `${name}${is}${take(v)}` : all,
    )
    // "name": "value" and name: 'value', also one that was cut before its end.
    .replace(/(["']?)([\w$.-]{1,80})\1(\s*[:=]\s*)("(?:[^"\\\n]|\\.)*"?|'(?:[^'\\\n]|\\.)*'?|`(?:[^`\\\n$]|\\.)*`?)/g, (all, q: string, name: string, is: string, v: string) =>
      v.length > 2 && secretUnder(name, v.slice(1).replace(/["'`]$/, "")) ? `${q}${name}${q}${is}${v[0]}${take(v.slice(1).replace(/["'`]$/, ""))}${v[0]}` : all,
    )
    // name=value, as forms and addresses have it.
    .replace(/(^|[?&#;\s])([\w.%[\]~-]{1,80})=(?!\(hidden\))([^&#;\s"'<>)]+)/g, (all, before: string, name: string, v: string) => (secretName(name) ? `${before}${name}=${take(plain(v))}` : all))
    // name: value, as a console line has it. Without a digit it is more likely a word of a sentence.
    .replace(/([\w-]{1,80})(: ?)(?=[^\s,;"'{}[\]()<>]{0,200}\d)([^\s,;"'{}[\]()<>]{6,})/g, (all, name: string, is: string, v: string) => (secretName(name) ? `${name}${is}${take(v)}` : all))
    // console.log("token", value): a longer one with a digit, and no path or address.
    .replace(/\b([\w-]{1,80})( +(?:=> *|is +)?)(?=[\w~+/=-]{0,200}\d)([\w~+=-][\w~+/=-]{7,})(?![\w~+/=:-]|\.\w)/g, (all, name: string, is: string, v: string) => (secretName(name) ? `${name}${is}${take(v)}` : all));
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
    const mark = /^--(?!---BEGIN )[^\r\n]+/.exec(text)?.[0];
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
    const secret = secretName(name) || (typeof v === "string" && secretUnder(name, v));
    if (secret && v !== null && v !== "" && typeof v !== "boolean" && !(typeof v === "number" && ABOUT.test(name))) {
      hid = true;
      return put(found)(typeof v === "string" ? v : "");
    }
    if (Array.isArray(v)) return v.map((x) => clean(x, ""));
    if (v && typeof v === "object") {
      const all = Object.entries(v);
      // {"name": "password", "value": "…"}: the one field names the other.
      const beside = all.find(([k, x]) => NAMES.test(k) && typeof x === "string" && secretName(x))?.[1] as string | undefined;
      const named = (k: string, x: unknown) => beside !== undefined && (NAMED.test(k) || x === beside);
      return Object.fromEntries(all.map(([k, x]) => [k, named(k, x) ? (x === beside ? x : clean(x, beside!)) : clean(x, k)]));
    }
    // A text that is JSON itself, or a query with a password written into it.
    if (typeof v !== "string" || !/[:=<@]/.test(v)) return v;
    const inside = hideInBody(v, most, found);
    if (inside !== v) hid = true;
    return inside;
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
    if (/cookie/i.test(k)) {
      // A short cookie is looked for elsewhere only under a secret's name: `lang=english` would hide a word.
      for (const c of v.split(/[;\n]\s*/)) {
        const [name, value] = [c.slice(0, Math.max(0, c.indexOf("="))), c.slice(c.indexOf("=") + 1)];
        if (value.length >= (secretName(name) ? FINDABLE : 16)) found(value);
      }
    } else {
      // What follows the word that says how it signs in; of a name and a password, the password too.
      const value = v.replace(/^\w+ +/, "");
      if (value.length >= FINDABLE) found(value);
      const password = /^basic /i.test(v) ? Buffer.from(value, "base64").toString().split(":").slice(1).join(":") : "";
      if (password.length >= FINDABLE) found(password);
    }
    out[k] = HIDDEN;
  }
  return out;
}
