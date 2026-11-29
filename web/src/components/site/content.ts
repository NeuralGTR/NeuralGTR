import { DOWNLOAD_URL, SOURCE_URL } from "@/lib/site";

import type { SiteIconName } from "./parts";

/**
 * Everything the website says (docs/product/web.md#website), in one place so the pages, the header menu and the
 * footer agree. Every product and feature named here exists today, and every privacy line is one
 * docs/product/direction.md marks true; keep them in step with the app and that doc. A product that isn't out yet
 * says "Coming soon" instead of linking nowhere.
 */

export type ProductId = "desktop" | "code" | "cli" | "extension" | "web";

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

export const PRODUCTS: Product[] = [
  {
    id: "desktop",
    name: "Desktop app",
    line: "The main app: runs models on your computer",
    icon: "computer",
    title: "The whole workspace, on your own computer",
    lead: "NeuralGTR Desktop is the full app for macOS, Windows and Linux, and the one that runs open models on your own machine. Pick a recommended model, it downloads and starts, and your chats never leave the computer.",
    points: [
      "Runs open models with llama.cpp: a recommended one in one click, or any GGUF from Hugging Face",
      "Connects to Ollama, LM Studio or any OpenAI-compatible server you already run",
      "Everything in the browser app, plus your MCP servers in chats",
      "Works without an account; sign in only if you want sync",
      "macOS, Windows and Linux: deb, rpm, AppImage, Flatpak, Snap and AUR",
    ],
    available: !!DOWNLOAD_URL,
    status: DOWNLOAD_URL ? "Free download" : "Coming soon",
  },
  {
    id: "code",
    name: "NeuralGTR Code",
    line: "A coding agent that works in your projects",
    icon: "code",
    title: "A coding agent that stays on your machine",
    lead: "Code reads your project, edits files, runs your commands and tests, and shows every change as a diff you can rewind. It works with any model, including one running on your computer.",
    points: [
      "Reads your project, edits files, runs your commands and tests",
      "Asks before commands; diffs, checkpoints and rewind for every change",
      "Optional sandbox per project on macOS, Linux and Windows",
      "Parallel sessions on their own git branches, plan mode, MCP, skills and hooks",
      "Token and dollar caps per turn and session",
    ],
    available: !!DOWNLOAD_URL,
    status: DOWNLOAD_URL ? "In the desktop app" : "Coming soon, with the desktop app",
  },
  {
    id: "cli",
    name: "ngtr for the terminal",
    line: "The agent as a command, for SSH and scripts",
    icon: "terminal",
    title: "Code in your terminal",
    lead: "ngtr is the same coding agent as a command: a full-screen interface in your terminal, or one-shot runs for scripts and CI. A VS Code extension opens it beside your editor with the file you're in.",
    points: [
      "The same agent, tools and permissions as Code in the desktop app",
      "Works over SSH, in scripts and in CI",
      "A VS Code extension opens it next to your editor",
      "Sessions, checkpoints and approvals kept on your computer",
    ],
    available: !!DOWNLOAD_URL,
    status: DOWNLOAD_URL ? "Comes with the desktop app" : "Coming soon, with the desktop app",
  },
  {
    id: "extension",
    name: "Chrome extension",
    line: "A side-panel chat, and an agent for sites",
    icon: "browser",
    title: "NeuralGTR in your own browser",
    lead: "A side-panel chat next to the page you're on, and an agent that can use sites for you in your own Chrome. It asks before it touches a new site, and you can pause it at any time.",
    points: [
      "A chat in Chrome's side panel, with any model",
      "An agent that clicks, types and reads pages in a tab group of its own",
      "Asks before each new site; pause or stop it at any time",
      "Links to the desktop app or your account",
    ],
    available: false,
    status: "Coming soon to the Chrome Web Store",
  },
  {
    id: "web",
    name: "Browser app",
    line: "Nothing to install, no account",
    icon: "chat",
    title: "The app in any browser",
    lead: "Chat in any browser with our hosted open models or your own API keys. As a guest your history stays in that browser; sign in only if you want it on other devices too.",
    points: [
      "No sign-up: chat as a guest, with your history kept in this browser",
      "Our hosted open models, free, or your own API keys",
      "Documents, web search, voice, memory, charts and Python",
      "Install it as an app on your computer or phone",
    ],
    available: true,
    status: "Available now",
  },
];

export const product = (id: ProductId): Product => PRODUCTS.find((p) => p.id === id)!;

/** The three places the model that answers can run, and where your messages go for each. */
export const ROUTES: { icon: SiteIconName; title: string; where: string; body: string; data: string }[] = [
  {
    icon: "computer",
    title: "On your computer",
    where: "Desktop app",
    body: "The desktop app downloads a free open model and runs it on your own machine. It works offline.",
    data: "They stay on your computer.",
  },
  {
    icon: "key",
    title: "Your own API key",
    where: "Desktop or browser",
    body: "Connect OpenAI, Anthropic, Gemini, OpenRouter, or any OpenAI-compatible server, including your company's own.",
    data: "To the provider you picked, under its terms.",
  },
  {
    icon: "globe",
    title: "Our hosted models",
    where: "Desktop or browser",
    body: "Open models we run for you, free and with no account. The quickest way to try NeuralGTR.",
    data: "To our servers to be answered. We don't train on them or log their text.",
  },
];

/** Local model servers the app works with: `logo` names a mark in AppLogo (ui/provider-logos.tsx), `icon` a line icon where there is none. */
export const ENGINES: { name: string; logo?: string; icon?: "terminal" | "cloud" }[] = [
  { name: "Any GGUF on Hugging Face", logo: "Hugging Face" },
  { name: "llama.cpp", icon: "terminal" },
  { name: "Ollama", logo: "Ollama" },
  { name: "LM Studio", logo: "LM Studio" },
  { name: "vLLM", logo: "vLLM" },
  { name: "Any OpenAI-compatible server", icon: "cloud" },
];
export const KEYS = [
  { kind: "openai", name: "OpenAI" },
  { kind: "anthropic", name: "Anthropic" },
  { kind: "gemini", name: "Gemini" },
  { kind: "deepseek", name: "DeepSeek" },
  { kind: "xai", name: "xAI" },
  { kind: "mistral", name: "Mistral" },
  { kind: "openrouter", name: "OpenRouter" },
] as const;

/** The features every product has (the /features page). */
export const FEATURES: { icon: SiteIconName; title: string; body: string }[] = [
  { icon: "search", title: "Web search with sources", body: "Numbered citations you can click; self-host the search too." },
  { icon: "doc", title: "Long documents", body: "PDFs, Word, spreadsheets. Big files are searched in full, not truncated." },
  { icon: "chart", title: "Charts and tables", body: "Answers as charts, tables, diagrams, quizzes and flashcards, with CSV export." },
  { icon: "mic", title: "Voice", body: "Talk instead of type. Speech recognition and the voice can run on your device." },
  { icon: "bookmark", title: "Memory you control", body: "See, edit, pin or delete everything it remembers. Off for private chats." },
  { icon: "code", title: "Python built in", body: "Analyses data in a Python runtime inside your browser, not on a server." },
];

export const MORE = [
  ["Projects", "Folders of chats that share instructions and files."],
  ["Private chats", "Not saved, no memory, never synced."],
  ["Skills", "Reusable instructions, called with /name."],
  ["MCP servers", "Your tools and data sources, in chats and Code."],
  ["Canvas", "A side editor for drafts and code the model edits with you."],
  ["Usage limits", "Token and dollar caps per turn and session in Code."],
  ["Sharing", "Read-only links, or a live chat with your team."],
  ["Install as an app", "From the browser on desktop and phone."],
];

/** Privacy promises: only ones docs/product/direction.md marks true. */
export const PROMISES = [
  { title: "No account needed", body: "In the desktop app or the browser. A guest's history stays in that browser." },
  { title: "We don't train on your chats", body: "No pipeline uses them. We show no ads and sell no data." },
  { title: "No message text in our logs", body: "Our servers don't write what you send to their logs." },
  { title: "Synced data is encrypted", body: "If you sign in and sync, your data is encrypted at rest with a key per user." },
  { title: "Private chats stay private", body: "Never synced, saved or remembered." },
  { title: "Your keys stay secret", body: "Provider keys are encrypted and never sent back to the browser." },
];

export const TEAMS = [
  ["Self-host everything", "The app and web search from one container image, pointed at your own model servers."],
  ["Local by default", "Staff run models on their own laptops; nothing leaves the device."],
  ["Team policy", "A managed policy file sets what the desktop app and its agent may do."],
  ["Admin console", "Accounts, staff roles, passkeys, two-step sign-in and an audit log."],
  ["Spending caps", "Token and dollar caps per turn and session for the coding agent."],
  ["Sandboxed agent", "Code's commands run in the OS sandbox, and computer access is asked every time."],
];

/**
 * The comparison (/compare). Only features each product has publicly, kept conservative: a cell that needs a
 * qualifier says it in words instead of a tick. Check every cell against the products' own pages when you change it,
 * and update COMPARED_AS_OF. Names and logos belong to their owners.
 */
export const COMPARED_AS_OF = "November 2026";
export type Mark = boolean | string;
export const RIVALS: { name: string; logo?: "openai" | "anthropic"; app?: string }[] = [
  { name: "ChatGPT", logo: "openai" },
  { name: "Claude", logo: "anthropic" },
  { name: "opencode", app: "opencode" },
  { name: "LM Studio", app: "LM Studio" },
];
export const COMPARE: { feature: string; marks: [Mark, Mark, Mark, Mark, Mark] }[] = [
  { feature: "Runs models on your own computer", marks: [true, false, false, "Through a local server", true] },
  { feature: "Models from any provider, with your own keys", marks: [true, false, false, true, false] },
  { feature: "Use it without an account", marks: [true, "Limited", false, true, true] },
  { feature: "Chat with your documents", marks: [true, true, true, false, true] },
  { feature: "Web search", marks: [true, true, true, true, "With a plugin"] },
  { feature: "Voice conversations", marks: [true, true, true, false, false] },
  { feature: "Coding agent that edits your project", marks: [true, "Separate app", "Separate app", true, false] },
  { feature: "Free to use", marks: [true, "Free tier", "Free tier", true, true] },
  // Only once the repository is public (lib/site.ts).
  ...(SOURCE_URL ? [{ feature: "Open-source code", marks: [true, false, false, true, false] as [Mark, Mark, Mark, Mark, Mark] }] : []),
];
export const SWITCHING = [
  { from: "ChatGPT or Claude", body: "Keep using their models with your own key, next to free local ones, in one app that shows where each chat goes." },
  { from: "opencode", body: "The same any-model coding agent idea, plus a full chat app with documents, web search, voice and memory." },
  { from: "LM Studio", body: "Keep your local models, and add web search, voice, memory, cloud models when you need them, and a coding agent." },
];

export const FAQ = [
  {
    q: "Is NeuralGTR a hosted service?",
    a: "Only if you want it to be. The app runs on your computer (the desktop app) or in your browser, and your chats are kept there unless you sign in to sync. The model that answers runs where you choose: on your computer, at a provider you connect, or on our servers. Every chat shows which.",
  },
  {
    q: "What do I need to run a model locally?",
    a: "The desktop app, and a computer with enough memory for the model you pick: a small model runs on most laptops from the last few years, bigger ones want 16–32 GB. Download a recommended model or any GGUF from Hugging Face in the app, or point it at a server you already run, like Ollama or LM Studio. For now the app runs models with llama.cpp installed next to it (on a Mac: brew install llama.cpp).",
  },
  {
    q: "Does anything leave my computer with a local model?",
    a: "Not your chat. It goes to the model on loopback on your own machine, and it works with the network off. Only features you ask for that need the internet, like web search, go out, and the app shows when they do.",
  },
  {
    q: "Do I need an account?",
    a: "No. The desktop app works without one, and the browser app lets you chat as a guest with your history kept in that browser. An account is optional: it syncs between devices, encrypted, and lets you share chats.",
  },
  {
    q: "Is it really free?",
    a: "Yes. No paid plan and no ads. Local models and your own keys have no limits from us; the hosted models have a fair-use allowance so they stay free for everyone.",
  },
  {
    q: "Can my company run it on its own servers?",
    a: "Yes. The app and its search engine self-host from one container image, pointed at your own model servers, with accounts, passkeys and an admin console. The desktop app reads a team policy file your IT can manage.",
  },
  {
    q: "What happens when I use a cloud provider's model?",
    a: "Your chat goes to the provider you chose, with your own key, under your agreement with them. The app always shows which provider a chat goes to, and we don't add anything to it.",
  },
];

/** The site's pages, as the header and footer link them. */
export const PAGES = [
  { href: "/how-it-works", label: "How it works" },
  { href: "/products", label: "Products" },
  { href: "/features", label: "Features" },
  { href: "/compare", label: "Compare" },
  { href: "/privacy", label: "Privacy" },
  { href: "/teams", label: "Teams" },
  { href: "/faq", label: "FAQ" },
];
