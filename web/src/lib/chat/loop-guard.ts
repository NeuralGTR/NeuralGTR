/**
 * Stops a reply that has fallen into a loop: the same line again and again (numbers aside, so
 * "on the 29th floor" and "on the 38th floor" count as the same, unless the number is in the
 * item's label, as in "Week 2: ..."), the same list label
 * ("- Text classification: ...", "1. **Seafood Bar** - ...") over and over in one list, or a
 * phrase repeating back to back.
 * Small models do this now and then. It is our loop protection for every model: llama-server's DRY
 * penalty missed list loops (it resets at ":" and newlines) and bent text copied from the prompt, so
 * our servers run without it. Code blocks are left alone (repeated lines are normal there).
 */

/** The same line (outside code) this many times is a loop. */
const SAME_LINE = 3;
/** The same label this many times in one list (same indent, no heading or paragraph between). */
const SAME_LABEL = 4;
/** A phrase repeated back to back this many times at the end of the reply is a loop. */
const SAME_PHRASE = 4;

const ITEM = /^(\s*)(?:[-*+•]|\d+[.)])\s+(.*)$/;

const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/[*_`#>]/g, "")
    .replace(/\s+/g, " ")
    .trim();

/** A line for comparing with others: numbers don't count (a looping list often changes only a floor, a year or an item number). */
const lineKey = (s: string) => norm(s).replace(/\d+(?:[.,]\d+)*/g, "#");

/**
 * An item's label, or null for items without a short one: "Text classification: Classify..." ->
 * "text classification"; "**Seafood Bar & Grill** - On the 10th floor" -> "seafood bar & grill";
 * "Seafood Bar — On the 10th floor" -> "seafood bar".
 */
function labelOf(item: string): string | null {
  const bold = /^\*\*([^*]{2,60})\*\*/.exec(item.trim());
  if (bold) return norm(bold[1]).replace(/[:.\-–—]+$/, "").trim() || null;
  const m = /^([^:]{2,40}):\s/.exec(norm(item) + " ") ?? /^(.{2,40}?) [-–—] /.exec(norm(item));
  return m ? m[1].trim() : null;
}

/** True when the end of `text` is one phrase (8 to 120 characters) repeated SAME_PHRASE times. */
function repeatingTail(text: string): boolean {
  const tail = text.slice(-SAME_PHRASE * 120);
  for (let p = 8; p <= 120 && p * SAME_PHRASE <= tail.length; p++) {
    const unit = tail.slice(-p);
    if (new Set(unit.replace(/[^a-z]/gi, "").toLowerCase()).size < 3) continue; // "-----", "......"
    let n = 1;
    while (n < SAME_PHRASE && tail.slice(-(n + 1) * p, -n * p) === unit) n++;
    if (n >= SAME_PHRASE) return true;
  }
  return false;
}

/** Whether the reply so far has fallen into a loop. */
export function isLooping(text: string): boolean {
  const lines = text.split("\n");
  const seen = new Map<string, number>();
  let labels = new Map<string, number>();
  let inCode = false;
  // Only complete lines count; the last one may still be streaming.
  for (const line of lines.slice(0, -1)) {
    if (/^\s*(```|~~~)/.test(line)) {
      inCode = !inCode;
      labels = new Map();
      continue;
    }
    if (inCode || !line.trim()) continue;
    const item = ITEM.exec(line);
    const body = item ? item[2] : line;
    const label = labelOf(body);
    // Numbers don't count, except in a label: "Week 2: run 4 km" is not "Week 1: run 3 km" again.
    const key = /\d/.test(label ?? "") ? norm(body) : lineKey(body);
    if (key.length >= 30 && (key.match(/[a-z]/g) ?? []).length >= 15) {
      const n = (seen.get(key) ?? 0) + 1;
      if (n >= SAME_LINE) return true;
      seen.set(key, n);
    }
    if (!item) {
      labels = new Map(); // a heading or paragraph starts a new list
      continue;
    }
    const indent = item[1].replace(/\t/g, "  ").length;
    // A shallower item closes the deeper lists under it.
    for (const k of [...labels.keys()]) if (Number(k.split("|")[0]) > indent) labels.delete(k);
    if (!label) continue;
    const k = `${indent}|${label}`;
    const n = (labels.get(k) ?? 0) + 1;
    if (n >= SAME_LABEL) return true;
    labels.set(k, n);
  }
  return !inCode && repeatingTail(text);
}

const STOP = new TextEncoder().encode(
  'data: {"choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
);

/**
 * Passes an OpenAI-style SSE stream through, watching the reply text (`delta.content`). When it
 * loops, the model call is cancelled and the stream ends as a normal finished reply.
 */
export function stopLoops(source: ReadableStream<Uint8Array>): ReadableStream<Uint8Array> {
  const decoder = new TextDecoder();
  const reader = source.getReader();
  let buffer = "";
  let text = "";
  let checked = 0;
  const scan = (chunk: string): boolean => {
    buffer += chunk;
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      const data = line.trim();
      if (!data.startsWith("data:") || !data.includes('"content"')) continue;
      try {
        const json = JSON.parse(data.slice(5)) as { choices?: { delta?: { content?: string | null } }[] };
        text += json.choices?.[0]?.delta?.content ?? "";
      } catch {
        // Not JSON: pass it on.
      }
    }
    // Check after each new line, or every 200 characters inside a long one.
    if (text.length - checked < 200 && !text.slice(checked).includes("\n")) return false;
    checked = text.length;
    return isLooping(text);
  };
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { value, done } = await reader.read();
        if (done) {
          controller.close();
          return;
        }
        controller.enqueue(value);
        if (scan(decoder.decode(value, { stream: true }))) {
          controller.enqueue(STOP);
          controller.close();
          void reader.cancel("loop").catch(() => {});
        }
      } catch (e) {
        controller.error(e);
      }
    },
    cancel(reason) {
      return reader.cancel(reason);
    },
  });
}
