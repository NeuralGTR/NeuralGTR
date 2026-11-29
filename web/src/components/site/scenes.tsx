"use client";

import { type ReactNode, useEffect, useRef, useState, useSyncExternalStore } from "react";

import { LogoMark } from "@/components/ui/icons";
import { ProviderLogo } from "@/components/ui/provider-logos";
import { RECOMMENDED_MODELS } from "@/lib/models/local-models";

import { SiteIcon, type SiteIconName } from "./parts";

/**
 * The website's animated scenes (docs/product/web.md#website): short looping clips of real NeuralGTR flows, drawn in
 * code instead of recorded, so they follow the theme, stay sharp, weigh nothing and never show a feature the app
 * doesn't have. Text in them is sample content; the steps, controls and labels match the app.
 *
 * Each scene is a function of time `t` (ms into its loop). It plays only while on screen, can be paused, and shows
 * its last frame, still, with reduced motion or before the page's script runs.
 */

const REDUCED = "(prefers-reduced-motion: reduce)";
const subscribeReduced = (cb: () => void) => {
  const m = matchMedia(REDUCED);
  m.addEventListener("change", cb);
  return () => m.removeEventListener("change", cb);
};

function useLoop(duration: number, still: number) {
  const ref = useRef<HTMLElement>(null);
  const elapsed = useRef(0);
  const [t, setT] = useState(still);
  // null: play unless the system asks for reduced motion; true/false once the viewer presses the button.
  const [choice, setChoice] = useState<boolean | null>(null);
  const reduced = useSyncExternalStore(
    subscribeReduced,
    () => matchMedia(REDUCED).matches,
    () => false,
  );
  const running = choice ?? !reduced;

  useEffect(() => {
    const el = ref.current;
    if (!el || !running) return;
    let raf = 0;
    let last = 0;
    let shown = 0;
    let visible = false;
    const tick = (now: number) => {
      raf = 0;
      if (!visible) return;
      if (last) elapsed.current += Math.min(now - last, 100);
      last = now;
      // About 30 frames a second: smooth, without re-rendering on every display frame.
      if (now - shown > 33) {
        shown = now;
        setT(elapsed.current % duration);
      }
      raf = requestAnimationFrame(tick);
    };
    const io = new IntersectionObserver(([e]) => {
      visible = e.isIntersecting;
      last = 0;
      if (visible && !raf) raf = requestAnimationFrame(tick);
    });
    io.observe(el);
    return () => {
      io.disconnect();
      cancelAnimationFrame(raf);
    };
  }, [running, duration]);

  return { ref, t, running, toggle: () => setChoice(!running) };
}

/** A window that plays `children(t)` on a loop, with a pause button in its title bar. */
function Scene({
  title,
  label,
  duration,
  still = duration - 1000,
  invert = false,
  className = "",
  children,
}: {
  title: ReactNode;
  label: string;
  duration: number;
  still?: number;
  invert?: boolean;
  className?: string;
  children: (t: number) => ReactNode;
}) {
  const { ref, t, running, toggle } = useLoop(duration, still);
  return (
    <figure ref={ref} className={`site-box site-strong overflow-hidden rounded-[1.25rem] text-left ${invert ? "site-invert" : "site-scene"} ${className}`}>
      <div className="flex h-10 items-center gap-1.5 border-b border-[var(--site-line)] px-4">
        <span className="size-2.5 rounded-full bg-[var(--site-fill-2)]" />
        <span className="size-2.5 rounded-full bg-[var(--site-fill-2)]" />
        <span className="size-2.5 rounded-full bg-[var(--site-fill-2)]" />
        <span className="ml-2 min-w-0 flex-1 truncate text-center text-xs text-[var(--site-muted)]">{title}</span>
        <button
          type="button"
          onClick={toggle}
          aria-label={running ? "Pause the animation" : "Play the animation"}
          className="-mr-1 flex size-7 shrink-0 items-center justify-center rounded-full text-[var(--site-muted)] hover:bg-[var(--site-fill)] hover:text-[var(--site-text)]"
        >
          <SiteIcon name={running ? "pause" : "play"} size={2} />
        </button>
      </div>
      <figcaption className="sr-only">{label}</figcaption>
      <div aria-hidden className="relative">
        {children(t)}
      </div>
    </figure>
  );
}

// --- Timeline helpers. Times are in ms. ---

const clamp = (x: number) => Math.max(0, Math.min(1, x));
/** 0 → 1 between `a` and `b`. */
const prog = (t: number, a: number, b: number) => clamp((t - a) / (b - a));
/** The first characters of `s`, typed from `at` at `cps` characters a second. */
const typed = (s: string, t: number, at: number, cps = 28) => s.slice(0, Math.max(0, Math.floor(((t - at) * cps) / 1000)));
/** Text streaming in from `at`, split over `parts`: each part's visible slice. */
function stream(parts: string[], t: number, at: number, cps = 60): string[] {
  let n = Math.max(0, Math.floor(((t - at) * cps) / 1000));
  return parts.map((p) => {
    const s = p.slice(0, n);
    n = Math.max(0, n - p.length);
    return s;
  });
}
const done = (parts: string[], shown: string[]) => shown.every((s, i) => s.length === parts[i].length);

const muted = "text-[var(--site-muted)]";
const Caret = () => <span className="site-caret" />;

/** A progress bar filled to `p` (0-1). */
function Blocks({ p, className = "" }: { p: number; className?: string }) {
  return (
    <span className={`block h-1.5 overflow-hidden rounded-full bg-current/20 ${className}`}>
      <span className="block h-full rounded-full bg-current" style={{ width: `${Math.round(p * 100)}%` }} />
    </span>
  );
}

/** A spinner: a ring turning with time. */
function Spin({ t }: { t: number }) {
  return (
    <span
      className="size-3 shrink-0 rounded-full border-[1.5px] border-[var(--site-fill-2)] border-t-[var(--site-text)]"
      style={{ transform: `rotate(${(t * 0.4) % 360}deg)` }}
    />
  );
}

const Bubble = ({ children }: { children: ReactNode }) => (
  <div className="ml-auto w-fit max-w-[88%] rounded-2xl bg-[var(--site-fill)] px-3.5 py-2 text-[13px] leading-5">{children}</div>
);

/** A quiet tool line, like the app's: icon, what it did, a detail. */
function Step({ icon, children, detail, live = false, t = 0 }: { icon: SiteIconName; children: ReactNode; detail?: ReactNode; live?: boolean; t?: number }) {
  return (
    <p className={`flex items-center gap-2 text-[12px] ${muted}`}>
      {live ? <Spin t={t} /> : <SiteIcon name={icon} size={1.5} />}
      <span className="min-w-0 truncate text-[var(--site-text)]">{children}</span>
      {detail && <span className="shrink-0 text-[11px]">{detail}</span>}
    </p>
  );
}

function Chip({ children, strong = false }: { children: ReactNode; strong?: boolean }) {
  return (
    <span
      className={`inline-flex max-w-full rounded-full items-center gap-1.5 px-2 py-1 text-[11px] ${strong ? "bg-[var(--site-text)] text-[var(--site-bg)]" : "bg-[var(--site-fill)]"}`}
    >
      {children}
    </span>
  );
}

const Cite = ({ children }: { children: ReactNode }) => <span className="ml-1 rounded-sm bg-[var(--site-fill-2)] px-1 text-[10px]">{children}</span>;

// --- The scenes. ---

const LOCAL = RECOMMENDED_MODELS[1];
const HERO_Q = "Which clauses limit our liability, and what are the caps?";
const HERO_A = [
  "Three clauses limit it. ",
  "12.1 caps total liability at the fees paid in the last 12 months. ",
  "12.3 excludes indirect and lost-profit damages. ",
  "14.2 carves out data breaches, capped at three times the annual fees.",
];

/** The hero: a question about a private contract, answered by a model on this computer with Wi-Fi off. */
export function HeroScene() {
  return (
    <Scene
      duration={16000}
      title={
        <>
          NeuralGTR <span className={muted}>· offline</span>
        </>
      }
      label={`A chat in the desktop app with Wi-Fi off: a question about a 38-page contract, answered with page citations by ${LOCAL.name} running on the computer.`}
    >
      {(t) => {
        const sent = t > 3200;
        const a = stream(HERO_A, t, 5200, 55);
        const cites = ["", "p. 21", "p. 22", "p. 27"];
        return (
          <div className="flex min-h-[340px] sm:min-h-[380px]">
            <aside className={`hidden w-44 shrink-0 border-r border-[var(--site-line)] bg-[var(--site-sunk)] p-3 text-[12px] md:block ${muted}`}>
              <p className="mb-4 flex items-center gap-2 text-[var(--site-text)]">
                <LogoMark size={14} /> <span className="font-medium">NeuralGTR</span>
              </p>
              <p className="px-2 py-1 text-[var(--site-text)]">+ New chat</p>
              <p className="px-2 py-1">Code</p>
              <p className="mt-4 px-2 text-[11px] opacity-70">Today</p>
              <p className="rounded-md bg-[var(--site-fill)] px-2 py-1 text-[var(--site-text)]">Supplier contract</p>
              <p className="px-2 py-1">Q3 by region</p>
              <p className="px-2 py-1">CSV importer</p>
            </aside>
            <div className="flex min-w-0 flex-1 flex-col p-4 sm:p-5">
              <div className="flex-1 space-y-4">
                {sent && (
                  <Bubble>
                    <span className={`mb-1.5 flex w-fit items-center gap-1.5 bg-[var(--site-bg)] px-1.5 py-0.5 text-[10px] ${muted}`}>
                      <SiteIcon name="doc" size={1.5} /> supplier-agreement.pdf · 38 pages
                    </span>
                    {HERO_Q}
                  </Bubble>
                )}
                {t > 3600 && t < 5200 && (
                  <Step icon="doc" live t={t}>
                    Reading supplier-agreement.pdf
                  </Step>
                )}
                {t >= 5200 && (
                  <Step icon="check" detail="38 pages">
                    Read supplier-agreement.pdf
                  </Step>
                )}
                {t >= 5200 && (
                  <div className="space-y-1.5 text-[13px] leading-5">
                    {a.map((s, i) =>
                      s ? (
                        <p key={i}>
                          {i > 0 ? <b>{s.slice(0, 4)}</b> : null}
                          {i > 0 ? s.slice(4) : s}
                          {s.length === HERO_A[i].length && cites[i] && <Cite>{cites[i]}</Cite>}
                          {s.length < HERO_A[i].length && <Caret />}
                        </p>
                      ) : null,
                    )}
                  </div>
                )}
              </div>
              <div className="mt-4 flex items-center gap-2 rounded-xl border border-[var(--site-line)] bg-[var(--site-panel)] px-3 py-2 shadow-[2px_2px_0_0_rgb(0_0_0/0.08)]">
                <span className="min-w-0 flex-1 truncate text-[12px]">
                  {sent ? <span className={muted}>Ask anything</span> : typed(HERO_Q, t, 300, 24) || <span className={muted}>Ask anything</span>}
                  {!sent && t > 300 && <Caret />}
                </span>
                <Chip>
                  <span className="site-pulse size-1.5 rounded-full bg-current" /> <span className="truncate">This computer</span>
                </Chip>
              </div>
            </div>
          </div>
        );
      }}
    </Scene>
  );
}

const ROUTE_STEPS: { chip: ReactNode; dest: number; where: string }[] = [
  {
    chip: (
      <>
        <SiteIcon name="computer" size={1.5} /> This computer · {LOCAL.name}
      </>
    ),
    dest: 0,
    where: "Stays on this computer.",
  },
  {
    chip: (
      <>
        <ProviderLogo kind="openai" size={12} /> Your key · OpenAI
      </>
    ),
    dest: 1,
    where: "Goes to OpenAI, with your own key.",
  },
  {
    chip: (
      <>
        <SiteIcon name="globe" size={1.5} /> Hosted · free
      </>
    ),
    dest: 2,
    where: "Goes to our servers. Not trained on, not logged.",
  },
];
const DESTS: { icon: SiteIconName; name: string; note: string }[] = [
  { icon: "computer", name: "Your computer", note: "llama.cpp, Ollama, LM Studio" },
  { icon: "key", name: "A provider you pick", note: "With your own API key" },
  { icon: "globe", name: "NeuralGTR hosted", note: "Open models, free" },
];

/** The three routes: the model picker switches, and the message goes where the chip says. */
export function RoutesScene() {
  const each = 4500;
  return (
    <Scene
      duration={each * 3}
      still={600 + 2600}
      title="Model picker"
      label="The model picker switches between a model on this computer, a provider with your own key, and NeuralGTR's hosted models; each time, the message goes only to the place the picker shows."
    >
      {(t) => {
        const i = Math.floor(t / each) % 3;
        const local = t % each;
        const step = ROUTE_STEPS[i];
        const p = prog(local, 900, 2600);
        return (
          <div className="space-y-4 p-4 sm:p-5">
            <div className="flex flex-wrap items-center gap-2">
              <Bubble>Summarize this contract in five points.</Bubble>
            </div>
            <div className="flex items-center gap-2">
              <span className={`text-[11px] ${muted}`}>Model</span>
              <span key={i} className={local < 500 ? "opacity-40" : ""}>
                <Chip strong>{step.chip}</Chip>
              </span>
            </div>
            <ul className="grid gap-2 sm:grid-cols-3">
              {DESTS.map((d, j) => {
                const active = j === step.dest;
                return (
                  <li key={d.name} className={`rounded-md px-3 py-3 ${active ? "bg-[var(--site-text)] text-[var(--site-bg)]" : `bg-[var(--site-fill)] ${muted}`}`}>
                    <p className="flex items-center gap-2 text-[13px] font-semibold">
                      <SiteIcon name={d.icon} size={2} /> {d.name}
                    </p>
                    <p className="mt-1 text-[11px] opacity-80">{d.note}</p>
                    <Blocks p={active ? p : 0} className="mt-3" />
                  </li>
                );
              })}
            </ul>
            <p className="flex items-center gap-2 text-[12px]">
              <SiteIcon name="arrow" size={1.5} /> {p >= 1 ? step.where : "Sending…"}
            </p>
          </div>
        );
      }}
    </Scene>
  );
}

const CODE_DIFF = [
  { k: "-", s: '  const cells = line.split(",");' },
  { k: "+", s: "  const cells = parseCsvLine(line);" },
  { k: "+", s: '  // keeps "a, b" as one cell' },
];
const CODE_A = ["Fixed: quoted commas now stay in one cell. ", "All 12 tests pass."];

/** NeuralGTR Code: reads the project, edits with a diff, asks before running the tests, keeps a checkpoint. */
export function CodeScene() {
  return (
    <Scene
      duration={17000}
      title={
        <>
          Code <span className={muted}>· csv-importer</span>
        </>
      }
      label="NeuralGTR Code fixes a bug: it reads two files, edits one with a three-line diff, asks before running npm test, the 12 tests pass, and a checkpoint is saved to rewind to."
    >
      {(t) => {
        const a = stream(CODE_A, t, 11000, 45);
        const allowed = t > 7200;
        return (
          <div className="flex min-h-[360px]">
            <aside className={`hidden w-36 shrink-0 border-r border-[var(--site-line)] bg-[var(--site-sunk)] p-3 text-[11px] leading-6 md:block ${muted}`}>
              <p className="text-[10px] opacity-70">FILES</p>
              <p>src/</p>
              <p className={`pl-3 ${t > 3200 ? "text-[var(--site-text)]" : ""}`}>import.ts {t > 3200 && "●"}</p>
              <p className="pl-3">csv.ts</p>
              <p>tests/</p>
              <p className="pl-3">import.test.ts</p>
              <p>package.json</p>
            </aside>
            <div className="min-w-0 flex-1 space-y-2.5 p-4 sm:p-5">
              <Bubble>The importer drops rows with quoted commas. Fix it and run the tests.</Bubble>
              {t > 1400 && <Step icon="doc">Read src/import.ts</Step>}
              {t > 2200 && <Step icon="doc">Read tests/import.test.ts</Step>}
              {t > 3200 && (
                <div>
                  <Step icon="code" detail="+2 −1">
                    Edit src/import.ts
                  </Step>
                  <pre className="rounded-md site-mono mt-1.5 overflow-hidden bg-[var(--site-sunk)] p-2 text-[11px] leading-5">
                    {CODE_DIFF.map((d, i) =>
                      t > 3600 + i * 500 ? (
                        <span key={i} className={`block truncate ${d.k === "+" ? "bg-[var(--site-fill-2)]" : "line-through opacity-60"}`}>
                          {d.k} {d.s}
                        </span>
                      ) : null,
                    )}
                  </pre>
                </div>
              )}
              {t > 6000 && t < 7900 && (
                <div className="rounded-md flex flex-wrap items-center gap-2 bg-[var(--site-fill)] p-2 text-[12px]">
                  <span className="min-w-0 flex-1">
                    Run <code className="">npm test</code>?
                  </span>
                  <Chip strong={allowed}>Allow</Chip>
                  <Chip>Deny</Chip>
                </div>
              )}
              {t >= 7900 && (
                <Step icon={t > 9400 ? "check" : "terminal"} live={t < 9400} t={t} detail={t > 9400 ? "12 passed" : undefined}>
                  Ran npm test
                </Step>
              )}
              {t > 11000 && (
                <p className="pt-1 text-[13px] leading-5">
                  {a.join("")}
                  {!done(CODE_A, a) && <Caret />}
                </p>
              )}
              {t > 13000 && (
                <p className="flex items-center gap-2 pt-1 text-[11px]">
                  <Chip strong>Checkpoint 3</Chip>
                  <span className={muted}>Rewind to undo every change</span>
                </p>
              )}
            </div>
          </div>
        );
      }}
    </Scene>
  );
}

const CLI_CMD = 'ngtr "why does parse() fail on empty lines?"';
const CLI_A = ["Empty lines reached split() and made one empty cell. ", "parse() now skips them."];

/** ngtr in a terminal. */
export function TerminalScene() {
  return (
    <Scene invert duration={14000} title="~/parser — ngtr" label="The ngtr command in a terminal: asked why parse() fails on empty lines, it reads the file, searches the project, edits it, asks before running the tests, and explains the fix.">
      {(t) => {
        const a = stream(CLI_A, t, 8000, 45);
        const line = (at: number, node: ReactNode) => (t > at ? <p className="truncate">{node}</p> : null);
        return (
          <div className="min-h-[300px] space-y-1.5 p-4 text-[12px] leading-5 sm:p-5">
            <p className="truncate">
              <span className={muted}>~/parser $ </span>
              {typed(CLI_CMD, t, 300, 24)}
              {t < 2600 && <Caret />}
            </p>
            {line(
              3000,
              <>
                <span className={muted}>●</span> Read src/parse.ts
              </>,
            )}
            {line(
              3700,
              <>
                <span className={muted}>●</span> Search “parse(” <span className={muted}>· 6 matches</span>
              </>,
            )}
            {line(
              4500,
              <>
                <span className={muted}>●</span> Edit src/parse.ts <span className={muted}>+2</span>
              </>,
            )}
            {line(
              5400,
              <>
                <span className={muted}>?</span> Run npm test <span className={muted}>[y/N]</span> {t > 6100 ? "y" : <Caret />}
              </>,
            )}
            {line(6800, <>✓ 31 tests pass</>)}
            {t > 8000 && (
              <p className="pt-2 font-sans text-[13px]">
                {a.join("")}
                {!done(CLI_A, a) && <Caret />}
              </p>
            )}
            {t > 11500 && (
              <p className="pt-2">
                <span className={muted}>~/parser $ </span>
                <Caret />
              </p>
            )}
          </div>
        );
      }}
    </Scene>
  );
}

const PLANS = [
  { name: "Starter", price: "$2", gb: "100 GB" },
  { name: "Pro", price: "$10", gb: "1 TB" },
  { name: "Team", price: "$12", gb: "2 TB" },
];
const EXT_Q = "Which plan gives the most storage per dollar?";
const EXT_A = ["Team: 2 TB for $12, about 170 GB per dollar. ", "Pro gives 100 GB and Starter 50 GB per dollar."];

/** The Chrome extension: the side panel asks before reading a new site, then reads the page. */
export function BrowserScene() {
  return (
    <Scene
      duration={16000}
      title="plans.example"
      label="The Chrome extension's side panel: asked which plan gives the most storage per dollar, it asks to read the site, reads the three plans on the page, and answers."
    >
      {(t) => {
        const looking = t > 4400 && t < 8400 ? Math.floor((t - 4400) / 1300) : -1;
        const a = stream(EXT_A, t, 8600, 45);
        return (
          <div className="grid min-h-[340px] sm:grid-cols-[1fr_15rem]">
            <div className="border-b border-[var(--site-fill-2)] p-4 sm:border-r sm:border-b-0 sm:p-5">
              <p className="site-display text-lg font-semibold">Pick a plan</p>
              <ul className="mt-4 grid grid-cols-3 gap-2">
                {PLANS.map((p, i) => (
                  <li
                    key={p.name}
                    className={`rounded-md p-2 text-center text-[12px] sm:p-3 ${i === looking ? "bg-[var(--site-text)] text-[var(--site-bg)]" : "bg-[var(--site-fill)]"}`}
                  >
                    <p className="font-semibold">{p.name}</p>
                    <p className="mt-1 text-base">{p.price}</p>
                    <p className="opacity-75">{p.gb}</p>
                  </li>
                ))}
              </ul>
              <div className="mt-4 space-y-2 opacity-40">
                <span className="block h-2 w-4/5 bg-[var(--site-fill-2)]" />
                <span className="block h-2 w-3/5 bg-[var(--site-fill-2)]" />
              </div>
            </div>
            <div className="flex flex-col gap-2.5 bg-[var(--site-panel-2)] p-3">
              <p className="flex items-center gap-1.5 text-[11px]">
                <LogoMark size={12} /> Side panel
              </p>
              {t > 2600 ? <Bubble>{EXT_Q}</Bubble> : null}
              {t <= 2600 && (
                <p className="rounded-xl border border-[var(--site-line)] bg-[var(--site-panel)] px-2 py-1.5 text-[12px]">
                  {typed(EXT_Q, t, 300, 22)}
                  <Caret />
                </p>
              )}
              {t > 2900 && t < 4400 && (
                <div className="rounded-md space-y-2 bg-[var(--site-fill)] p-2 text-[12px]">
                  <p>Let NeuralGTR read plans.example?</p>
                  <div className="flex gap-2">
                    <Chip strong={t > 3800}>Allow once</Chip>
                    <Chip>No</Chip>
                  </div>
                </div>
              )}
              {t >= 4400 && (
                <Step icon={t < 8400 ? "browser" : "check"} live={t < 8400} t={t}>
                  {t < 8400 ? "Reading the page" : "Read the page"}
                </Step>
              )}
              {t > 8600 && (
                <p className="text-[12px] leading-5">
                  {a.join("")}
                  {!done(EXT_A, a) && <Caret />}
                </p>
              )}
            </div>
          </div>
        );
      }}
    </Scene>
  );
}

const gb = (bytes: number) => `${(bytes / 1e9).toFixed(1)} GB`;

/** Local models in the desktop app: Get downloads a recommended model, then it starts. */
export function LocalModelScene() {
  return (
    <Scene
      duration={13000}
      title="Settings → Local models"
      label={`The desktop app's local models: pressing Get on ${LOCAL.name} downloads it, starts it, and it is ready to use offline.`}
    >
      {(t) => {
        const p = prog(t, 1800, 7600);
        const state = t < 1500 ? "get" : t < 7600 ? "download" : t < 9000 ? "start" : "running";
        return (
          <div className="space-y-2 p-4 sm:p-5">
            <p className={`text-[11px] ${muted}`}>Recommended</p>
            {RECOMMENDED_MODELS.map((m) => {
              const it = m === LOCAL;
              return (
                <div key={m.file} className={`rounded-md flex flex-wrap items-center gap-x-3 gap-y-2 p-3 ${it ? "bg-[var(--site-fill)]" : "bg-[var(--site-panel-2)]"}`}>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[13px] font-semibold">{m.name}</p>
                    <p className={`truncate text-[11px] ${muted}`}>
                      {gb(m.size)} · {m.note}
                    </p>
                  </div>
                  {!it || state === "get" ? (
                    <Chip strong={it && t > 1000}>Get</Chip>
                  ) : state === "download" ? (
                    <span className="text-[11px]">{Math.round(p * 100)}%</span>
                  ) : state === "start" ? (
                    <span className="flex items-center gap-1.5 text-[11px]">
                      <Spin t={t} /> Starting
                    </span>
                  ) : (
                    <Chip strong>
                      <span className="site-pulse size-1.5 rounded-full bg-current" /> Running
                    </Chip>
                  )}
                  {it && state === "download" && <Blocks p={p} className="w-full" />}
                </div>
              );
            })}
            <p className="flex items-center gap-2 pt-2 text-[12px]">
              <SiteIcon name={state === "running" ? "check" : "arrow"} size={1.5} />
              {state === "running" ? "Ready. Works with the network off." : "Downloads from Hugging Face, runs on this computer."}
            </p>
          </div>
        );
      }}
    </Scene>
  );
}

// --- Small scenes for the features page. ---

const SEARCH_A = ["The 2026 eclipse crosses northern Spain on 12 August ", "[1]", ", total in León, Burgos and Valencia ", "[2]", "."];

export function SearchScene() {
  return (
    <Scene duration={11000} title="Web search" label="A question answered with web search: three sources appear, and the answer cites them with numbers.">
      {(t) => {
        const a = stream(SEARCH_A, t, 4200, 50);
        return (
          <div className="min-h-[220px] space-y-2.5 p-4">
            <Bubble>When is the eclipse in Spain?</Bubble>
            {t > 800 && (
              <Step icon="search" live={t < 3800} t={t} detail={t >= 3800 ? "3 sources" : undefined}>
                Searched the web
              </Step>
            )}
            <div className="flex gap-1.5">
              {["timeanddate", "ign.es", "nasa.gov"].map((s, i) =>
                t > 1600 + i * 600 ? (
                  <Chip key={s}>
                    <span className="bg-[var(--site-text)] px-1 text-[var(--site-bg)]">{i + 1}</span> {s}
                  </Chip>
                ) : null,
              )}
            </div>
            {t > 4200 && (
              <p className="text-[12px] leading-5">
                {a.map((s, i) => (s.startsWith("[") ? s.length === 3 && <Cite key={i}>{s[1]}</Cite> : <span key={i}>{s}</span>))}
                {!done(SEARCH_A, a) && <Caret />}
              </p>
            )}
          </div>
        );
      }}
    </Scene>
  );
}

const BARS = [
  ["N", 0.55],
  ["S", 0.8],
  ["E", 0.42],
  ["W", 0.68],
] as const;

export function ChartScene() {
  return (
    <Scene duration={9000} title="Charts" label="A reply drawn as a bar chart of sales by region, with the bars growing in.">
      {(t) => (
        <div className="min-h-[220px] space-y-3 p-4">
          <Bubble>Q3 sales by region, as a chart</Bubble>
          <div className="flex h-28 items-end gap-3 border-b border-l border-[var(--site-line)] px-3">
            {BARS.map(([k, v], i) => {
              const h = prog(t, 1200 + i * 350, 2600 + i * 350) * v;
              return (
                <div key={k} className="flex flex-1 flex-col items-center justify-end gap-1">
                  <span className="w-full rounded-t-md bg-[var(--site-text)]" style={{ height: `${h * 100}px` }} />
                </div>
              );
            })}
          </div>
          <div className="flex gap-3 px-3 text-[11px]">
            {BARS.map(([k]) => (
              <span key={k} className="flex-1 text-center">
                {k}
              </span>
            ))}
          </div>
        </div>
      )}
    </Scene>
  );
}

const VOICE_Q = "What's a good stretch for a stiff neck?";

export function VoiceScene() {
  return (
    <Scene duration={9000} title="Voice" label="Voice mode: the microphone level moves while you speak, and your words appear as text.">
      {(t) => {
        const talking = t > 600 && t < 4400;
        return (
          <div className="flex min-h-[220px] flex-col items-center justify-center gap-4 p-4">
            <div className="flex h-16 items-center gap-1.5">
              {Array.from({ length: 13 }, (_, i) => {
                const level = talking ? (Math.sin(t / 110 + i * 1.7) + Math.sin(t / 70 + i)) / 4 + 0.5 : 0.08;
                return <span key={i} className="w-1.5 rounded-full bg-[var(--site-text)]" style={{ height: `${Math.max(6, level * 64)}px` }} />;
              })}
            </div>
            <p className="min-h-10 text-center text-[13px]">
              {typed(VOICE_Q, t, 800, 11)}
              {talking && <Caret />}
            </p>
            <Chip strong={talking}>
              <SiteIcon name="mic" size={1.5} /> {talking ? "Listening" : t < 600 ? "Tap to talk" : "Answering"}
            </Chip>
          </div>
        );
      }}
    </Scene>
  );
}

export function MemoryScene() {
  const items = ["Prefers metric units", "Works in Berlin, CET", "Writing a book on bees"];
  return (
    <Scene duration={9000} title="Settings → Memory" label="The memory list: a new memory is added, and each one can be edited or deleted.">
      {(t) => (
        <div className="min-h-[220px] space-y-2 p-4">
          {items.map((m, i) =>
            t > 400 + i * 1500 ? (
              <div key={m} className={`rounded-md flex items-center gap-2 p-2 text-[12px] ${i === 2 && t < 6000 ? "bg-[var(--site-text)] text-[var(--site-bg)]" : "bg-[var(--site-fill)]"}`}>
                <SiteIcon name="bookmark" size={1.5} />
                <span className="min-w-0 flex-1 truncate">{m}</span>
                <span className="text-[10px] opacity-70">Edit · Delete</span>
              </div>
            ) : null,
          )}
          {t > 3400 && <p className={`pt-1 text-[11px] ${muted}`}>Off in private chats. Yours to see and change.</p>}
        </div>
      )}
    </Scene>
  );
}

export function DocsScene() {
  return (
    <Scene duration={9000} title="Documents" label="A 212-page PDF is searched in full: a progress bar fills page by page, then the matching passages are listed with page numbers.">
      {(t) => {
        const p = prog(t, 600, 4200);
        return (
          <div className="min-h-[220px] space-y-3 p-4">
            <Chip>
              <SiteIcon name="doc" size={1.5} /> annual-report.pdf · 212 pages
            </Chip>
            <Blocks p={p} />
            <p className={`text-[11px] ${muted}`}>{p < 1 ? `Searching page ${Math.max(1, Math.round(p * 212))} of 212` : "Searched all 212 pages"}</p>
            {t > 4600 &&
              ["Revenue grew 14% in Europe", "Headcount rose to 1,240", "Two new plants in Ohio"].map((s, i) =>
                t > 4600 + i * 500 ? (
                  <p key={s} className="flex items-center gap-2 text-[12px]">
                    <span className="min-w-0 flex-1 truncate">{s}</span>
                    <Cite>p. {[18, 64, 131][i]}</Cite>
                  </p>
                ) : null,
              )}
          </div>
        );
      }}
    </Scene>
  );
}

const PY = ["import pandas as pd", 'df = pd.read_csv("sales.csv")', 'df.groupby("region").total.sum()'];

export function PythonScene() {
  return (
    <Scene duration={10000} title="Python" label="Python running in the browser: three lines of pandas are written, run, and print totals per region.">
      {(t) => {
        const code = stream(PY, t, 500, 26);
        return (
          <div className="min-h-[220px] space-y-3 p-4 text-[11px] leading-5">
            <pre className="rounded-md overflow-hidden bg-[var(--site-sunk)] p-2">
              {code.map((s, i) => (
                <span key={i} className="block truncate">
                  {s}
                </span>
              ))}
            </pre>
            {t > 4400 && (
              <Step icon={t > 5400 ? "check" : "code"} live={t <= 5400} t={t} detail={t > 5400 ? "0.4 s, in this browser" : undefined}>
                Ran Python
              </Step>
            )}
            {t > 5600 && (
              <pre className="rounded-md bg-[var(--site-fill)] p-2">
                {["north   41,200", "south   58,900", "east    30,150"].map((r, i) => (t > 5600 + i * 300 ? <span key={r} className="block">{r}</span> : null))}
              </pre>
            )}
          </div>
        );
      }}
    </Scene>
  );
}
