/**
 * Memory across chats (docs/product/memory.md): facts about the user, kept in this browser and given to the model.
 *
 * The lifecycle, as in current assistant products:
 *  - **Write.** After a reply, a message that looks like it says something lasting (`MEMORY_HINT`)
 *    goes to `/api/memory` with the memories most related to it. The model answers with operations
 *    (`ADD`, `UPDATE n`, `DELETE n`), so a new fact can replace an old one ("I moved to Berlin")
 *    instead of piling up next to it. `applyMemoryOps` applies them with guards: pinned memories
 *    are never touched, forgetting needs the user to have asked, near-duplicates merge.
 *  - **Read.** Each reply gets the pinned and identity memories plus the ones that match the
 *    conversation (BM25, fused with embeddings when the embedding server runs), within a budget.
 *    Everything goes when it all fits.
 *  - **Forget.** Over `MAX_MEMORIES`, the least valuable unpinned memory goes: the model's own before
 *    yours, then the least used and longest unused.
 *  - **Recall chats.** A message that refers to an earlier chat (`CHAT_RECALL_HINT`) gets the most
 *    relevant passages from the saved history (`recallChats`).
 */

import { tokenize } from "@/lib/search/rank";
import { anyPhrase } from "@/lib/text-languages";
import type { Conversation, Memory, MemoryCategory, MemoryChange } from "@/types/chat";

export const MAX_MEMORIES = 200;
/** Memories the model sees when deciding what to change (the ones most related to the message). */
export const KNOWN_FOR_WRITE = 30;
const MAX_TEXT = 300;

/** In the order Settings → Memory lists them (their names are `settings.memory.categoryName`). */
export const MEMORY_CATEGORIES: { id: MemoryCategory }[] = [{ id: "identity" }, { id: "preference" }, { id: "work" }, { id: "project" }, { id: "relationship" }, { id: "other" }];
const CATEGORY_IDS = new Set<string>(MEMORY_CATEGORIES.map((c) => c.id));

/**
 * Messages that may hold something worth remembering, changing or forgetting (the user talking
 * about themselves or asking to be remembered). Only these trigger the extra model call.
 */
export const MEMORY_HINT = anyPhrase({
  en: "remember|don't forget|forget|my name|call me|years old|no longer|not anymore|any ?more|from now on|i'm from|i am from|i (?:always|never|usually)|i(?:'m| am) (?:a|an|vegan|vegetarian|allergic|married|single|pregnant|retired|learning|studying|working|building|writing|training|based|moving)\\b|i(?:'ve| have)? ?(?:just |recently |finally |now |also |actually |still )?(?:moved|got|adopted|started|quit|left|joined|married|bought|became|graduated|retired|switched|work|live|study|prefer|like|love|hate|don't like|can't|use|speak|have (?:a|an|two|three|four|kids|children)|was born)\\b|my (?:wife|husband|partner|boyfriend|girlfriend|son|daughter|kids?|children|mom|mother|dad|father|brother|sister|dog|cat|pet|job|company|boss|team|birthday|favorite|favourite|goal|project|startup|thesis|diet|allergy|pronouns|name)",
  es: "recuerda|no olvides|olvida(lo)?|me llamo|mi nombre|llámame|tengo \\d+ años|ya no|a partir de ahora|soy de|vivo en|trabajo (en|como|de)|soy (vegan[oa]|vegetarian[oa]|alérgic[oa]|casad[oa]|solter[oa])|prefiero|me (gusta|encanta)|odio|no me gusta|mi (esposa|esposo|marido|mujer|pareja|novi[oa]|hij[oa]|madre|padre|herman[oa]|perro|gato|trabajo|empresa|jefe|cumpleaños|proyecto)|mis hijos",
  pt: "lembre(-se)?|não esqueça|esqueça|esquece|meu nome|me chame|me chamo|tenho \\d+ anos|não mais|a partir de agora|sou d[eoa]|moro em|trabalho (em|como|de)|sou (vegan[oa]|vegetarian[oa]|alérgic[oa]|casad[oa]|solteir[oa])|prefiro|eu (gosto|adoro|odeio)|não gosto|minha (esposa|mulher|namorada|filha|mãe|irmã|empresa)|meu (marido|namorado|filho|pai|irmão|cachorro|gato|trabalho|chefe|aniversário|projeto)|meus filhos",
  fr: "souviens-toi|rappelle-toi|n'oublie pas|oublie|ne\\s\\p{L}+\\splus|je m'appelle|mon nom|appelle-moi|j'ai \\d+ ans|plus maintenant|à partir de maintenant|désormais|je viens de|j'habite|je vis à|je travaille|je suis (végan|végétarien|allergique|marié|célibataire)\\p{L}*|je préfère|j'aime|j'adore|je déteste|ma (femme|copine|fille|mère|sœur|soeur|entreprise)|mon (mari|copain|fils|père|frère|chien|chat|travail|patron|anniversaire|projet)|mes enfants",
  de: "merk dir|vergiss|ich heiße|mein name|nenn mich|ich bin \\d+( jahre alt)?|nicht mehr|ab jetzt|von nun an|ich komme aus|ich wohne|ich lebe in|ich arbeite|ich bin (veganer(in)?|vegetarier(in)?|allergisch|verheiratet|single)|ich (mag|liebe|hasse)|ich bevorzuge|meine (frau|freundin|tochter|mutter|schwester|firma|partnerin|kinder)|mein (mann|freund|sohn|vater|bruder|hund|chef|geburtstag|projekt|job)",
  it: "ricorda(ti)?|non dimenticare|dimentica|mi chiamo|il mio nome|chiamami|ho \\d+ anni|non più|d'ora in poi|da ora in poi|sono di|vivo a|abito a|lavoro (a|come|in)|sono (vegan[oa]|vegetarian[oa]|allergic[oa]|sposat[oa]|single)|preferisco|mi piace|adoro|odio|non mi piace|mia (moglie|ragazza|figlia|madre|sorella|azienda)|mio (marito|ragazzo|figlio|padre|fratello|cane|gatto|lavoro|capo|compleanno|progetto)|i miei figli",
});

/** The user asked the model to forget, or said something is no longer true: only then may the model delete a memory. */
export const FORGET_HINT = anyPhrase({
  en: "forget|delete|remove|erase|don't remember|stop remembering|no longer|not anymore|(?:not|never|\\w+n't)\\b.{0,40}\\bany ?more|isn't true|is wrong|was wrong|that's wrong|not true|never mind|scratch that|i quit|i left|we broke up|divorced|passed away|died",
  es: "olvida(lo)?|borra|elimina|ya no|no es verdad|no es cierto|está mal|eso está mal|no importa|déjalo|me divorcié|falleció|murió|lo dejé|renuncié",
  pt: "esqueça|esquece|apague|remova|não mais|já não|não é verdade|está errado|deixa pra lá|me divorciei|faleceu|morreu|pedi demissão|terminamos",
  fr: "oublie|supprime|efface|plus maintenant|ne\\s\\p{L}+\\s(plus|jamais)|ce n'est pas vrai|c'est faux|laisse tomber|peu importe|divorcé(e)?|décédé(e)?|est mort(e)?|j'ai démissionné|on a rompu",
  de: "vergiss|lösche|entferne|nicht mehr|stimmt nicht|ist falsch|egal|geschieden|gestorben|verstorben|ich habe gekündigt|wir haben uns getrennt",
  it: "dimentica|cancella|elimina|rimuovi|non più|non è vero|è sbagliato|lascia perdere|non importa|divorziat[oa]|è mort[oa]|ho lasciato il lavoro|ci siamo lasciati",
});

/** Messages that refer to an earlier chat; these get passages from the saved history. */
export const CHAT_RECALL_HINT = anyPhrase({
  en: "last time|the other day|earlier (?:chat|conversation)|(?:previous|past|another|other|old|last) (?:chat|conversation|session)s?|we (?:talked|spoke|discussed|chatted|went over|worked on)|you (?:told|said to|gave|showed|suggested|recommended|helped) me|you (?:said|mentioned|wrote)\\b.{0,20}\\b(?:before|earlier|yesterday|last)|remember when|do you remember|as (?:we|i) (?:discussed|mentioned|said)|like (?:we|i) (?:discussed|said|talked about)|where (?:we|did we) leave off|pick up where|continue (?:our|the|where)|yesterday|last (?:week|month|night)",
  es: "la última vez|el otro día|(otro|otra|el anterior|la anterior) (chat|conversación)|(hablamos|conversamos) (de|sobre)|me (dijiste|recomendaste|sugeriste)|te acuerdas|recuerdas cuando|como (dijimos|hablamos)|donde lo dejamos|ayer|la semana pasada|el mes pasado",
  pt: "da última vez|outro dia|(outra|última) conversa|conversa anterior|(falamos|conversamos) (sobre|de)|você (me disse|recomendou|sugeriu)|lembra quando|você lembra|como (falamos|combinamos)|onde paramos|ontem|semana passada|mês passado",
  fr: "la dernière fois|l'autre jour|(une )?autre (conversation|discussion)|conversation précédente|on a parlé|nous avons parlé|tu m'as (dit|conseillé|recommandé)|tu te souviens|souviens-toi quand|comme on a dit|où on s'est arrêtés?|hier|la semaine dernière|le mois dernier",
  de: "letztes mal|neulich|(im )?(letzten|vorherigen|anderen) (chat|gespräch)|wir haben (über|darüber) (gesprochen|geredet)|du hast mir (gesagt|empfohlen|gezeigt)|erinnerst du dich|weißt du noch|wie besprochen|wo wir aufgehört haben|gestern|letzte woche|letzten monat",
  it: "l'ultima volta|l'altro giorno|(un'altra|altra) (chat|conversazione)|conversazione precedente|abbiamo parlato|mi hai (detto|consigliato|suggerito)|ti ricordi|ricordi quando|come (abbiamo detto|dicevamo)|dove eravamo rimasti|ieri|la settimana scorsa|il mese scorso",
});

// ---------------------------------------------------------------------------------------------
// Storage

/** Fills the fields memories saved by older versions don't have. */
export function normalizeMemories(list: unknown): Memory[] {
  if (!Array.isArray(list)) return [];
  return list
    .filter((m): m is Memory => !!m && typeof m === "object" && typeof m.id === "string" && typeof m.text === "string")
    .map((m) => ({
      ...m,
      createdAt: m.createdAt || 0,
      category: m.category && CATEGORY_IDS.has(m.category) ? m.category : guessCategory(m.text),
      source: m.source ?? "auto",
    }));
}

/** A rough category when the model didn't give one (and for memories from before categories). */
// What each category's facts mention, in each language the rules cover (lib/text-languages.ts); checked in this order.
const CATEGORY_WORDS: [MemoryCategory, RegExp][] = [
  [
    "identity",
    anyPhrase({
      en: "name|called|years old|age|born|pronouns|lives? in|from|nationality|speaks?|native",
      es: "nombre|se llama|me llamo|años|edad|naci(ó|do|da)|vive en|nacionalidad|habla",
      pt: "nome|se chama|me chamo|anos de idade|idade|nasceu|mora em|nacionalidade|fala",
      fr: "nom|s'appelle|ans|âge|né(e)?|habite|nationalité|parle",
      de: "name|heißt|jahre alt|alter|geboren|wohnt in|lebt in|staatsangehörigkeit|spricht",
      it: "nome|si chiama|anni|età|nat[oa]|vive a|abita a|nazionalità|parla",
    }),
  ],
  [
    "relationship",
    anyPhrase({
      en: "wife|husband|partner|boyfriend|girlfriend|son|daughter|kids?|children|mother|father|mom|dad|brother|sister|friend|dog|cat|pet",
      es: "esposa|esposo|marido|mujer|pareja|novi[oa]|hij[oa]s?|madre|padre|mamá|papá|herman[oa]|amig[oa]|perro|gato|mascota",
      pt: "esposa|marido|mulher|namorad[oa]|filh[oa]s?|mãe|pai|irmã|irmão|amig[oa]|cachorro|gato|animal de estimação",
      fr: "femme|mari|copain|copine|fils|fille|enfants?|mère|père|maman|papa|frère|sœur|soeur|ami(e)?|chien|chat",
      de: "frau|mann|partner(in)?|freund(in)?|sohn|tochter|kinder?|mutter|vater|mama|papa|bruder|schwester|hund|katze|haustier",
      it: "moglie|marito|ragazz[oa]|figli[oa]?|madre|padre|mamma|papà|fratello|sorella|amic[oa]|cane|gatto",
    }),
  ],
  [
    "work",
    anyPhrase({
      en: "works?|job|employ|company|engineer|developer|nurse|teacher|doctor|student|studies|studying|university|school|career|boss|team",
      es: "trabaja|trabajo|empleo|empresa|ingenier[oa]|desarrollador(a)?|enfermer[oa]|profesor(a)?|médic[oa]|estudiante|estudia|universidad|escuela|carrera|jefe",
      pt: "trabalha|trabalho|emprego|empresa|engenheir[oa]|desenvolvedor(a)?|enfermeir[oa]|professor(a)?|médic[oa]|estudante|estuda|universidade|escola|carreira|chefe",
      fr: "travaille|travail|emploi|entreprise|ingénieur(e)?|développeur|développeuse|infirmier|infirmière|professeur(e)?|médecin|étudiant(e)?|étudie|université|école|carrière|patron",
      de: "arbeitet|arbeit|job|firma|unternehmen|ingenieur(in)?|entwickler(in)?|pfleger(in)?|lehrer(in)?|arzt|ärztin|student(in)?|studiert|universität|schule|karriere|chef(in)?",
      it: "lavora|lavoro|impiego|azienda|ingegnere|sviluppatore|sviluppatrice|infermier[ea]|insegnante|medico|studente|studentessa|studia|università|scuola|carriera|capo",
    }),
  ],
  [
    "project",
    anyPhrase({
      en: "project|building|goal|plans?|learning|training for|writing a|startup|thesis|wants? to",
      es: "proyecto|objetivo|meta|planea|aprendiendo|entrenando para|escribiendo|tesis|quiere",
      pt: "projeto|objetivo|meta|planeja|aprendendo|treinando para|escrevendo|tese|quer",
      fr: "projet|objectif|but|prévoit|apprend|s'entraîne pour|écrit|thèse|veut",
      de: "projekt|ziel|plant|lernt|trainiert für|schreibt|abschlussarbeit|doktorarbeit|möchte|will",
      it: "progetto|obiettivo|pianifica|sta imparando|si allena per|sta scrivendo|tesi|vuole",
    }),
  ],
  [
    "preference",
    anyPhrase({
      en: "prefers?|likes?|loves?|hates?|dislikes?|favou?rite|enjoys?|wants answers|vegan|vegetarian|allergic|avoid",
      es: "prefiere|le gusta|le encanta|odia|no le gusta|favorit[oa]|vegan[oa]|vegetarian[oa]|alérgic[oa]|evita",
      pt: "prefere|gosta|adora|odeia|não gosta|favorit[oa]|vegan[oa]|vegetarian[oa]|alérgic[oa]|evita",
      fr: "préfère|aime|adore|déteste|favori(te)?|préféré(e)?|végan(e)?|végétarien(ne)?|allergique|évite",
      de: "bevorzugt|mag|liebt|hasst|lieblings\\p{L}*|veganer(in)?|vegan|vegetarier(in)?|allergisch|vermeidet",
      it: "preferisce|gli piace|le piace|ama|odia|preferit[oa]|vegan[oa]|vegetarian[oa]|allergic[oa]|evita",
    }),
  ],
];

export function guessCategory(text: string): MemoryCategory {
  return CATEGORY_WORDS.find(([, words]) => words.test(text))?.[0] ?? "other";
}

const clean = (s: string) => s.replace(/\s+/g, " ").trim().slice(0, MAX_TEXT);

/** Word overlap (Jaccard) of two facts; 1 = same words. */
export function similarity(a: string, b: string): number {
  const x = new Set(tokenize(a));
  const y = new Set(tokenize(b));
  if (!x.size || !y.size) return a.trim().toLowerCase() === b.trim().toLowerCase() ? 1 : 0;
  let both = 0;
  for (const t of x) if (y.has(t)) both++;
  return both / (x.size + y.size - both);
}
export const DUPLICATE = 0.75;

/** How much a memory is worth keeping when there are too many: yours over the model's, used and recent over idle. */
export function retention(m: Memory, now: number): number {
  const idleDays = (now - (m.lastUsedAt ?? m.updatedAt ?? m.createdAt)) / 86_400_000;
  return (
    (m.source === "manual" ? 5 : 0) +
    (m.category === "identity" ? 2 : 0) +
    Math.log1p(m.uses ?? 0) -
    Math.log1p(Math.max(0, idleDays)) * 0.5
  );
}

/** Keeps at most `max` memories: pinned ones always, then the highest `retention`. Order is kept. */
export function pruneMemories(list: Memory[], max = MAX_MEMORIES, now = Date.now()): Memory[] {
  if (list.length <= max) return list;
  const pinned = list.filter((m) => m.pinned);
  const keep = new Set([
    ...pinned.map((m) => m.id),
    ...list
      .filter((m) => !m.pinned)
      .sort((a, b) => retention(b, now) - retention(a, now))
      .slice(0, Math.max(0, max - pinned.length))
      .map((m) => m.id),
  ]);
  return list.filter((m) => keep.has(m.id));
}

/** Notes that these memories were given to the model for a reply (feeds `retention`). */
export function markUsed(list: Memory[], ids: Set<string>, now = Date.now()): Memory[] {
  if (!ids.size) return list;
  return list.map((m) => (ids.has(m.id) ? { ...m, lastUsedAt: now, uses: (m.uses ?? 0) + 1 } : m));
}

// ---------------------------------------------------------------------------------------------
// Ranking

/** Okapi BM25 (k1 = 1.5, b = 0.75) of each short document against the query; no passage splitting. */
export function bm25(docs: string[], query: string): number[] {
  const q = [...new Set(tokenize(query))];
  const toks = docs.map(tokenize);
  if (!q.length || !toks.length) return docs.map(() => 0);
  const avg = toks.reduce((n, t) => n + t.length, 0) / toks.length || 1;
  const df = new Map<string, number>();
  for (const t of toks) for (const term of new Set(t)) df.set(term, (df.get(term) ?? 0) + 1);
  const N = toks.length;
  return toks.map((t) => {
    const tf = new Map<string, number>();
    for (const term of t) tf.set(term, (tf.get(term) ?? 0) + 1);
    let score = 0;
    for (const term of q) {
      const f = tf.get(term) ?? 0;
      if (!f) continue;
      const n = df.get(term) ?? 0;
      score += (Math.log(1 + (N - n + 0.5) / (n + 0.5)) * f * 2.5) / (f + 1.5 * (0.25 + (0.75 * t.length) / avg));
    }
    return score;
  });
}

/** Memories that apply in a chat: every global one, plus the chat's project's own. */
export const memoriesFor = (list: Memory[], projectId?: string) => list.filter((m) => !m.projectId || m.projectId === projectId);

/** Similarity above which an embedding match counts on its own (Qwen3-Embedding cosine). */
const DENSE_MATCH = 0.45;

/**
 * The memories to give the model for this reply, within `budget` characters: pinned and identity
 * memories first, then the best matches for `query` (BM25, plus `dense` similarity when given,
 * one score per memory of `list`, fused by reciprocal rank). When everything fits, everything goes.
 */
export function selectMemories(list: Memory[], query: string, budget: number, dense?: number[] | null): Memory[] {
  const size = (m: Memory) => m.text.length + 3;
  if (list.reduce((n, m) => n + size(m), 0) <= budget) return list;
  const sparse = bm25(
    list.map((m) => m.text),
    query,
  );
  const rank = (scores: number[]) => {
    const r = new Array<number>(scores.length);
    scores
      .map((_, i) => i)
      .sort((a, b) => scores[b] - scores[a])
      .forEach((i, n) => (r[i] = n));
    return r;
  };
  const rs = rank(sparse);
  const rd = dense ? rank(dense) : null;
  const score = list.map(
    (_, i) =>
      (sparse[i] > 0 ? 1 / (61 + rs[i]) : 0) + (rd && dense && dense[i] >= DENSE_MATCH ? 1 / (61 + rd[i]) : 0),
  );
  const order = list
    .map((m, i) => ({ m, i, core: m.pinned ? 2 : m.category === "identity" ? 1 : 0 }))
    .sort((a, b) => b.core - a.core || score[b.i] - score[a.i] || retention(b.m, Date.now()) - retention(a.m, Date.now()));
  const chosen = new Set<string>();
  let used = 0;
  for (const { m, i, core } of order) {
    if (!core && score[i] <= 0) break;
    if (used + size(m) > budget) continue;
    chosen.add(m.id);
    used += size(m);
  }
  return list.filter((m) => chosen.has(m.id));
}

/**
 * The system-prompt block that gives the model its memories, and `name`, the signed-in account's name, first (a
 * memory of the name they want to be called wins over it).
 */
export function memoryBlock(memories: Memory[], name = ""): string {
  const own = name.replace(/\s+/g, " ").trim().slice(0, 80);
  const lines = [
    // Worded like a memory: "The name on their NeuralGTR account is ..." read as not from a conversation, and
    // Qwen4 then said it had no record of the name, or saved it again with remember.
    ...(own ? [`- The user's name is ${own} (the name on their account; if a memory below says what they like to be called, use that).`] : []),
    ...memories.map((m) => `- ${m.text}`),
  ];
  if (!lines.length) return "";
  return `What you know about the user from earlier conversations (use it when relevant, don't list it unprompted, and if the user says something that contradicts it, believe the user):\n${lines.join("\n")}`;
}

// ---------------------------------------------------------------------------------------------
// Writing: the model proposes operations, the app applies them

export type MemoryOp =
  | { op: "add"; text: string; category: MemoryCategory }
  | { op: "update"; n: number; text: string; category?: MemoryCategory }
  /** `text`: the memory the model meant to delete, used to find it when `n` points at the wrong one. */
  | { op: "delete"; n: number; text?: string };

/** The memories the model is shown when deciding what to change: the ones most related to the message. */
export function knownForWrite(list: Memory[], message: string, max = KNOWN_FOR_WRITE): Memory[] {
  if (list.length <= max) return list;
  const scores = bm25(
    list.map((m) => m.text),
    message,
  );
  return list
    .map((m, i) => ({ m, s: scores[i] + (m.category === "identity" ? 0.5 : 0) }))
    .sort((a, b) => b.s - a.s)
    .slice(0, max)
    .map((x) => x.m);
}

/**
 * Structured output for the memory call (OpenAI `response_format`): llama-server turns it into a
 * grammar, so even a model that drifts into long lists answers with at most four changes.
 */
export const MEMORY_SCHEMA = {
  type: "object",
  properties: {
    changes: {
      type: "array",
      maxItems: 4,
      items: {
        type: "object",
        properties: {
          op: { enum: ["add", "update", "delete"] },
          n: { type: "integer" },
          category: { enum: MEMORY_CATEGORIES.map((c) => c.id) },
          fact: { type: "string", maxLength: 200 },
        },
        required: ["op", "n", "category", "fact"],
      },
    },
  },
  required: ["changes"],
} as const;

/** `today` (YYYY-MM-DD) lets the model turn "last month" into a date, so the fact doesn't go stale. */
export function memoryPrompt(message: string, known: string[], reply = "", today = ""): string {
  return `You keep a memory of lasting facts about a user for future conversations. Given the known memories and the user's latest message, list the changes to make.

Worth remembering: name, age, location, languages, job or studies, family and pets, preferences (including how they want answers), ongoing projects and goals, and anything they ask you to remember. Not worth remembering: questions, one-off requests, passing moods, facts about other things, anything already known, and anything the user did not say.

Example: known memories "1. The user lives in Madrid."; message "We moved to Lisbon. My daughter Ana is 6. Any restaurant tips?" -> {"changes": [{"op": "update", "n": 1, "category": "identity", "fact": "The user lives in Lisbon."}, {"op": "add", "n": 0, "category": "relationship", "fact": "The user has a 6-year-old daughter named Ana."}]}

Each change: "op" is "add" (a new fact; n is 0), "update" (known memory "n" changed or got more detail: write the whole new fact) or "delete" (only if the user asks to forget memory "n" or says it is no longer true; fact is that memory). "category" is identity, preference, work, project, relationship or other. Facts are short, third person ("The user ..."), in the user's language. Nothing to change: {"changes": []}.
${today ? `Today is ${today}: write times as dates, not relative to today ("moved to Lisbon last month" -> "The user moved to Lisbon in ${monthBefore(today)}.").\n` : ""}
Known memories:
${known.length ? known.map((k, i) => `${i + 1}. ${k}`).join("\n") : "(none)"}
${reply ? `\nYour reply to the message (context only; never remember your own words): """${reply.slice(0, 600)}"""\n` : ""}
User's message: """${message.slice(0, 2000)}"""

Answer with the JSON only.`;
}

/** The month before a YYYY-MM-DD date, as YYYY-MM (the prompt's example). */
function monthBefore(day: string): string {
  const [y, m] = day.split("-").map(Number);
  return m > 1 ? `${y}-${String(m - 1).padStart(2, "0")}` : `${y - 1}-12`;
}

const asCategory = (c: unknown, fact: string): MemoryCategory =>
  typeof c === "string" && CATEGORY_IDS.has(c.toLowerCase()) ? (c.toLowerCase() as MemoryCategory) : guessCategory(fact);

/**
 * Operations from the model's answer: the JSON of `MEMORY_SCHEMA`, or (servers without structured
 * output) lines like `ADD work: ...`, `UPDATE 2: ...`, `DELETE 3`, or bare "- The user ..." facts.
 */
export function parseMemoryOps(output: string, knownCount: number): MemoryOp[] {
  const text = output.replace(/<think>[\s\S]*?<\/think>/g, "").trim();
  const inRange = (n: unknown): n is number => Number.isInteger(n) && (n as number) >= 1 && (n as number) <= knownCount;
  const json = text.match(/\{[\s\S]*\}/);
  if (json) {
    try {
      const parsed = JSON.parse(json[0]) as { changes?: unknown };
      if (Array.isArray(parsed.changes)) {
        const ops: MemoryOp[] = [];
        for (const c of parsed.changes as Record<string, unknown>[]) {
          if (!c || typeof c !== "object") continue;
          const fact = typeof c.fact === "string" ? clean(c.fact) : "";
          const n = Number(c.n);
          if (c.op === "add" && fact.length >= 6) ops.push({ op: "add", text: fact, category: asCategory(c.category, fact) });
          else if (c.op === "update" && inRange(n) && fact.length >= 6)
            ops.push({ op: "update", n, text: fact, category: asCategory(c.category, fact) });
          else if (c.op === "delete" && inRange(n)) ops.push({ op: "delete", n, ...(fact ? { text: fact } : {}) });
        }
        return ops.slice(0, 8);
      }
    } catch {
      // Not JSON after all: read it as lines.
    }
  }
  const ops: MemoryOp[] = [];
  for (const raw of text.split("\n")) {
    const line = raw.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, "").trim();
    if (!line) continue;
    let m = line.match(/^ADD\s*(?:\[?\s*([a-z]+)\s*\]?)?\s*[:-]\s*(.+)$/i);
    if (m) {
      const fact = clean(m[2]);
      if (fact.length >= 6) ops.push({ op: "add", text: fact, category: asCategory(m[1], fact) });
      continue;
    }
    m = line.match(/^UPDATE\s*#?(\d+)\s*[:-]\s*(.+)$/i);
    if (m) {
      const n = Number(m[1]);
      if (inRange(n) && clean(m[2]).length >= 6) ops.push({ op: "update", n, text: clean(m[2]) });
      continue;
    }
    m = line.match(/^(?:DELETE|FORGET|REMOVE)\s*#?(\d+)\b/i);
    if (m) {
      const n = Number(m[1]);
      if (inRange(n)) ops.push({ op: "delete", n });
      continue;
    }
    if (/^NONE\b/i.test(line)) continue;
    // A bare fact line from a model that ignored the format.
    if (/^[-*•]\s+/.test(raw.trim()) && /\b(user|they|their)\b/i.test(line) && line.length >= 6) {
      const fact = clean(line);
      ops.push({ op: "add", text: fact, category: guessCategory(fact) });
    }
  }
  return ops.slice(0, 8);
}

/** Words that say nothing about which fact it is ("The user now has ..."). */
const FILLER = new Set(
  "user users user's they their them he she his her now also currently new still really very just named called am are been being has had having likes like".split(" "),
);
const contentWords = (s: string) => tokenize(s).filter((t) => !FILLER.has(t));
/** Same word, allowing endings and small typos: "live"/"lives"/"living", "Miso"/"Misso". */
const sameWord = (a: string, b: string) =>
  a === b ||
  (a.length >= 4 && b.length >= 4 && (a.slice(0, 4) === b.slice(0, 4) || oneEditApart(a, b))) ||
  (a.length >= 4 && b.startsWith(a)) ||
  (b.length >= 4 && a.startsWith(b));

/** At most one letter added, removed or changed. */
function oneEditApart(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  const rest = (x: string, y: string) => x.slice(i + (x.length >= y.length ? 1 : 0)) === y.slice(i + (y.length >= x.length ? 1 : 0));
  return rest(a, b);
}

/** Names in a fact spelled as the user wrote them (a model wrote "Misso" for the user's "Miso"). */
export function respell(fact: string, said: string): string {
  const words: string[] = said.match(/\p{Lu}[\p{L}'-]{2,}/gu) ?? [];
  return fact.replace(/\p{Lu}[\p{L}'-]{2,}/gu, (w) => {
    if (words.includes(w)) return w;
    return words.find((s) => oneEditApart(s.toLowerCase(), w.toLowerCase())) ?? w;
  });
}

/** Share of the fact's content words found in `source` (1 when the fact has none). */
export function support(fact: string, source: string): number {
  const words = contentWords(fact);
  if (!words.length) return 1;
  const have = contentWords(source);
  return words.filter((w) => have.some((h) => sameWord(w, h))).length / words.length;
}
/** Two facts are about the same thing when they share a content word ("lives in Paris" / "lives in Berlin"). */
const related = (a: string, b: string) => support(a, b) > 0 && contentWords(a).length > 0;

/**
 * Applies the model's operations to the memory list. `known` is the numbered list the model saw and `said`
 * the user's message. The guards keep a weak or confused model from damaging the memory:
 *  - a new or updated fact must come from what the user said: more than half of its content words
 *    appear in the message (or, for an update, in the memory it replaces);
 *  - an update aimed at an unrelated memory goes to the related one, or becomes an addition;
 *  - forgetting needs `allowForget` (the user asked, or said something stopped being true) and a
 *    message that mentions the memory; a delete the model names by text goes to the memory that text
 *    matches; a refused delete paired with a related addition is an update ("moved to Berlin");
 *  - pinned memories are never changed; an addition that nearly repeats a memory merges into it;
 *  - a project fact said in a project chat is kept for that project only.
 */
export function applyMemoryOps(
  list: Memory[],
  ops: MemoryOp[],
  known: Memory[],
  opts: { said: string; allowForget: boolean; projectId?: string; now?: number; newId: () => string },
): { memories: Memory[]; changes: MemoryChange[] } {
  const now = opts.now ?? Date.now();
  let out = [...list];
  const changes: MemoryChange[] = [];
  const touched = new Set<string>();
  // A date the model worked out from "last month" (memoryPrompt: 2026-11, or "November 2026") isn't in the message,
  // and isn't made up: its numbers don't count against the fact.
  const grounded = (fact: string, extra = "") =>
    support(fact.replace(/\b(?:\d{4}-\d{2}(?:-\d{2})?|(?:19|20)\d{2})\b/g, " "), `${opts.said}\n${extra}`) > 0.5;
  const replace = (id: string, raw: string, category?: MemoryCategory) => {
    const text = respell(raw, opts.said);
    const old = out.find((m) => m.id === id);
    if (!old || old.pinned || touched.has(id) || old.text === text) return false;
    touched.add(id);
    out = out.map((m) => (m.id === id ? { ...m, text, updatedAt: now, source: "auto" as const, ...(category ? { category } : {}) } : m));
    changes.push({ kind: "updated", text });
    return true;
  };
  const add = (raw: string, category: MemoryCategory) => {
    const text = respell(raw, opts.said);
    if (!grounded(text)) return;
    const scope = category === "project" && opts.projectId ? opts.projectId : undefined;
    const twin = out.find((m) => (m.projectId ?? undefined) === scope && similarity(m.text, text) >= DUPLICATE);
    if (twin) {
      // Same fact again: keep the longer wording (more detail), unless it is yours or pinned.
      if (text.length > twin.text.length && twin.source !== "manual") replace(twin.id, text);
      return;
    }
    const m: Memory = { id: opts.newId(), text, category, source: "auto", createdAt: now, updatedAt: now, ...(scope ? { projectId: scope } : {}) };
    out.push(m);
    touched.add(m.id);
    changes.push({ kind: "added", text });
  };
  // Deletes the model got wrong but that pair with an addition become updates; find those first.
  const pending = ops.filter((o): o is Extract<MemoryOp, { op: "add" }> => o.op === "add");
  const used = new Set<MemoryOp>();
  for (const op of ops) {
    if (used.has(op)) continue;
    if (op.op === "update") {
      let target: Memory | undefined = known[op.n - 1];
      if (!related(op.text, target.text)) target = known.find((k) => related(op.text, k.text));
      if (!target) add(op.text, op.category ?? guessCategory(op.text));
      else if (grounded(op.text, target.text)) replace(target.id, op.text, op.category);
    } else if (op.op === "delete") {
      let target = known[op.n - 1];
      if (op.text) {
        const best = known.reduce((a, b) => (similarity(op.text!, b.text) > similarity(op.text!, a.text) ? b : a), target);
        if (similarity(op.text, best.text) >= 0.5) target = best;
      }
      if (!out.some((m) => m.id === target.id) || target.pinned || touched.has(target.id)) continue;
      if (opts.allowForget && support(target.text, opts.said) > 0) {
        touched.add(target.id);
        out = out.filter((m) => m.id !== target.id);
        changes.push({ kind: "forgot", text: target.text });
        continue;
      }
      const successor = pending.find((a) => !used.has(a) && related(a.text, target.text) && grounded(a.text, target.text));
      if (successor) {
        used.add(successor);
        replace(target.id, successor.text, successor.category);
      }
    } else {
      add(op.text, op.category);
    }
  }
  return { memories: pruneMemories(out, MAX_MEMORIES, now), changes };
}

// ---------------------------------------------------------------------------------------------
// Recalling earlier chats

export interface ChatRecall {
  chatId: string;
  title: string;
  date: number;
  text: string;
}

const PASSAGE = 600;

/**
 * Passages from saved chats that best match `query` (BM25 over message windows: each message
 * with the one after it, so a question keeps its answer), at most one per chat, within `budget`
 * characters. Private and shared chats and `excludeId` (the chat being answered) are skipped.
 */
export function recallChats(conversations: Conversation[], query: string, budget: number, excludeId?: string): ChatRecall[] {
  const windows: { conv: Conversation; text: string; date: number }[] = [];
  for (const conv of conversations) {
    if (conv.id === excludeId || conv.private || conv.shared) continue;
    const msgs = conv.messages.filter((m) => (m.role === "user" || m.role === "assistant") && !m.codeRun && m.content.trim());
    const line = (x: (typeof msgs)[number]) => `${x.role === "user" ? "User" : "Assistant"}: ${x.content.replace(/\s+/g, " ")}`;
    msgs.forEach((m, i) => {
      const next = msgs[i + 1];
      const text = [line(m).slice(0, PASSAGE / 2), next ? line(next).slice(0, PASSAGE) : ""].filter(Boolean).join("\n");
      windows.push({ conv, text, date: m.createdAt ?? conv.updatedAt });
    });
  }
  if (!windows.length) return [];
  // The recall phrases themselves ("last time we talked about") say nothing about the topic.
  const topic = query.replace(CHAT_RECALL_HINT, " ").replace(/\b(remember|chat|conversation|talked|discussed)\b/gi, " ");
  const scores = bm25(
    windows.map((w) => w.text),
    topic,
  );
  const best = new Map<string, number>();
  scores.forEach((s, i) => {
    if (s <= 0) return;
    const id = windows[i].conv.id;
    if (best.get(id) === undefined || s > scores[best.get(id)!]) best.set(id, i);
  });
  const out: ChatRecall[] = [];
  let used = 0;
  for (const i of [...best.values()].sort((a, b) => scores[b] - scores[a])) {
    const w = windows[i];
    if (used + w.text.length > budget) continue;
    used += w.text.length;
    out.push({ chatId: w.conv.id, title: w.conv.title, date: w.date, text: w.text });
    if (out.length >= 3) break;
  }
  return out;
}

export function chatRecallBlock(recalled: ChatRecall[]): string {
  if (!recalled.length) return "";
  const day = (t: number) => new Date(t).toISOString().slice(0, 10);
  return `Passages from the user's earlier chats with you that may be what they are referring to (use them if they fit; if none does, say you can't find that conversation):\n\n${recalled
    .map((r) => `[Chat "${r.title.replace(/"/g, "'")}", ${day(r.date)}]\n${r.text}`)
    .join("\n\n")}`;
}
