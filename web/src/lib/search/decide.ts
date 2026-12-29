import { NOW_PREFIX, PLACE_PREFIX } from "@/lib/chat/context";
import { anyPhrase } from "@/lib/text-languages";

/**
 * Automatic search: decides per message whether GTR should search the web.
 * Clear cases are settled by rules (fast, no model call); the rest by the model.
 */

import { MAX_QUERIES, parseQueries } from "./prompt";

export type Decision = "search" | "skip" | "ask";

/** Things that change over time or need looking up, in each language the rules cover (lib/text-languages.ts). */
const NEEDS_WEB = anyPhrase({
  en: "latest|newest|recent(ly)?|today|tonight|yesterday|tomorrow|this (week|month|year|season)|right now|currently|current|nowadays|news|headlines?|price of|prices?|stock|exchange rate|weather|forecast|score|who won|winners?|results? of|election|released?|release date|upcoming|schedule|ceo|president|prime minister|chancellor|leader of|head of|owner of|owns|net worth|population|how old is|still alive|search (the web|online|for)|look (it|this|that) up|google it|sources?|links?",
  es: "últimas noticias|últim[oa]s? (versión|modelo|actualización)|reciente(s|mente)?|hoy|esta noche|ayer|esta semana|este (mes|año)|ahora mismo|actualmente|noticias|titulares|precios?|cotización|bolsa|tipo de cambio|clima|pronóstico|marcador|resultados? del?|quién ganó|ganador(es|a)?|elecciones|lanzamiento|fecha de (lanzamiento|estreno)|estreno|presidente|primer ministro|director ejecutivo|población|patrimonio|busca(r|lo)? en (internet|la web|google)|fuentes|enlaces",
  pt: "últimas notícias|últim[oa]s? (versão|modelo|atualização)|recente(s|mente)?|hoje|esta noite|ontem|esta semana|este (mês|ano)|agora mesmo|atualmente|notícias|manchetes|preços?|cotação|bolsa|taxa de câmbio|clima|previsão( do tempo)?|placar|resultados? d[oa]s?|quem ganhou|vencedor(es|a)?|eleições|lançamento|data de lançamento|estreia|presidente|primeiro-ministro|população|patrimônio|pesquis(e|ar) na (internet|web)|fontes",
  fr: "dernières (nouvelles|infos|actualités)|derni(er|ère) (version|modèle|mise à jour)|récent(e|es|s)?|récemment|aujourd'hui|ce soir|hier|cette (semaine|année)|ce mois-ci|en ce moment|actuellement|actualités?|infos|nouvelles|gros titres|prix|cours de (l'action|bourse)|bourse|taux de change|météo|prévisions?|qui a gagné|gagnant(e|s|es)?|élections?|date de sortie|est sorti(e)?|président(e)?|premier ministre|pdg|population|fortune|cherche(r)? sur (internet|le web|google)|sources|liens",
  de: "neueste[nrs]?|aktuelle[nrs]?|aktuell|kürzlich|heute|heute abend|gestern|diese woche|dieses jahr|diesen monat|gerade jetzt|derzeit|momentan|nachrichten|schlagzeilen|preise?|aktienkurs|börse|wechselkurs|wetter|wettervorhersage|vorhersage|spielstand|ergebnisse? (von|des|der)|wer hat gewonnen|gewinner(in)?|wahlen|wahlergebnis(se)?|veröffentlicht|erscheinungsdatum|präsident(in)?|premierminister(in)?|bundeskanzler(in)?|einwohner(zahl)?|bevölkerung|vermögen|such(e)? im (internet|netz|web)|quellen",
  it: "ultime notizie|ultim[oa] (versione|modello|aggiornamento)|recent[ei]|recentemente|oggi|stasera|ieri|questa settimana|quest'anno|questo mese|in questo momento|attualmente|notizie|prezz[oi]|quotazione|borsa|tasso di cambio|meteo|previsioni|punteggio|risultat[oi] d[ei]|chi ha vinto|vincitor[ei]|elezioni|data di uscita|presidente|primo ministro|amministratore delegato|popolazione|patrimonio|cerca(re)? (su internet|sul web|su google)|fonti",
});

/** Small talk and tasks the model does on its own. */
const NO_WEB = anyPhrase(
  {
    en: "hi|hey|hello|yo|thanks|thank you|ok(ay)?|cool|nice|great|lol|good (morning|night|evening)|bye|how are you|who are you|what('?s| is) your name",
    es: "hola|buenas|gracias|muchas gracias|vale|genial|adiós|buenos días|buenas (tardes|noches)|qué tal|cómo estás|quién eres",
    pt: "olá|oi|obrigad[oa]|valeu|beleza|tchau|bom dia|boa (tarde|noite)|tudo bem|como vai|quem é você",
    fr: "salut|bonjour|bonsoir|coucou|merci|d'accord|super|au revoir|ça va|comment ça va|qui es-tu",
    de: "hallo|servus|moin|danke|danke schön|super|tschüss|guten (morgen|tag|abend)|wie geht's|wie geht es dir|wer bist du",
    it: "ciao|salve|grazie|va bene|ottimo|arrivederci|buongiorno|buonasera|buonanotte|come stai|chi sei",
  },
  { at: "start" },
);
/**
 * Questions about GTR itself (its purpose, maker, abilities, model): its identity is in its
 * training, and search results about "purpose" or "AI models" would only pull it off topic.
 */
const SELF =
  /^(?:(?:hey|hi|so|ok(?:ay)?|and|but)[,!]?\s+)?(?:gtr[,!]?\s+)?(?:what(?:'?s| is| are) (?:your|ur) (?:purpose|goal|job|role|mission|name|model|version|context( window)?|limits?|limitations|capabilities|abilities|strengths|weaknesses|knowledge cutoff|training data)|why (?:were|was) (?:you|u) (?:made|created|built|trained)|what (?:are|r) (?:you|u)(?: for)?\??$|what (?:can|do) (?:you|u) (?:do|help with)|how (?:do|did) (?:you|u) (?:work|learn)|(?:who|what company) (?:made|created|built|trained|owns|develops) (?:you|u)|are (?:you|u) (?:an? |gtr|an ai|a bot|human|real|conscious|sentient|alive|chatgpt|neuralgtr)|tell me about (?:yourself|urself)|introduce yourself|describe yourself)/i;
/** About the user's own material (the canvas, their document or code), which the web can't answer. */
const OWN = /\b(canvas|(my|this|the attached) (document|doc|draft|essay|text|code|script|file|notes))\b/i;
const TASK =
  /^(write|rewrite|translate|summari[sz]e|fix|debug|refactor|explain this|implement|code|convert|format|proofread|calculate|solve|draft|compose|create|make|generate|brainstorm|outline|plan|design|rephrase|paraphrase|edit|improve|shorten|expand|list (some|a few|\d+)|give me (?:(?:some|a few|\d+|an?) )?(ideas?|examples?|tips|names|suggestions|exercises?|questions|practice|quiz|riddles?|jokes?))\b/i;
/** Talking, playing and learning with GTR: quizzes, games, lessons, stories, practice. */
const PLAY =
  /\b(quiz me|test me|ask me|drill me|let'?s (play|practice|chat|talk|do|learn|start)|play (a game|with me|20 questions)|teach me|help me (learn|practice|study|understand|memori[sz]e|with my homework)|practice (my|with me)|flash ?cards?|tell me (a|an|another)( (short|long|funny|scary|silly|bedtime|little|quick|good|new|true|kids'?))* (joke|story|stories|riddle|fun fact|poem|fairy tale)|role-?play|pretend|imagine|you are now|act as)\b/i;
/** School-style math and timeless subjects the model knows. */
const SCHOOL =
  /\b(multiplication|times tables?|addition|subtraction|division|fractions?|equations?|algebra|geometry|calculus|derivatives?|integrals?|grammar|vocabulary|spelling|conjugat\w*|periodic table|photosynthesis)\b|\d+\s*[x×*+\-/^]\s*\d+/i;

/** An explicit ask for the web, which wins even in a chat about the user's own files. */
const EXPLICIT_WEB = anyPhrase({
  en: "search (the web|online|the internet|for)|look (it|this|that|them) up|google (it|this|that)|on the (web|internet)|online|latest news",
  es: "busca(r|lo)? en (internet|la web|google)|en internet",
  pt: "pesquis(e|ar) na (internet|web)|na internet",
  fr: "cherche(r)? sur (internet|le web|google)|sur internet",
  de: "such(e)? im (internet|netz|web)|im internet",
  it: "cerca(re)? (su internet|sul web|su google)|su internet",
});
/**
 * About the conversation or its files: a correction ("that's not what the .txt says"), a
 * reference to an earlier reply or an attachment. The answer is in the chat, never on the web.
 */
const ABOUT_CHAT =
  /\b(that'?s (not|wrong|incorrect)|(you'?re|you are|that is|it'?s) (wrong|incorrect|making (it|this|that|things) up)|not what|you (just )?said|your (answer|reply|last (message|answer))|(the|this|that|my) (\.?txt|pdf|file|files|chat|chats|document|doc|attachment|zip|export|transcript|conversation)|attached|in (the|this|that) (file|chat|txt|pdf|zip)|above)\b|\.(txt|pdf|zip|csv|docx?)\b/i;

/**
 * Whether Auto must not search: the message is about the chat or its files, or the chat has
 * attached documents (`hasDocuments`) and the message doesn't ask for the web outright. A
 * question about the user's files is answered from them, as big chat apps do.
 */
export function skipForChat(typed: string, hasDocuments: boolean): boolean {
  if (EXPLICIT_WEB.test(typed)) return false;
  return hasDocuments || ABOUT_CHAT.test(typed);
}

/**
 * Whether a chat request offers the model the `web_search` tool (lib/tools/web-tools.ts). In Auto mode such a
 * model decides for itself by calling it, except where the rules are sure a message needs the web
 * (`leaveToModel`); a request without it (a model that can't call tools, or tools off for this reply) keeps the
 * search planner (docs/project/decisions.md, 2026-11-26).
 */
export function offersWebSearch(tools: unknown): boolean {
  return Array.isArray(tools) && tools.some((t) => (t as { function?: { name?: unknown } } | null)?.function?.name === "web_search");
}

/**
 * In Auto mode with the `web_search` tool offered: whether to leave searching to the model (no search before the
 * reply). Only messages the rules are sure need the web ("latest", a recent year, ...) still search first, because
 * many capable models answer those from memory instead of calling the tool; this holds for every model, ours,
 * hosted open ones and the user's own (docs/project/decisions.md, 2026-11-26).
 */
export function leaveToModel(tools: unknown, message: string, today: string): boolean {
  return offersWebSearch(tools) && autoDecision(message, today) !== "search";
}

/** "What's the date today?", "what time is it here", "where am I": answered from the user's own date and place. */
const ABOUT_NOW =
  /^(?!.*\b(in|at) (?!my\b)[a-z]).*\b(what('s| is)? (the |today's )?(date|day|time|year|month)|what day (is it|of the week)|which day|today's date|time is it|where am i|my (location|time ?zone|local time))\b/i;

export function autoDecision(message: string, today: string): Decision {
  const text = message.trim();
  if (text.includes("<attachment name=")) return NEEDS_WEB.test(text.split("</attachment>").at(-1) ?? "") ? "search" : "skip";
  if (text.length < 4 || (NO_WEB.test(text) && text.length < 60)) return "skip";
  // The date, time and place are in the system prompt (lib/chat/context.ts); pages would only confuse them.
  if (ABOUT_NOW.test(text) && text.length < 120) return "skip";
  if (SELF.test(text) && text.length < 120) return "skip";
  const year = Number(today.slice(0, 4));
  const years = (text.match(/\b(19|20)\d{2}\b/g) ?? []).map(Number);
  if (NEEDS_WEB.test(text) || years.some((y) => y >= year - 1)) return "search";
  if (OWN.test(text) || TASK.test(text) || PLAY.test(text) || SCHOOL.test(text) || /```/.test(text)) return "skip";
  return "ask";
}

/**
 * The question to the model in unclear cases. Like the big chat apps, where the model decides to
 * search with the whole chat in view, it sees the conversation so far (`conversation`: earlier turns,
 * the user's date and place), so a short reply to its own question ("Rome", after "Which trip?")
 * reads as an answer, not a lookup. Without a conversation the prompt is unchanged (training rows
 * and the frozen eval in skill_evals.py use that form).
 */
export function planPrompt(question: string, today: string, conversation = ""): string {
  const lines = [
    `Today is ${today}. Decide whether answering the message below needs a web search.`,
    "Search for: current events, news, prices, sports, releases, anything that changes over time or happened recently, specific people, companies, products or places you may not know well, and exact facts you are not sure of.",
    "Do not search for: conversation, opinions, advice, creative writing, quizzes, games, teaching or practice, coding, math, translation, or well-known general knowledge that does not change.",
  ];
  if (conversation.trim())
    lines.push(
      "Read the message as part of the conversation: if it answers a question the assistant just asked, picks one of its options or simply continues the task, it needs no search unless it asks for new facts.",
    );
  lines.push(
    "Searching is slow, so when in doubt, do not search.",
    `If a search is needed, reply with up to ${MAX_QUERIES - 1} short search queries, one per line: keep any year the message names, and add no years you are unsure of. If not, reply exactly: NO_SEARCH`,
    "",
  );
  if (conversation.trim()) lines.push("Conversation so far:", conversation.trim().slice(-1200), "");
  lines.push(`Message: ${question}`);
  return lines.join("\n");
}

/** The model's plan: queries to search, or null for no search (`context` as for `parseQueries`). */
export function parsePlan(output: string, question: string, context = "", today = ""): string[] | null {
  if (/NO[_ ]?SEARCH/i.test(output) || !output.trim()) return null;
  return parseQueries(output, question, context, today);
}

/** Longest first message searched as typed, without the query-writing model call. */
export const DIRECT_QUERY_CHARS = 160;

/**
 * Whether the question can be searched as typed. A short first message already is a good
 * query; rewriting it costs a model call (about 3 s on a laptop) before the search starts.
 * Earlier turns ("he", "that one") or a long message still get queries written by the model,
 * and so does a question about "here" or "now" (weather, near me, tonight), so the query
 * writer can add the user's place and date. The date and location lines alone (lib/chat/context.ts)
 * don't count as earlier turns.
 */
export const searchAsTyped = (question: string, context: string) =>
  !withoutLocality(context).trim() &&
  !LOCAL_WORDS.test(question) &&
  question.trim().length <= DIRECT_QUERY_CHARS &&
  !question.includes("<attachment name=");

/** Questions whose answer depends on where or when the user is. */
const LOCAL_WORDS = anyPhrase({
  en: "weather|forecast|near( me|by)?|nearest|local|around here|here|tonight|today|tomorrow|this (week|weekend|evening)|open now|time is it|my (city|area|town|country)",
  es: "clima|pronóstico|cerca de mí|cercan[oa]s?|más cercan[oa]|por aquí|hoy|esta noche|mañana|este fin de semana|abiert[oa]s? ahora|en mi (ciudad|zona|país)",
  pt: "previsão do tempo|clima|perto de mim|mais perto|por aqui|hoje|esta noite|amanhã|este fim de semana|abert[oa]s? agora|na minha (cidade|região)|no meu país",
  fr: "météo|près de (moi|chez moi)|le plus proche|la plus proche|par ici|aujourd'hui|ce soir|demain|ce week-end|ouvert(e|s)? maintenant|dans (ma ville|mon quartier|mon pays)",
  de: "wetter|wettervorhersage|in meiner nähe|nächstgelegene[nrs]?|hier in der gegend|heute|heute abend|morgen|dieses wochenende|jetzt geöffnet|in meiner (stadt|gegend)|in meinem land",
  it: "meteo|vicino a me|qui vicino|più vicin[oa]|oggi|stasera|domani|questo fine settimana|apert[oi] ora|nella mia (città|zona)|nel mio paese",
});

const withoutLocality = (context: string) =>
  context
    .split("\n")
    .filter((l) => !l.startsWith(NOW_PREFIX) && !l.startsWith(PLACE_PREFIX))
    .join("\n");
