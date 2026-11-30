/**
 * The public changelog's entries (/changelog, docs/product/web.md#changelog): one per release, newest first,
 * written for people who use NeuralGTR rather than as commit messages. This is content, not UI text, so it lives
 * here and not in the message catalogs.
 *
 * Adding a release: put a new entry at the top. `slug` is the address (`/changelog/<slug>`) and never changes once
 * published; `date` is YYYY-MM-DD; `updated` only when an entry is edited after it went out. An item may use
 * `**bold**` for a UI name and `` `code` `` for a command or path, nothing else (`parseInline` in changelog.ts).
 * Keep the repository's rules: only real, shipped features, only privacy claims docs/product/direction.md marks true,
 * nothing about the organization's private matters.
 */

export type SectionKind = "new" | "improved" | "fixed";

export type ChangelogEntry = {
  slug: string;
  /** Release date, YYYY-MM-DD. */
  date: string;
  /** When the entry was last edited, YYYY-MM-DD; the release date when left out. */
  updated?: string;
  /** Date-based release name, e.g. 2026.11.30. */
  version: string;
  title: string;
  /** One or two sentences: the page's description, the feeds' summary and the list's teaser. */
  summary: string;
  sections: Partial<Record<SectionKind, string[]>>;
  /** An optional picture from `public/`, shown under the summary. */
  image?: { src: string; alt: string; width: number; height: number };
};

export const ENTRIES: ChangelogEntry[] = [
  {
    slug: "2026-11-30-local-models-that-fit-your-computer",
    date: "2026-11-30",
    version: "2026.11.30",
    title: "Local models that fit your computer, and screen control on by default",
    summary:
      "The desktop app suggests local models your computer can really run, screen control is ready from the first use, and you can point web search at your own SearXNG.",
    sections: {
      new: [
        "**Local models that fit:** the desktop app checks your memory and graphics before it offers a model, and searches Hugging Face as you type.",
        "**Your own SearXNG** for web search: add its address in Settings and searches go there instead of ours.",
        "A public changelog, with RSS and Atom feeds, so you can follow what changes.",
      ],
      improved: [
        "**Screen control** is on by default in the desktop app. It asks once, the first time a model wants to use it, and keeps your answer.",
        "The browser extension is easier to self-host: it checks the connection to your server and says plainly when a tab can't be used.",
        "Fine-tuned local models keep their own names in the model picker.",
        "Plainer wording across the app and the model picker.",
      ],
      fixed: ["A local model that is already running no longer shows **Waiting for** before it answers."],
    },
  },
  {
    slug: "2026-11-29-open-source-and-a-new-website",
    date: "2026-11-29",
    version: "2026.11.29",
    title: "Open source under the AGPL, and a new website",
    summary:
      "NeuralGTR's code is now open source under the GNU AGPL v3.0, and neuralgtr.com has a new website with a page for every product.",
    sections: {
      new: [
        "The code is licensed under the **GNU AGPL v3.0**. Outside contributions are welcome after signing the contributor agreement.",
        "A new website: what NeuralGTR is, how it works, a page for each product (desktop app, Code, `ngtr`, the Chrome extension and the browser app), features, privacy, teams, questions and a comparison with other apps.",
      ],
      improved: ["The browser app moved to `/app`, and Code to `/app/code`. Old links redirect."],
    },
  },
  {
    slug: "2026-11-28-custom-agents-corporate-networks-and-screen-control",
    date: "2026-11-28",
    version: "2026.11.28",
    title: "Custom agents, corporate networks and screen control",
    summary:
      "Code gets custom agents, commands and model variants; the desktop app works behind company proxies; a VS Code extension; and the first version of screen control.",
    sections: {
      new: [
        "**Custom agents and model variants** in Code, and custom commands with arguments and `!` shell blocks.",
        "**Skill catalogs:** install and refresh skills from a versioned index.",
        "**Corporate networks:** proxies, extra certificate authorities and client certificates for the desktop app and `ngtr`, and team settings fetched from your organization's address.",
        "**VS Code extension:** opens `ngtr` beside the editor with the open file or selection already mentioned.",
        "**Screen control** for chats and Code in the desktop app, with a guided macOS permission setup, for models that can see.",
        "Notifications on a paired phone when a Code session needs you or finishes.",
        "References to folders and repositories outside the project.",
        "**Help → Troubleshooting:** logs, the agent's state and private bug reports.",
        "`ngtr` MCP commands (`ngtr mcp list`, `add`, `remove`, `auth`), tabs, themes, your own keys, a `/diff` viewer, `/undo`, `/redo` and a command palette.",
        "Pair the desktop app and the browser extension through your account.",
      ],
      improved: [
        "Your account's providers work in the desktop app, and tool calls fold into one quiet line in chats and Code.",
        "Canvas moved into the message box's **+** menu.",
        "Chats and Code fade into each other instead of cutting.",
        "`ngtr` draws Markdown tables with their columns lined up, and replies stay well-formed while they stream.",
      ],
      fixed: [
        "A reply stream that breaks halfway is kept as a cut-off reply instead of an error.",
        "The mouse wheel scrolls the `ngtr` transcript, and a scrolled view stays put while a reply streams.",
      ],
    },
  },
  {
    slug: "2026-11-27-prompt-caching-and-more-providers",
    date: "2026-11-27",
    version: "2026.11.27",
    title: "Prompt caching, more providers, and pictures and video",
    summary:
      "Cheaper long chats with prompt caching, five new provider presets, image and video tools, Word and Excel attachments, and an installable web app.",
    sections: {
      new: [
        "**Prompt caching** for providers that support it, so long chats and Code sessions cost less.",
        "**Five provider presets**, including DeepSeek, Gemini and xAI, next to any OpenAI-compatible endpoint.",
        "**Image and video tools** on your own provider, and video as input with OpenRouter and OpenAI-compatible connections.",
        "**Word (.docx) and Excel (.xlsx)** attachments, read in your browser.",
        "**Install the web app** from your browser to your home screen or dock.",
        "**Realtime voice:** speech to speech with your own OpenAI key.",
        "**Search backends:** use your own Exa, Tavily, Firecrawl or Parallel key for web search.",
        "Code: a terminal that outlives the app, artifacts, usage limits per turn and session, permission rules that understand Bash, Zsh, cmd.exe and PowerShell, and session logs.",
        "The agent's browser can read the network log, record a performance profile and audit a page.",
      ],
      improved: [
        "Replies pick up where they stopped after a crash, and messages you send while one runs wait in a queue.",
        "The browser extension's toolbar button opens its side panel, and it shows a glow and cursor on the tab it works in.",
        "`ngtr` has JSON output for scripts, `ngtr stats` and `ngtr log`, and `@file` mentions.",
      ],
    },
  },
  {
    slug: "2026-11-26-code-on-your-phone-and-scheduled-chats",
    date: "2026-11-26",
    version: "2026.11.26",
    title: "Code on your phone, scheduled chats and a browser extension",
    summary:
      "Follow and steer Code from your phone through an end-to-end encrypted link, run prompts on a schedule, see what each reply cost, and chat from a Chrome side panel.",
    sections: {
      new: [
        "**Code on your phone:** pair with a QR code; everything between them is end-to-end encrypted through a relay.",
        "**Scheduled chats:** a prompt that runs on a schedule and leaves its reply in a chat.",
        "**Usage and cost** per reply and per chat.",
        "**Side questions:** ask about part of a reply without derailing the chat; long messages fold.",
        "**Your MCP servers' tools in chats** in the desktop app.",
        "**Browser extension** for Chrome, with account sign-in and a side-panel chat.",
        "Code: sessions in their own git worktree, rewind, goal mode, background subagents, sessions that work together, `apply_patch` for multi-file edits, and comments on selected code.",
        "Code: a per-project sandbox you can turn on, plugins, team policies and spending limits.",
        "Desktop sign-in and sync, and remote control of Code from the web app.",
        "Flatpak, Snap and AUR packages for Linux, and a command sandbox on Windows.",
      ],
      improved: [
        "Code and chats write summaries ahead of time, so long conversations keep going without a pause.",
        "Messages sent while a search runs join that run.",
        "Each model is told its own name and where it runs.",
      ],
      fixed: ["The model picker's chips take clicks in the desktop app's window."],
    },
  },
  {
    slug: "2026-11-25-neuralgtr-desktop-and-code",
    date: "2026-11-25",
    version: "2026.11.25",
    title: "NeuralGTR Desktop and Code",
    summary:
      "The desktop app arrives with local models and Code, a coding agent with skills, hooks, MCP servers and a terminal, plus passkeys, background replies and a rebuilt voice mode.",
    sections: {
      new: [
        "**NeuralGTR Desktop** for macOS, Windows and Linux, with local models and automatic updates.",
        "**NeuralGTR Code:** an agent that reads, edits and runs your project, with slash commands, skills, hooks, MCP servers, subagents and a terminal in the Inspector.",
        "**Computer access** for Code and chats in the desktop app, asked about in a native dialog for every call.",
        "**Skills** in chats and Settings, and a way to write or change a skill with AI.",
        "**Passkeys** for accounts.",
        "**Background replies:** a reply runs to the end whatever happens to the tab.",
        "**Voice mode** rebuilt: better turn-taking, language detection, streaming speech you can talk over, and a natural voice cached on your device.",
        "Attach many files at once, zip archives, and files pasted or dropped anywhere on the page.",
        "A context meter, clickable questions in replies, and a card that offers a reload when a new version is out.",
      ],
      improved: [
        "Longer context windows for every hosted model, and longer replies by default.",
        "Questions about big files are answered from focused excerpts, and links and searches come only from what you typed.",
        "Model calls that come back malformed are repaired, and long tool results are kept whole.",
        "A clearer model picker with maker logos and **Best for** chat, coding and vision.",
      ],
      fixed: [
        "The sidebar's chat menu is drawn above the list, so it is never cut off.",
        "A new page starts with a blank chat, and deleting asks more clearly.",
      ],
    },
  },
  {
    slug: "2026-11-24-accounts-sync-and-visual-answers",
    date: "2026-11-24",
    version: "2026.11.24",
    title: "Optional accounts, encrypted sync and visual answers",
    summary:
      "Sign in only if you want to: sync chats encrypted per user, share and group chats, bring your own models, and get charts, tables and quizzes right in the chat.",
    sections: {
      new: [
        "**Optional accounts.** Guests need no account; signing in adds sync and sharing.",
        "**Account sync:** chats, projects, memories and settings, encrypted per user.",
        "**Bring your own model:** add API keys for providers or any OpenAI-compatible endpoint.",
        "**Shared and group chats**, a message queue, and the model picker in the message box.",
        "**Visual answers:** charts, tables, diagrams, quizzes and flashcards in the chat.",
        "**Memory** that adds, updates and forgets facts, recalls what's relevant and looks up earlier chats.",
        "Date, time and location context, and a question for your location only when a message needs it.",
      ],
      improved: [
        "Search answers stick to their sources: newest and most relevant results first, sources behind a button, fewer needless searches, and figures and names checked against the pages.",
        "Chats are named from what they are about.",
      ],
      fixed: ["A reply that starts repeating the same line or list item is ended."],
    },
  },
  {
    slug: "2026-11-17-black-and-white-redesign",
    date: "2026-11-17",
    version: "2026.11.17",
    title: "A plain black and white redesign",
    summary: "The app is redesigned in plain black and white, Settings is a full page, and chats move in and out of projects.",
    sections: {
      improved: [
        "A calmer, plain black and white look across the app.",
        "**Settings** is a full page instead of a dialog.",
        "Move an existing chat into a project, or back out, from the chat's options menu.",
      ],
    },
  },
  {
    slug: "2026-11-10-search-tools-and-voice",
    date: "2026-11-10",
    version: "2026.11.10",
    title: "Web search, tools, memory and voice",
    summary:
      "Chats can search the web with cited sources, run Python in your browser, remember things, read your files and talk with you.",
    sections: {
      new: [
        "**Web search** with cited sources, on a self-hosted search engine.",
        "**Tools:** Python in your browser, memory, images and folders as input, and long documents read in excerpts.",
        "**Think** mode for harder questions.",
        "**Private chats:** not saved, not in history, no memory, gone when you leave.",
        "**Projects**, message versions, a live preview for HTML, and deep research.",
        "**Canvas:** a side editor the model writes and edits in.",
        "**Voice mode** and speech-to-text on your own computer.",
        "Document search that combines keywords and meaning.",
      ],
      improved: ["Faster search replies.", "Server errors show as plain text with a hint, not `[object Object]`."],
      fixed: ["A chat keeps working after a cut-off tool call, and one failed request no longer shows **Offline**."],
    },
  },
  {
    slug: "2026-11-09-first-release",
    date: "2026-11-09",
    version: "2026.11.09",
    title: "The first NeuralGTR chat",
    summary: "The first version of the NeuralGTR chat in your browser, over an OpenAI-compatible API.",
    sections: {
      new: [
        "A chat app in your browser that talks to any OpenAI-compatible server.",
        "Code highlighting, math, pinned chats, export and read-aloud.",
        "File attachments.",
      ],
    },
  },
];
