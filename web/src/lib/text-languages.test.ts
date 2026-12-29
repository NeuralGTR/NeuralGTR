import { describe, expect, it } from "vitest";

import { cleanTitle } from "@/lib/chat/chat-title";
import { CHAT_RECALL_HINT, FORGET_HINT, guessCategory, MEMORY_HINT } from "@/lib/chat/memory";
import { needsLocation } from "@/lib/chat/location";
import { autoDecision, searchAsTyped } from "@/lib/search/decide";
import { freshness } from "@/lib/search/hits";
import { sourceFigures, sourceNames, unverifiedFigures, unverifiedNames } from "@/lib/search/verify";
import { anyPhrase, textLanguage } from "@/lib/text-languages";
import { visualRequest } from "@/lib/visuals/visuals";

const TODAY = "2026-12-12";

describe("phrase tables", () => {
  const re = anyPhrase({ en: "news", es: "últimas noticias|hoy", de: "heute", fr: "aujourd'hui" });

  it.each([
    ["Las últimas noticias de Chile", true],
    // JavaScript's \b fails next to "ú": the boundary is Unicode-aware.
    ["¿Qué pasó hoy?", true],
    ["aujourd’hui", true],
    ["Was gibt es heute?", true],
    ["heutzutage", false],
    ["newsletter", false],
    ["hoyo", false],
  ])("%j matches: %s", (text, hit) => expect(re.test(text)).toBe(hit));

  it("anchors small talk at the start", () => {
    const start = anyPhrase({ en: "hi", es: "hola" }, { at: "start" });
    expect(start.test("Hola, ¿qué tal?")).toBe(true);
    expect(start.test("Dije hola")).toBe(false);
  });

  it.each([
    ["The capital of France is Paris, and it is known for the Eiffel Tower and its museums.", "en"],
    ["La capital de Francia es París y es conocida por la Torre Eiffel y por sus museos.", "es"],
    ["Die Hauptstadt von Frankreich ist Paris und sie ist auch für den Eiffelturm bekannt.", "de"],
    ["La capitale de la France est Paris et elle est connue pour la tour Eiffel et ses musées.", "fr"],
    ["A capital da França é Paris e é conhecida pela Torre Eiffel e pelos seus museus, que não são poucos.", "pt"],
    ["La capitale della Francia è Parigi ed è nota per la Torre Eiffel e per i musei della città.", "it"],
    ["Paris", null],
    ["東京は日本の首都です。", null],
  ])("reads the language of %j", (text, lang) => expect(textLanguage(text)).toBe(lang));
});

describe("Auto search and the place in other languages", () => {
  it.each([
    ["¿Cuáles son las últimas noticias sobre la inflación?", "search"],
    ["Quem ganhou o jogo ontem?", "search"],
    ["Quel est le prix du bitcoin aujourd'hui ?", "search"],
    ["Wie ist das Wetter heute?", "search"],
    ["Chi ha vinto le elezioni?", "search"],
    ["¿Cuál es la población actual de México?", "search"],
    ["Hola, ¿qué tal?", "skip"],
    ["Danke schön!", "skip"],
    ["Merci beaucoup", "skip"],
    // Nothing the rules are sure of: the model decides, as for English.
    ["Explícame la fotosíntesis con detalle", "ask"],
  ])("%j → %s", (text, decision) => expect(autoDecision(text, TODAY)).toBe(decision));

  it("leaves questions about here and now to the query writer, which adds the place", () => {
    expect(searchAsTyped("¿Qué tiempo hace hoy?", "")).toBe(false);
    expect(searchAsTyped("¿Quién escribió Don Quijote?", "")).toBe(true);
  });

  it.each([
    ["¿Hay una farmacia cerca de mí?", true],
    ["Restaurants in meiner Nähe", true],
    ["Wie wird das Wetter morgen?", true],
    ["Wetter in Berlin morgen", false],
    ["¿Qué tiempo hace en Madrid?", false],
    ["Quel temps fait-il à Lyon ?", false],
    ["Quel temps fait-il ?", true],
    ["Che tempo fa?", true],
    ["Previsão do tempo no Rio", false],
    ["Hotels in der Nähe von München", false],
  ])("%j needs the place: %s", (text, needs) => expect(needsLocation(text)).toBe(needs));

  it.each([
    ["Noticias de hoy en Argentina", "news"],
    ["Nachrichten aus der Schweiz", "news"],
    ["Prix actuel de l'essence", "recent"],
    ["Qual é o preço do ouro?", "recent"],
    ["Storia dell'Impero romano", null],
  ])("%j cares about recency: %s", (text, f) => expect(freshness(text, TODAY)).toBe(f));
});

describe("visual requests and titles in other languages", () => {
  it.each([
    ["Hazme tarjetas de estudio sobre la célula", "flashcards"],
    ["Erstelle Karteikarten zu den Verben", "flashcards"],
    ["Fais-moi un questionnaire sur la Révolution", "quiz"],
    ["Teste mich in Geschichte", "quiz"],
    ["Un diagrama de flujo del proceso", "diagram"],
    ["Ein Flussdiagramm für den Login", "diagram"],
    ["Ein Diagramm der Umsätze pro Jahr", "chart"],
    ["Um gráfico das vendas", "chart"],
    ["Una tabella dei pianeti", "table"],
    ["Escribe un poema", null],
  ])("%j asks for %s", (text, kind) => expect(visualRequest(text)).toBe(kind));

  it.each(["Hola", "Bonjour !", "Guten Morgen", "Wie kann ich helfen?", "Ciao"])("%j is small talk, not a title", (out) =>
    expect(cleanTitle(out)).toBeNull(),
  );

  it("keeps a real title in another language", () => expect(cleanTitle("Einwohnerzahl von Berlin")).toBe("Einwohnerzahl von Berlin"));
});

describe("memory hints in other languages", () => {
  it.each([
    ["Me llamo Lucía y vivo en Valencia", true, false],
    ["Tenho 34 anos e trabalho como enfermeira", true, false],
    ["Je suis végétarienne depuis l'an dernier", true, false],
    ["Mein Hund heißt Bruno", true, false],
    ["Mi piace il caffè amaro", true, false],
    ["Olvida lo que te dije de mi trabajo", true, true],
    ["Ich wohne nicht mehr in Hamburg", true, true],
    ["Je ne fume plus", true, true],
    ["Dimentica il mio indirizzo", true, true],
    // Questions about the world hold nothing to remember.
    ["¿Cuál es la capital de Perú?", false, false],
    ["Wie funktioniert ein Elektromotor?", false, false],
  ])("%j: remember %s, forget %s", (text, remember, forget) => {
    expect(MEMORY_HINT.test(text)).toBe(remember);
    expect(FORGET_HINT.test(text)).toBe(forget);
  });

  it.each([
    ["¿Te acuerdas de lo que hablamos ayer?", true],
    ["Wo wir aufgehört haben: das Kapitel 3", true],
    ["Tu m'as conseillé un livre la dernière fois", true],
    ["Come funziona la fotosintesi?", false],
  ])("%j refers to an earlier chat: %s", (text, recall) => expect(CHAT_RECALL_HINT.test(text)).toBe(recall));

  it.each([
    ["Se llama Lucía", "identity"],
    ["Hat zwei Kinder", "relationship"],
    ["Travaille comme infirmière à Lyon", "work"],
    ["Sta scrivendo la tesi di laurea", "project"],
    ["Prefere respostas curtas", "preference"],
    ["Juega al ajedrez los domingos", "other"],
  ])("%j is filed under %s", (fact, category) => expect(guessCategory(fact)).toBe(category));
});

describe("the cited-answer check in other languages", () => {
  const source = (n: number, text: string) => ({ n, title: "", url: `https://example.com/${n}`, snippet: text, figures: sourceFigures(text), names: sourceNames(text) });

  it.each([
    ["Spanish", "Según el informe, México quedó en sexto lugar [1].", "México ocupa el sexto lugar en la lista."],
    ["French", "Selon le classement, la France est sixième [1].", "La France est 6e du classement."],
    ["German", "Laut der Tabelle liegt Deutschland auf dem sechsten Platz [1].", "Deutschland ist auf Platz 6."],
    ["Italian", "Secondo la classifica, l'Italia è al sesto posto [1].", "L'Italia è sesta in classifica, al 6º posto."],
    ["Portuguese", "Segundo o ranking, o Brasil ficou em sexto lugar [1].", "O Brasil está em 6º lugar."],
  ])("%s: an ordinal word matches the source's number", (_, reply, page) =>
    expect(unverifiedFigures(reply, [source(1, page)])).toEqual([]),
  );

  it("still flags an ordinal no source has", () =>
    expect(unverifiedFigures("Según el informe, México quedó en el décimo lugar [1].", [source(1, "México ocupa el 6º lugar.")])).toEqual([
      { figure: "10th", cited: [1] },
    ]));

  it("doesn't take German nouns for names, and still checks names that are clearly names", () => {
    const page = "Berlin hat rund 3,8 Millionen Einwohner. Der Regierende Bürgermeister ist Kai Wegner.";
    const reply =
      "Die Hauptstadt hat laut der Statistik eine wachsende Bevölkerung und viele Einwohner [1]. Das Amt hat derzeit Kai Wegner inne, nicht Jana Vost [1].";
    expect(unverifiedNames(reply, [source(1, page)])).toEqual([{ figure: "Jana Vost", cited: [1] }]);
  });

  it("skips Spanish sentence openers but flags a made-up founder", () => {
    const page = "La empresa fue fundada por Ana Torres en Sevilla.";
    expect(unverifiedNames("Según la página, la fundó Ana Torres [1].", [source(1, page)])).toEqual([]);
    expect(unverifiedNames("Según la página, la fundó Marta Ruiz [1].", [source(1, page)])).toEqual([{ figure: "Marta Ruiz", cited: [1] }]);
  });
});
