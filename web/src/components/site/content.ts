import { ANYWHERE_OUT, DOWNLOAD_URL, SOURCE_URL } from "@/lib/site";
import { translator } from "@/lib/i18n/core";
import { DEFAULT_LOCALE, type Locale } from "@/messages";

import type { SiteIconName } from "./parts";

/**
 * Everything the website says (docs/product/web.md#website), in one place so the pages, the header menu and the
 * footer agree. Every product and feature named here exists today, and every privacy line is one
 * docs/product/direction.md marks true; keep them in step with the app and that doc. A product that isn't out yet
 * says "Coming soon" instead of linking nowhere.
 */

export type ProductId = "desktop" | "code" | "cli" | "extension" | "web" | "phone" | "local-anywhere";

export interface Product {
  id: ProductId;
  name: string;
  line: string;
  icon: SiteIconName;
  title: string;
  lead: string;
  points: string[];
  /** Out for anyone to use today. */
  available: boolean;
  /** What "available" means for this product, or why it isn't yet. */
  status: string;
}


export const KEYS = [
  { kind: "openai", name: "OpenAI" },
  { kind: "anthropic", name: "Anthropic" },
  { kind: "gemini", name: "Gemini" },
  { kind: "deepseek", name: "DeepSeek" },
  { kind: "xai", name: "xAI" },
  { kind: "mistral", name: "Mistral" },
  { kind: "openrouter", name: "OpenRouter" },
] as const;

/**
 * The comparison (/compare). Only features each product has publicly, kept conservative: a cell that needs a
 * qualifier says it in words instead of a tick. Columns follow RIVALS; every cell was checked 2026-12-07 (the local-model rows 2026-12-18, ChatGPT on Linux and Bionic on iOS 2026-12-23) on the
 * products' own pages (chatgpt.com, claude.com and code.claude.com, opencode.ai, lmstudio.ai, ollama.com,
 * openinterpreter.com and its GitHub). LM Studio's agent is Bionic, a separate app, so cells that only Bionic earns
 * say so. Check every cell against the products' own pages when you change it, and update COMPARED_AS_OF. Names and
 * logos belong to their owners.
 */
export const COMPARED_AS_OF = "2026-12";
export type Mark = boolean | string;
export const RIVALS: { name: string; logo?: "openai"; app?: string }[] = [
  { name: "ChatGPT", logo: "openai" },
  { name: "Claude", app: "Claude" },
  { name: "opencode", app: "opencode" },
  { name: "LM Studio", app: "LM Studio" },
  { name: "Ollama", app: "Ollama" },
  { name: "Open Interpreter" },
];

/** The website's words in a locale (the `site` catalog's `content` messages), with the structure they hang on. */
export function siteContent(locale: Locale = DEFAULT_LOCALE) {
  const t = translator("site", locale);
  const PRODUCTS: Product[] = [
    {
      id: "desktop",
      name: t("content.products.desktop.name"),
      line: t("content.products.desktop.line"),
      icon: "computer",
      title: t("content.products.desktop.title"),
      lead: t("content.products.desktop.lead"),
      points: [
        t("content.products.desktop.points.runsOpenModels"),
        t("content.products.desktop.points.connectsToOllama"),
        t("content.products.desktop.points.everythingInThe"),
        t("content.products.desktop.points.computerAccessWhen"),
        t("content.products.desktop.points.worksWithoutAn"),
        t("content.products.desktop.points.macosWindowsAnd"),
      ],
      available: !!DOWNLOAD_URL,
      status: DOWNLOAD_URL ? t("content.products.desktop.status") : t("content.products.desktop.statusSoon"),
    },
    {
      id: "code",
      name: t("content.products.code.name"),
      line: t("content.products.code.line"),
      icon: "code",
      title: t("content.products.code.title"),
      lead: t("content.products.code.lead"),
      points: [
        t("content.products.code.points.readsYourProject"),
        t("content.products.code.points.asksBeforeCommands"),
        t("content.products.code.points.optionalSandboxPer"),
        t("content.products.code.points.parallelSessionsOn"),
        t("content.products.code.points.tokenAndDollar"),
      ],
      available: !!DOWNLOAD_URL,
      status: DOWNLOAD_URL ? t("content.products.code.status") : t("content.products.code.statusSoon"),
    },
    {
      id: "cli",
      name: t("content.products.cli.name"),
      line: t("content.products.cli.line"),
      icon: "terminal",
      title: t("content.products.cli.title"),
      lead: t("content.products.cli.lead"),
      points: [
        t("content.products.cli.points.theSameAgent"),
        t("content.products.cli.points.worksOverSsh"),
        t("content.products.cli.points.aVsCode"),
        t("content.products.cli.points.sessionsCheckpointsAnd"),
        t("content.products.cli.points.accountAndModels"),
      ],
      available: !!DOWNLOAD_URL,
      status: DOWNLOAD_URL ? t("content.products.cli.status") : t("content.products.cli.statusSoon"),
    },
    {
      id: "extension",
      name: t("content.products.extension.name"),
      line: t("content.products.extension.line"),
      icon: "browser",
      title: t("content.products.extension.title"),
      lead: t("content.products.extension.lead"),
      points: [
        t("content.products.extension.points.aChatIn"),
        t("content.products.extension.points.anAgentThat"),
        t("content.products.extension.points.asksBeforeEach"),
        t("content.products.extension.points.linksToThe"),
      ],
      available: false,
      status: t("content.products.extension.status"),
    },
    {
      id: "web",
      name: t("content.products.web.name"),
      line: t("content.products.web.line"),
      icon: "chat",
      title: t("content.products.web.title"),
      lead: t("content.products.web.lead"),
      points: [
        t("content.products.web.points.noSignUp"),
        t("content.products.web.points.ourHostedOpen"),
        t("content.products.web.points.documentsWebSearch"),
        t("content.products.web.points.installItAs"),
      ],
      available: true,
      status: t("content.products.web.status"),
    },
    {
      id: "phone",
      name: t("content.products.phone.name"),
      line: t("content.products.phone.line"),
      icon: "phone",
      title: t("content.products.phone.title"),
      lead: t("content.products.phone.lead"),
      points: [
        t("content.products.phone.points.followEverySession"),
        t("content.products.phone.points.allowOrDeny"),
        t("content.products.phone.points.notifications"),
        t("content.products.phone.points.accessPerDevice"),
        t("content.products.phone.points.endToEnd"),
        t("content.products.phone.points.noAppToInstall"),
      ],
      // A page the desktop app pairs with (docs/product/phone.md), so it's out when the desktop app is.
      available: !!DOWNLOAD_URL,
      status: DOWNLOAD_URL ? t("content.products.phone.status") : t("content.products.phone.statusSoon"),
    },
    {
      id: "local-anywhere",
      name: t("content.products.localAnywhere.name"),
      line: t("content.products.localAnywhere.line"),
      icon: "globe",
      title: t("content.products.localAnywhere.title"),
      lead: t("content.products.localAnywhere.lead"),
      points: [
        t("content.products.localAnywhere.points.anyBrowser"),
        t("content.products.localAnywhere.points.endToEnd"),
        t("content.products.localAnywhere.points.modelsOnly"),
        t("content.products.localAnywhere.points.keepsWriting"),
        t("content.products.localAnywhere.points.twoWays"),
        t("content.products.localAnywhere.points.offUntil"),
      ],
      available: ANYWHERE_OUT,
      status: ANYWHERE_OUT ? t("content.products.localAnywhere.status") : t("content.products.localAnywhere.statusSoon"),
    },
  ];

  const product = (id: ProductId): Product => PRODUCTS.find((p) => p.id === id)!;

  /** The three places the model that answers can run, and where your messages go for each. */
  const ROUTES: { icon: SiteIconName; title: string; where: string; body: string; data: string }[] = [
    {
      icon: "computer",
      title: t("content.routes.onYourComputer.title"),
      where: t("content.routes.onYourComputer.where"),
      body: t("content.routes.onYourComputer.body"),
      data: t("content.routes.onYourComputer.data"),
    },
    {
      icon: "key",
      title: t("content.routes.yourOwnApi.title"),
      where: t("content.routes.yourOwnApi.where"),
      body: t("content.routes.yourOwnApi.body"),
      data: t("content.routes.yourOwnApi.data"),
    },
    {
      icon: "globe",
      title: t("content.routes.ourHostedModels.title"),
      where: t("content.routes.ourHostedModels.where"),
      body: t("content.routes.ourHostedModels.body"),
      data: t("content.routes.ourHostedModels.data"),
    },
  ];

  /** Local model servers the app works with: `logo` names a mark in AppLogo (ui/provider-logos.tsx), `icon` a line icon where there is none. */
  const ENGINES: { name: string; logo?: string; icon?: "terminal" | "cloud" }[] = [
    { name: t("content.engines.anyGgufOn.name"), logo: "Hugging Face" },
    { name: "llama.cpp", icon: "terminal" },
    { name: "Ollama", logo: "Ollama" },
    { name: "LM Studio", logo: "LM Studio" },
    { name: "vLLM", logo: "vLLM" },
    { name: t("content.engines.anyOpenaiCompatible.name"), icon: "cloud" },
  ];

  /** The features every product has (the /features page). */
  const FEATURES: { icon: SiteIconName; title: string; body: string }[] = [
    { icon: "search", title: t("content.features.webSearchWith.title"), body: t("content.features.webSearchWith.body") },
    { icon: "doc", title: t("content.features.longDocuments.title"), body: t("content.features.longDocuments.body") },
    { icon: "chart", title: t("content.features.chartsAndTables.title"), body: t("content.features.chartsAndTables.body") },
    { icon: "mic", title: t("content.features.voice.title"), body: t("content.features.voice.body") },
    { icon: "bookmark", title: t("content.features.memoryYouControl.title"), body: t("content.features.memoryYouControl.body") },
    { icon: "code", title: t("content.features.pythonBuiltIn.title"), body: t("content.features.pythonBuiltIn.body") },
  ];

  const MORE = [
    [t("content.more.projects.title"), t("content.more.projects.body")],
    [t("content.more.privateChats.title"), t("content.more.privateChats.body")],
    [t("content.more.skills.title"), t("content.more.skills.body")],
    [t("content.more.mcpServers.title"), t("content.more.mcpServers.body")],
    [t("content.more.canvas.title"), t("content.more.canvas.body")],
    [t("content.more.usageLimits.title"), t("content.more.usageLimits.body")],
    [t("content.more.sharing.title"), t("content.more.sharing.body")],
    [t("content.more.installAsAn.title"), t("content.more.installAsAn.body")],
  ];

  /** Privacy promises: only ones docs/product/direction.md marks true. */
  const PROMISES = [
    { title: t("content.promises.noAccountNeeded.title"), body: t("content.promises.noAccountNeeded.body") },
    { title: t("content.promises.weDonT.title"), body: t("content.promises.weDonT.body") },
    { title: t("content.promises.noMessageText.title"), body: t("content.promises.noMessageText.body") },
    { title: t("content.promises.syncedDataIs.title"), body: t("content.promises.syncedDataIs.body") },
    { title: t("content.promises.privateChatsStay.title"), body: t("content.promises.privateChatsStay.body") },
    { title: t("content.promises.yourKeysStay.title"), body: t("content.promises.yourKeysStay.body") },
  ];

  const TEAMS = [
    [t("content.teams.selfHostEverything.title"), t("content.teams.selfHostEverything.body")],
    [t("content.teams.localByDefault.title"), t("content.teams.localByDefault.body")],
    [t("content.teams.teamPolicy.title"), t("content.teams.teamPolicy.body")],
    [t("content.teams.adminConsole.title"), t("content.teams.adminConsole.body")],
    [t("content.teams.spendingCaps.title"), t("content.teams.spendingCaps.body")],
    [t("content.teams.sandboxedAgent.title"), t("content.teams.sandboxedAgent.body")],
  ];

  /** Columns: NeuralGTR, then RIVALS in order. */
  type Marks = [Mark, Mark, Mark, Mark, Mark, Mark, Mark];
  const COMPARE: { feature: string; marks: Marks }[] = [
    // opencode and Open Interpreter reach local models through Ollama or LM Studio. Ollama connects its models to ChatGPT's
    // desktop app (Codex mode only) and to Claude's (macOS only), from Ollama's own settings.
    { feature: t("content.compare.runsModelsOn.feature"), marks: [true, t("content.compare.runsModelsOn.marks.ollamaInCodex"), t("content.compare.runsModelsOn.marks.ollamaOnMacos"), t("content.compare.runsModelsOn.marks.throughALocal"), true, true, t("content.compare.runsModelsOn.marks.throughALocal")] },
    // This computer's models used from a phone (2026-12-10). Ours: any browser (docs/product/local-anywhere.md). LM Studio:
    // "Use your LM Studio models on your iPhone and iPad with Locally" over LM Link, end-to-end encrypted. opencode's phone
    // apps steer coding sessions that may use a local model. Ollama documents only opening its port to a network; ChatGPT,
    // Claude and Open Interpreter describe nothing like it.
    {
      feature: t("content.compare.localFromPhone.feature"),
      marks: [
        ANYWHERE_OUT || t("content.compare.localFromPhone.marks.nextRelease"),
        false,
        false,
        t("content.compare.localFromPhone.marks.codingSessions"),
        t("content.compare.localFromPhone.marks.iphoneAndIpad"),
        false,
        false,
      ],
    },
    // Local models beyond the app (checked 2026-12-18 on docs.ollama.com and lmstudio.ai/docs). Ours shipped in 0.4.0:
    // `ngtr models serve` with a Docker image, `ngtr launch`, `ngtr models import`. Ollama: its Docker image, `ollama launch`, `ollama create -q` from Safetensors. LM Studio:
    // llmster runs headless (no Docker image documented), its coding-tool pages are manual steps, and `lms import`
    // takes GGUF files only. The others run no models of their own.
    { feature: t("content.compare.serverWithoutApp.feature"), marks: [true, false, false, false, true, true, false] },
    {
      feature: t("content.compare.setUpCodingTools.feature"),
      marks: [true, false, false, false, t("content.compare.setUpCodingTools.marks.manualSteps"), true, false],
    },
    { feature: t("content.compare.importAndQuantize.feature"), marks: [true, false, false, false, false, true, false] },
    // Ollama's OpenAI and Anthropic APIs point those SDKs at Ollama, not the other way round.
    { feature: t("content.compare.modelsFromAny.feature"), marks: [true, false, false, true, false, false, true] },
    { feature: t("content.compare.useItWithout.feature"), marks: [true, t("content.compare.useItWithout.marks.limited"), false, true, true, true, true] },
    { feature: t("content.compare.chatWithYour.feature"), marks: [true, true, true, false, true, true, true] },
    { feature: t("content.compare.webSearch.feature"), marks: [true, true, true, true, t("content.compare.webSearch.marks.inBionic"), t("content.compare.webSearch.marks.withAnAccount"), true] },
    // opencode's voice is in its phone apps; Bionic and Open Interpreter take speech in but don't answer aloud.
    { feature: t("content.compare.voiceConversations.feature"), marks: [true, true, true, t("content.compare.voiceConversations.marks.inItsPhoneApps"), t("content.compare.voiceConversations.marks.voiceInputOnly"), false, t("content.compare.voiceConversations.marks.voiceInputOnly")] },
    // Claude's desktop app has Claude Code in its Code tab.
    { feature: t("content.compare.codingAgentThat.feature"), marks: [true, t("content.compare.codingAgentThat.marks.separateApp"), true, true, t("content.compare.codingAgentThat.marks.inBionic"), t("content.compare.codingAgentThat.marks.launchesOtherTools"), true] },
    // Computer use: ChatGPT's and Claude's desktop apps on macOS and Windows (Claude: "not yet available on Linux");
    // opencode only the browser its desktop app attaches; Bionic's home page claims "computer control" without
    // describing it; Ollama none; Interpreter Desktop clicks and types in apps. Ours: macOS, Windows and Linux.
    { feature: t("content.compare.usesYourApps.feature"), marks: [true, t("content.compare.usesYourApps.marks.macosAndWindows"), t("content.compare.usesYourApps.marks.macosAndWindows"), t("content.compare.usesYourApps.marks.browserOnly"), t("content.compare.usesYourApps.marks.claimedForBionic"), false, true] },
    // ChatGPT Remote, Claude Code Remote Control and opencode's phone apps; Bionic for iOS (2026-12-22) steers agent
    // sessions on linked computers from an iPhone or iPad, no Android named; Open Interpreter's remote is a terminal client.
    { feature: t("content.compare.steerFromYourPhone.feature"), marks: [true, true, true, true, t("content.compare.steerFromYourPhone.marks.inBionicOnIphone"), false, false] },
    // The link to a session on your computer: ours through a relay that can't read it (docs/product/phone.md); Claude
    // Code Remote Control "through the Anthropic API over TLS", with the transcript on Anthropic's servers; Bionic
    // "end-to-end encrypted over LM Link", between computers and from its iOS app; ChatGPT Remote, opencode's pairing and Open
    // Interpreter's remote client don't say; Ollama has no remote.
    { feature: t("content.compare.endToEnd.feature"), marks: [true, t("content.compare.endToEnd.marks.notStated"), t("content.compare.endToEnd.marks.inTransitOnly"), t("content.compare.endToEnd.marks.notStated"), t("content.compare.endToEnd.marks.inBionic"), false, t("content.compare.endToEnd.marks.notStated")] },
    // ChatGPT's desktop app for Linux is in preview (learn.chatgpt.com/docs/linux/linux-app); Claude for Linux is in beta; Ollama's app is macOS and Windows,
    // with the command line on Linux.
    { feature: t("content.compare.desktopOnAll.feature"), marks: [true, t("content.compare.desktopOnAll.marks.linuxInPreview"), t("content.compare.desktopOnAll.marks.linuxInBeta"), true, true, t("content.compare.desktopOnAll.marks.commandLineOnLinux"), true] },
    // Open Interpreter is Apache-2.0, but its site names no price for the desktop app.
    { feature: t("content.compare.freeToUse.feature"), marks: [true, t("content.compare.freeToUse.marks.freeTier"), t("content.compare.freeToUse.marks.freeTier"), true, true, true, t("content.compare.freeToUse.marks.appPriceNotStated")] },
    // Only once the repository is public (lib/site.ts).
    ...(SOURCE_URL ? [{ feature: t("content.compare.openSourceCode.feature"), marks: [true, false, false, true, false, true, true] as Marks }] : []),
  ];

  const SWITCHING = [
    { from: t("content.switching.chatgptOrClaude.from"), body: t("content.switching.chatgptOrClaude.body") },
    { from: t("content.switching.opencode.from"), body: t("content.switching.opencode.body") },
    { from: t("content.switching.lmStudio.from"), body: t("content.switching.lmStudio.body") },
    { from: t("content.switching.ollama.from"), body: t("content.switching.ollama.body") },
  ];

  /** `id` names the question so a page can pull one out without matching its (localized) words. */
  const FAQ = [
    {
      id: "isNeuralgtrA",
      q: t("content.faq.isNeuralgtrA.q"),
      a: t("content.faq.isNeuralgtrA.a"),
    },
    {
      id: "whatDoI",
      q: t("content.faq.whatDoI.q"),
      a: t("content.faq.whatDoI.a"),
    },
    {
      id: "doesAnythingLeave",
      q: t("content.faq.doesAnythingLeave.q"),
      a: t("content.faq.doesAnythingLeave.a"),
    },
    {
      id: "localOnMyPhone",
      q: t("content.faq.localOnMyPhone.q"),
      a: ANYWHERE_OUT ? t("content.faq.localOnMyPhone.a") : `${t("content.faq.localOnMyPhone.a")} ${t("content.products.localAnywhere.statusSoon")}.`,
    },
    {
      id: "doINeed",
      q: t("content.faq.doINeed.q"),
      a: t("content.faq.doINeed.a"),
    },
    {
      id: "isItQuick",
      q: t("content.faq.isItQuick.q"),
      a: t("content.faq.isItQuick.a"),
    },
    {
      id: "isItReally",
      q: t("content.faq.isItReally.q"),
      a: t("content.faq.isItReally.a"),
    },
    {
      id: "canMyCompany",
      q: t("content.faq.canMyCompany.q"),
      a: t("content.faq.canMyCompany.a"),
    },
    {
      id: "whatHappensWhen",
      q: t("content.faq.whatHappensWhen.q"),
      a: t("content.faq.whatHappensWhen.a"),
    },
  ];

  /** The site's pages, as the header and footer link them (and the sitemap lists them, site-map.ts). */
  const PAGES = [
    { href: "/how-it-works", label: t("content.pages.howItWorks.label") },
    { href: "/local-models", label: t("content.pages.localModels.label") },
    { href: "/products", label: t("content.pages.products.label") },
    { href: "/features", label: t("content.pages.features.label") },
    { href: "/compare", label: t("content.pages.compare.label") },
    { href: "/privacy", label: t("content.pages.privacy.label") },
    { href: "/teams", label: t("content.pages.teams.label") },
    { href: "/faq", label: t("content.pages.faq.label") },
    { href: "/changelog", label: t("content.pages.changelog.label") },
    { href: "/contributors", label: t("content.pages.contributors.label") },
    { href: "/contact", label: t("content.pages.contact.label") },
    { href: "/download", label: t("content.pages.download.label") },
    { href: "/terms", label: t("content.pages.terms.label") },
    { href: "/privacy-policy", label: t("content.pages.privacyPolicy.label") },
  ];

  return { PRODUCTS, product, ROUTES, ENGINES, FEATURES, MORE, PROMISES, TEAMS, COMPARE, SWITCHING, FAQ, PAGES };
}
