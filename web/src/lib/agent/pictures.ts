/**
 * Pictures in a Code session's requests (docs/product/code.md#pictures-in-a-long-session). Every request sends the whole
 * session again, so a task that takes many screenshots or opens many pictures would pass a provider's limits (how many
 * pictures, how large a request) and pay for old ones at every step. Only the newest are sent; an older one is replaced
 * by a line saying so. They are left out in batches, not one at a time: each time the start of the request changes, the
 * provider's prompt cache and Claude's kept thinking start over.
 */

export interface PictureLimit {
  /** The most pictures one request carries. */
  count: number;
  /** The most characters of picture data (a data URL's length) one request carries. */
  chars: number;
}

/** Under every large provider's own limits; one with a lower limit says so and `tighter` learns it. */
export const PICTURE_LIMIT: PictureLimit = { count: 20, chars: 12_000_000 };

export interface Picture {
  id: string;
  /** Its size as sent (the data URL's length). */
  chars: number;
  /** The user attached it: left out only after all but the newest of the agent's own. */
  user?: boolean;
}

/** The pictures to leave out, given all of them oldest first. */
export function leftOut(pictures: readonly Picture[], limit: PictureLimit): Set<string> {
  const out = new Set<string>();
  const batch = Math.max(1, Math.floor(limit.count / 2));
  const fits = () => {
    const kept = pictures.filter((p) => !out.has(p.id));
    return kept.length <= limit.count && kept.reduce((n, p) => n + p.chars, 0) <= limit.chars;
  };
  const newest = pictures.at(-1);
  for (const group of [pictures.filter((p) => !p.user && p !== newest), pictures.filter((p) => p.user && p !== newest)])
    for (let i = 0; i < group.length && !fits(); i += batch) for (const p of group.slice(i, i + batch)) out.add(p.id);
  if (newest && !fits()) out.add(newest.id);
  return out;
}

/** What the model reads in place of a picture that is left out. */
export const LEFT_OUT = "[an older picture was here; it is no longer sent, to save space. Take it or open it again if you need it]";

const NUMBER = [
  /\bat most (\d+)\s+(?:\w+\s+)?(?:images?|pictures?|media)\b/i,
  /\bmax(?:imum)?(?: allowed)?(?: number)?(?: of)? (?:images?|media)[^\d.]{0,40}?(\d+)\b/i,
  /\b(?:up to|maximum of|max(?:imum)?|limit(?: of| is)?|more than)\s*:?\s*\(?(\d+)\)?\s+(?:images?|pictures?|media)\b/i,
  /\b(?:images?|media)\b[^.]{0,60}?\b(?:limit|max(?:imum)?)(?: of| is|:)?\s*\(?(\d+)\b/i,
  /\b\d+ (?:images?|media)?\s*>\s*(\d+)\b/i,
];

/**
 * The limit to send with after a server refused a request over its pictures: the number it names, else half of what was
 * sent. Null when the refusal is about something else, or nothing smaller is left to try.
 */
export function tighter(error: unknown, sent: readonly Picture[]): PictureLimit | null {
  if (!sent.length) return null;
  const text = error instanceof Error ? error.message : String(error);
  const chars = sent.reduce((n, p) => n + p.chars, 0);
  if (/payload too large|(?:request|body|content)(?: entity| body)? (?:is )?too large|request_too_large|exceeds the maximum (?:size|allowed (?:number of )?bytes)|\b413\b/i.test(text))
    return { count: sent.length, chars: Math.floor(chars / 2) };
  const named = NUMBER.map((re) => re.exec(text)?.[1]).find((n) => n !== undefined);
  if (named === undefined && !/too many (?:images?|pictures?|media)|too_many_images|(?:images?|media)\b.{0,40}\b(?:limit|exceed)/i.test(text)) return null;
  const count = named !== undefined && Number(named) < sent.length ? Number(named) : Math.floor(sent.length / 2);
  return { count, chars };
}

/** What each model's server was found to take, for as long as this process runs, so the next step needn't be refused first. */
const learned = new Map<string, PictureLimit>();
export const pictureLimit = (model: string): PictureLimit => learned.get(model) ?? PICTURE_LIMIT;
export const learnLimit = (model: string, limit: PictureLimit) => void learned.set(model, limit);
