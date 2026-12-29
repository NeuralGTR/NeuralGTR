/**
 * Thinking that a model wrote into its reply text, moved to the reasoning the app folds away
 * (docs/product/web.md#thinking-in-the-reply). Models are asked to keep their thinking out of the reply
 * (lib/models/identity.ts), and servers that separate reasoning send it as `reasoning_content`, but some slip, with any
 * model and provider:
 * - **Think tags:** a provider that doesn't separate reasoning sends `<think>…</think>` at the start of the text.
 * - **Self-talk:** with thinking off, a model plans out loud before its answer or a tool call ("The user wants
 *   Snake. Let me build… I should… Actually, I can just…"), talking about the user instead of to them.
 *
 * The reader (lib/chat/sse.ts) routes each piece of text through `pushText` as it streams. Self-talk is only looked
 * for at the start of a reply (or right after a think block), one paragraph at a time: while the paragraphs read as
 * planning they go to the reasoning, and the first one that doesn't is the answer, with everything after it. A
 * paragraph is held until it ends, so the user never sees planning appear and then vanish.
 */

import { anyPhrase } from "@/lib/text-languages";

export type SplitState =
  /** At the start: not enough text yet to tell what it is. `trim`: drop leading space (after a think block). */
  | { mode: "start"; held: string; trim?: boolean }
  /** Inside `<think>`; `held` is a possible start of `</think>` cut at the end of a piece. */
  | { mode: "tag"; held: string }
  /**
   * Self-talk: `held` is the paragraph being written, `first` whether it is the one that started it (already judged),
   * `colon` whether the paragraph before ended with ":".
   */
  | { mode: "self"; held: string; first: boolean; colon: boolean }
  /** The answer: everything goes to the text, as it comes. */
  | { mode: "answer" };

export interface Routed {
  state: SplitState;
  text: string;
  reasoning: string;
}

export const newSplit = (): SplitState => ({ mode: "start", held: "" });

/**
 * How self-talk can begin (`SELF_START`), in lower case, in each language the rules cover (lib/text-languages.ts). Text
 * is held only while its first words could still be one of these, so an answer streams from its first word.
 */
const OPENERS = [
  ...["the user", "user", "ok", "okay", "alright", "so", "hmm", "well", "we need", "we have", "we should", "we must", "let me"],
  ...["el usuario", "la usuaria", "vale", "bueno", "déjame"],
  ...["o usuário", "a usuária", "deixe-me"],
  ...["l'utilisateur", "l’utilisateur", "l'utilisatrice", "l’utilisatrice", "bon", "alors", "laisse-moi"],
  ...["der nutzer", "die nutzerin", "der benutzer", "die benutzerin", "der user", "also", "lass mich"],
  ...["l'utente", "l’utente", "allora", "fammi"],
];
function mayBeSelf(lead: string): boolean {
  const l = lead.toLowerCase();
  return OPENERS.some((o) => o.startsWith(l) || (l.startsWith(o) && !/[\p{L}'’]/u.test(l.charAt(o.length))));
}

const OPEN = "<think>";
const CLOSE = "</think>";
/** How much of the start is enough to decide (an opening sentence). */
const DECIDE_AT = 160;

/**
 * The start of self-talk: the user named in the third person ("The user wants…", "Okay, so the user…"), gpt-oss's
 * "We need to answer…", or thinking about how to think. Planning in the same paragraph is required too
 * (`PLANNING`), so an answer about a "user" (a user story, "The user agent string…") isn't taken for it.
 */
const SELF_START = [
  /^(?:(?:ok(?:ay)?|alright|so|hmm+|well)[,.!]?\s+)*(?:the\s+)?user(?:'s)?\s+(?:just\s+)?(?:wants?|is\s+asking|asks?|asked|said|says|typed|sent|seems|might|probably|wrote|needs?|would\s+like|is\s+looking|requested|is\s+requesting|mentioned|has\s+(?:asked|sent|typed)|gave|clicked|is\s+(?:trying|interested))\b/i,
  /^(?:(?:ok(?:ay)?|alright|so|hmm+)[,.!]?\s+)+(?:so\s+)?i\s+(?:need|have)\s+to\b/i,
  /^we\s+(?:need|have|should|must)\s+to\s+(?:answer|respond|reply|provide|give|write|figure|produce|output|create|make|build|check)\b/i,
  /^let\s+me\s+(?:think|figure\s+out|analy[sz]e|consider|break\s+(?:this|it)\s+down)\b/i,
  // The same in the other languages (lib/text-languages.ts): the user named in the third person, or "let me think".
  /^(?:(?:vale|bueno|bien|ok)[,.!]?\s+)*(?:el\s+usuario|la\s+usuaria)\s+(?:solo\s+)?(?:quiere|pide|pregunta|necesita|desea|solicita|busca|está\s+(?:pidiendo|preguntando|buscando)|ha\s+(?:pedido|preguntado)|escribió|dice|parece)(?![\p{L}])/iu,
  /^(?:(?:ok|bem|bom)[,.!]?\s+)*(?:o\s+usuário|a\s+usuária)\s+(?:só\s+)?(?:quer|pede|pergunta|precisa|deseja|solicita|procura|está\s+(?:pedindo|perguntando)|pediu|perguntou|escreveu|diz|parece)(?![\p{L}])/iu,
  /^(?:(?:bon|alors|ok|d['’]accord)[,.!]?\s+)*l['’]utilisat(?:eur|rice)\s+(?:veut|souhaite|demande|cherche|aimerait|voudrait|a\s+(?:demandé|besoin|écrit)|écrit|dit|semble)(?![\p{L}])/iu,
  /^(?:(?:also|ok|gut|okay)[,.!]?\s+)*(?:der|die)\s+(?:nutzer(?:in)?|benutzer(?:in)?|user(?:in)?)\s+(?:will|möchte|fragt|bittet|braucht|sucht|wünscht|hätte\s+gern|hat\s+(?:gefragt|geschrieben)|schreibt|sagt|scheint)(?![\p{L}])/iu,
  /^(?:(?:ok|bene|allora)[,.!]?\s+)*l['’]utente\s+(?:vuole|chiede|desidera|cerca|vorrebbe|ha\s+(?:chiesto|bisogno|scritto)|scrive|dice|sembra)(?![\p{L}])/iu,
  /^(?:déjame\s+pensar|deixe-me\s+pensar|laisse-moi\s+réfléchir|lass\s+mich\s+(?:überlegen|nachdenken)|fammi\s+pensare)(?![\p{L}])/iu,
];
const PLANNING = anyPhrase({
  en: "let\\s+me|let's|i\\s+should|i'll|i\\s+will|i\\s+need\\s+to|i\\s+can|i\\s+could|we\\s+need|we\\s+should|should\\s+i|maybe|probably|perhaps|actually",
  es: "necesito|tengo\\s+que|voy\\s+a|debo|debería|puedo|podría|quizás?|tal\\s+vez|probablemente|en\\s+realidad",
  pt: "preciso|tenho\\s+que|vou|devo|deveria|posso|poderia|talvez|provavelmente|na\\s+verdade",
  fr: "je\\s+vais|je\\s+dois|il\\s+faut|je\\s+devrais|je\\s+peux|je\\s+pourrais|peut-être|probablement|en\\s+fait",
  de: "ich\\s+werde|werde\\s+ich|ich\\s+muss|muss\\s+ich|ich\\s+sollte|sollte\\s+ich|ich\\s+kann|ich\\s+könnte|vielleicht|wahrscheinlich|eigentlich",
  it: "devo|dovrei|posso|potrei|farò|vado\\s+a|forse|probabilmente|in\\s+realtà",
});
/** A paragraph that goes on planning: it talks about the user, or starts as planning does. */
const SELF_ABOUT_USER = anyPhrase({
  en: "the\\s+user(?:'s)?|they\\s+(?:want|asked|said|need|can|could|might)|their\\s+(?:computer|browser|machine|project|request|question|message|screen|files?|folder)",
  es: "el\\s+usuario|la\\s+usuaria",
  pt: "o\\s+usuário|a\\s+usuária|do\\s+usuário",
  fr: "l'utilisat(?:eur|rice)",
  de: "der\\s+nutzer(?:in)?|des\\s+nutzers|der\\s+benutzer(?:in)?|des\\s+benutzers",
  it: "l'utente|dell'utente",
});
const SELF_LEAD = anyPhrase(
  {
    en: "let\\s+me|let's|i\\s+should|i'll|i\\s+will|i\\s+need\\s+to|i\\s+can|i\\s+could|i\\s+think|i'm\\s+going\\s+to|maybe|actually|hmm+|wait|ok(?:ay)?|alright|so(?=[,\\s])|first(?=[,\\s])|then(?=[,\\s])|now(?=[,\\s])|next(?=[,\\s])|also(?=[,\\s])|but(?=\\s)|or(?=\\s)|should\\s+i|we\\s+(?:need|should|can)",
    es: "voy\\s+a|necesito|tengo\\s+que|debo|primero|luego|después|quizás?|tal\\s+vez|espera|bueno|vale",
    pt: "vou|preciso|tenho\\s+que|devo|primeiro|depois|talvez|espera",
    fr: "je\\s+vais|je\\s+dois|il\\s+faut|d'abord|ensuite|peut-être|attends|voici\\s+comment\\s+je\\s+vais",
    de: "ich\\s+werde|ich\\s+muss|ich\\s+sollte|zuerst|danach|vielleicht|moment",
    it: "devo|farò|prima|poi|forse|aspetta",
  },
  { at: "start" },
);
const LIST_ITEM = /^(?:[-*•]|\d+[.)])\s/;

const looksLikeStart = (p: string) => SELF_START.some((r) => r.test(p)) && PLANNING.test(p);
const goesOn = (p: string, colon: boolean) => SELF_LEAD.test(p) || SELF_ABOUT_USER.test(p) || (colon && LIST_ITEM.test(p));

/** Where a possible start of `tag` is cut off at the end of `s` (so it is held for the next piece). */
function partialAt(s: string, tag: string): number {
  for (let n = Math.min(tag.length - 1, s.length); n > 0; n--) if (tag.startsWith(s.slice(-n))) return s.length - n;
  return s.length;
}

/** Routes one piece of reply text. */
export function pushText(state: SplitState, piece: string): Routed {
  let text = "";
  let reasoning = "";
  let s = state;
  let rest = piece;
  // Each pass handles what it can of `rest` and may hand the remainder to the next mode.
  for (let guard = 0; guard < 64; guard++) {
    if (s.mode === "answer") {
      text += rest;
      break;
    }
    if (s.mode === "tag") {
      const all = s.held + rest;
      const end = all.indexOf(CLOSE);
      if (end < 0) {
        const keep = partialAt(all, CLOSE);
        reasoning += all.slice(0, keep);
        s = { mode: "tag", held: all.slice(keep) };
        break;
      }
      reasoning += all.slice(0, end);
      rest = all.slice(end + CLOSE.length);
      s = { mode: "start", held: "", trim: true };
      if (!rest) break;
      continue;
    }
    if (s.mode === "start") {
      // Checked without the leading whitespace, but an answer keeps it: a continued reply starts mid-sentence (" the config").
      const all = s.held + rest;
      const lead = all.trimStart();
      const trim = s.trim;
      rest = "";
      if (lead.startsWith(OPEN)) {
        s = { mode: "tag", held: "" };
        rest = lead.slice(OPEN.length);
        continue;
      }
      if (!lead || OPEN.startsWith(lead) || (mayBeSelf(lead) && lead.length < DECIDE_AT && !lead.includes("\n"))) {
        s = { mode: "start", held: all, trim };
        break;
      }
      if (mayBeSelf(lead) && looksLikeStart(lead.split("\n", 1)[0])) {
        s = { mode: "self", held: "", first: true, colon: false };
        rest = lead;
        continue;
      }
      s = { mode: "answer" };
      rest = trim ? lead : all;
      continue;
    }
    // Self-talk: whole paragraphs only.
    const all = s.held + rest;
    const at = all.search(/\n\s*\n/);
    if (at < 0) {
      s = { ...s, held: all };
      break;
    }
    const para = all.slice(0, at);
    const after = all.slice(at).replace(/^\s+/, "");
    if (s.first || goesOn(para.trim(), s.colon) || continuesList(para, s.colon)) {
      reasoning += `${para.trim()}\n\n`;
      s = { mode: "self", held: "", first: false, colon: /:\s*$/.test(para) };
      rest = after;
      if (!rest) break;
      continue;
    }
    s = { mode: "answer" };
    rest = all.replace(/^\s+/, "");
  }
  return { state: s, text, reasoning };
}

/** A list under a paragraph that ended with ":" ("…a polished Snake game with:" then its items). */
const continuesList = (para: string, colon: boolean) =>
  colon &&
  para
    .trim()
    .split("\n")
    .every((l) => !l.trim() || LIST_ITEM.test(l.trim()));

/**
 * The end of the reply: what is still held. A last paragraph of self-talk is the plan before a tool call
 * (`toolCalls`); without one it is the answer the planning led to, so a reply is never left empty.
 */
export function endText(state: SplitState, toolCalls: boolean): { text: string; reasoning: string } {
  if (state.mode === "tag") return { text: "", reasoning: state.held };
  if (state.mode === "start") return { text: state.trim ? state.held.trimStart() : state.held, reasoning: "" };
  if (state.mode === "answer") return { text: "", reasoning: "" };
  const last = state.held.trim();
  if (!last) return { text: "", reasoning: "" };
  const planning = state.first || goesOn(last, state.colon) || continuesList(last, state.colon) || /:\s*$/.test(last);
  return toolCalls && planning ? { text: "", reasoning: last } : { text: last, reasoning: "" };
}
