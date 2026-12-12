"use client";

import { useTranslations } from "next-intl";
import { type ReactNode, useEffect, useRef, useState, useSyncExternalStore } from "react";

import { LogoMark } from "@/components/ui/icons";
import { ProviderLogo } from "@/components/ui/provider-logos";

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
  const tr = useTranslations("site.scenes");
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
          aria-label={running ? tr("pauseTheAnimation") : tr("playTheAnimation")}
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

/** The desktop app's recommended local models as the scene shows them (Settings → Models, desktop/src/local-rules.ts CURATED). */
const DEMO_MODELS = [
  { name: "Qwen3.5 4B", size: 3_030_000_000 },
  { name: "Qwen3.5 9B", size: 5_680_000_000 },
  { name: "Gemma 4 12B", size: 7_220_000_000 },
];
const LOCAL = DEMO_MODELS[1];
const HERO_Q = "Which clauses limit our liability, and what are the caps?";
const HERO_A = [
  "Three clauses limit it. ",
  "12.1 caps total liability at the fees paid in the last 12 months. ",
  "12.3 excludes indirect and lost-profit damages. ",
  "14.2 carves out data breaches, capped at three times the annual fees.",
];

/** The hero: a question about a private contract, answered by a model on this computer with Wi-Fi off. */
export function HeroScene() {
  const tr = useTranslations("site.scenes");
  return (
    <Scene
      duration={16000}
      title={
        <>
          {tr.rich("neuralgtrOffline", { span: (chunks) => <span className={muted}>{chunks}</span> })}
        </>
      }
      label={tr("aChatInThe", { name: LOCAL.name })}
    >
      {(t) => {
        const sent = t > 3200;
        const a = stream(HERO_A, t, 5200, 55);
        const cites = ["", "p. 21", "p. 22", "p. 27"];
        return (
          <div className="flex min-h-[340px] sm:min-h-[380px]">
            <aside className={`hidden w-44 shrink-0 border-r border-[var(--site-line)] bg-[var(--site-sunk)] p-3 text-[12px] md:block ${muted}`}>
              <p className="mb-4 flex items-center gap-2 text-[var(--site-text)]">
                <LogoMark size={14} /> <span className="font-medium">{tr("neuralgtr")}</span>
              </p>
              <p className="px-2 py-1 text-[var(--site-text)]">{tr("newChat")}</p>
              <p className="px-2 py-1">{tr("code")}</p>
              <p className="mt-4 px-2 text-[11px] opacity-70">{tr("today")}</p>
              <p className="rounded-md bg-[var(--site-fill)] px-2 py-1 text-[var(--site-text)]">{tr("supplierContract")}</p>
              <p className="px-2 py-1">{tr("q3ByRegion")}</p>
              <p className="px-2 py-1">{tr("csvImporter")}</p>
            </aside>
            <div className="flex min-w-0 flex-1 flex-col p-4 sm:p-5">
              <div className="flex-1 space-y-4">
                {sent && (
                  <Bubble>
                    <span className={`mb-1.5 flex w-fit items-center gap-1.5 bg-[var(--site-bg)] px-1.5 py-0.5 text-[10px] ${muted}`}>
                      <SiteIcon name="doc" size={1.5} /> {tr("supplierAgreementPdf38")}
                    </span>
                    {HERO_Q}
                  </Bubble>
                )}
                {t > 3600 && t < 5200 && (
                  <Step icon="doc" live t={t}>
                    {tr("readingSupplierAgreementPdf")}
                  </Step>
                )}
                {t >= 5200 && (
                  <Step icon="check" detail="38 pages">
                    {tr("readSupplierAgreementPdf")}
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
                  {sent ? <span className={muted}>{tr("askAnything")}</span> : typed(HERO_Q, t, 300, 24) || <span className={muted}>{tr("askAnything")}</span>}
                  {!sent && t > 300 && <Caret />}
                </span>
                <Chip>
                  <span className="truncate">{tr("thisComputer")}</span>
                </Chip>
              </div>
            </div>
          </div>
        );
      }}
    </Scene>
  );
}

/** The three routes: the model picker switches, and the message goes where the chip says. */
export function RoutesScene() {
  const tr = useTranslations("site.scenes");
  const each = 4500;
  const routes: { chip: ReactNode; dest: number; where: string }[] = [
    {
      chip: (
        <>
          <SiteIcon name="computer" size={1.5} /> {tr("routeOnThisComputer", { name: LOCAL.name })}
        </>
      ),
      dest: 0,
      where: tr("staysOnThisComputer"),
    },
    {
      chip: (
        <>
          <ProviderLogo kind="openai" size={12} /> {tr("routeYourKey")}
        </>
      ),
      dest: 1,
      where: tr("goesToOpenai"),
    },
    {
      chip: (
        <>
          <SiteIcon name="globe" size={1.5} /> {tr("routeHosted")}
        </>
      ),
      dest: 2,
      where: tr("goesToOurServers"),
    },
  ];
  const dests: { icon: SiteIconName; name: string; note: string }[] = [
    { icon: "computer", name: tr("destYourComputer"), note: "llama.cpp, Ollama, LM Studio" },
    { icon: "key", name: tr("destAProviderYouPick"), note: tr("destWithYourOwnApiKey") },
    { icon: "globe", name: tr("destNeuralgtrHosted"), note: tr("destOpenModelsFree") },
  ];
  return (
    <Scene
      duration={each * 3}
      still={600 + 2600}
      title={tr("modelPicker")}
      label={tr("theModelPickerSwitches")}
    >
      {(t) => {
        const i = Math.floor(t / each) % 3;
        const local = t % each;
        const step = routes[i];
        const p = prog(local, 900, 2600);
        return (
          <div className="space-y-4 p-4 sm:p-5">
            <div className="flex flex-wrap items-center gap-2">
              <Bubble>{tr("summarizeThisContractIn")}</Bubble>
            </div>
            <div className="flex items-center gap-2">
              <span className={`text-[11px] ${muted}`}>{tr("model")}</span>
              <span key={i} className={local < 500 ? "opacity-40" : ""}>
                <Chip strong>{step.chip}</Chip>
              </span>
            </div>
            <ul className="grid gap-2 sm:grid-cols-3">
              {dests.map((d, j) => {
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
              <SiteIcon name="arrow" size={1.5} /> {p >= 1 ? step.where : tr("sending")}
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
  const tr = useTranslations("site.scenes");
  return (
    <Scene
      duration={17000}
      title={
        <>
          {tr.rich("codeCsvImporter", { span: (chunks) => <span className={muted}>{chunks}</span> })}
        </>
      }
      label={tr("neuralgtrCodeFixesA")}
    >
      {(t) => {
        const a = stream(CODE_A, t, 11000, 45);
        const allowed = t > 7200;
        return (
          <div className="flex min-h-[360px]">
            <aside className={`hidden w-36 shrink-0 border-r border-[var(--site-line)] bg-[var(--site-sunk)] p-3 text-[11px] leading-6 md:block ${muted}`}>
              <p className="text-[10px] opacity-70">{tr("files")}</p>
              <p>{tr("src")}</p>
              <p className={`pl-3 ${t > 3200 ? "text-[var(--site-text)]" : ""}`}>{tr("importTs")} {t > 3200 && "●"}</p>
              <p className="pl-3">{tr("csvTs")}</p>
              <p>{tr("tests")}</p>
              <p className="pl-3">{tr("importTestTs")}</p>
              <p>{tr("packageJson")}</p>
            </aside>
            <div className="min-w-0 flex-1 space-y-2.5 p-4 sm:p-5">
              <Bubble>{tr("theImporterDropsRows")}</Bubble>
              {t > 1400 && <Step icon="doc">{tr("readSrcImportTs")}</Step>}
              {t > 2200 && <Step icon="doc">{tr("readTestsImportTest")}</Step>}
              {t > 3200 && (
                <div>
                  <Step icon="code" detail="+2 −1">
                    {tr("editSrcImportTs")}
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
                    {tr.rich("runNpmTest", { code: (chunks) => <code className="">{chunks}</code> })}
                  </span>
                  <Chip strong={allowed}>{tr("allow")}</Chip>
                  <Chip>{tr("deny")}</Chip>
                </div>
              )}
              {t >= 7900 && (
                <Step icon={t > 9400 ? "check" : "terminal"} live={t < 9400} t={t} detail={t > 9400 ? "12 passed" : undefined}>
                  {tr("ranNpmTest")}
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
                  <Chip strong>{tr("checkpoint3")}</Chip>
                  <span className={muted}>{tr("rewindToUndoEvery")}</span>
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
  const tr = useTranslations("site.scenes");
  return (
    <Scene invert duration={14000} title={tr("parserNgtr")} label={tr("theNgtrCommandIn")}>
      {(t) => {
        const a = stream(CLI_A, t, 8000, 45);
        const line = (at: number, node: ReactNode) => (t > at ? <p className="truncate">{node}</p> : null);
        return (
          <div className="min-h-[300px] space-y-1.5 p-4 text-[12px] leading-5 sm:p-5">
            <p className="truncate">
              <span className={muted}>{tr("parser")} </span>
              {typed(CLI_CMD, t, 300, 24)}
              {t < 2600 && <Caret />}
            </p>
            {line(
              3000,
              <>
                {tr.rich("readSrcParseTs", { span: (chunks) => <span className={muted}>{chunks}</span> })}
              </>,
            )}
            {line(
              3700,
              <>
                {tr.rich("searchParse6Matches", { span: (chunks) => <span className={muted}>{chunks}</span> })}
              </>,
            )}
            {line(
              4500,
              <>
                {tr.rich("editSrcParseTs", { span: (chunks) => <span className={muted}>{chunks}</span> })}
              </>,
            )}
            {line(
              5400,
              <>
                {tr.rich("runNpmTestY", { span: (chunks) => <span className={muted}>{chunks}</span> })} {t > 6100 ? tr("y") : <Caret />}
              </>,
            )}
            {line(6800, <>{tr("n31TestsPass")}</>)}
            {t > 8000 && (
              <p className="pt-2 font-sans text-[13px]">
                {a.join("")}
                {!done(CLI_A, a) && <Caret />}
              </p>
            )}
            {t > 11500 && (
              <p className="pt-2">
                <span className={muted}>{tr("parser")} </span>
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
  const tr = useTranslations("site.scenes");
  return (
    <Scene
      duration={16000}
      title={tr("plansExample")}
      label={tr("theChromeExtensionS")}
    >
      {(t) => {
        const looking = t > 4400 && t < 8400 ? Math.floor((t - 4400) / 1300) : -1;
        const a = stream(EXT_A, t, 8600, 45);
        return (
          <div className="grid min-h-[340px] sm:grid-cols-[1fr_15rem]">
            <div className="border-b border-[var(--site-fill-2)] p-4 sm:border-r sm:border-b-0 sm:p-5">
              <p className="site-display text-lg font-semibold">{tr("pickAPlan")}</p>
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
                <LogoMark size={12} /> {tr("sidePanel")}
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
                  <p>{tr("letNeuralgtrReadPlans")}</p>
                  <div className="flex gap-2">
                    <Chip strong={t > 3800}>{tr("allowOnce")}</Chip>
                    <Chip>{tr("no")}</Chip>
                  </div>
                </div>
              )}
              {t >= 4400 && (
                <Step icon={t < 8400 ? "browser" : "check"} live={t < 8400} t={t}>
                  {t < 8400 ? tr("readingThePage") : tr("readThePage")}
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
  const tr = useTranslations("site.scenes");
  return (
    <Scene
      duration={13000}
      title={tr("settingsLocalModels")}
      label={tr("theDesktopAppS", { name: LOCAL.name })}
    >
      {(t) => {
        const p = prog(t, 1800, 7600);
        const state = t < 1500 ? "get" : t < 7600 ? "download" : t < 9000 ? "start" : "running";
        return (
          <div className="space-y-2 p-4 sm:p-5">
            <p className={`text-[11px] ${muted}`}>{tr("recommended")}</p>
            {DEMO_MODELS.map((m) => {
              const it = m === LOCAL;
              return (
                <div key={m.name} className={`rounded-md flex flex-wrap items-center gap-x-3 gap-y-2 p-3 ${it ? "bg-[var(--site-fill)]" : "bg-[var(--site-panel-2)]"}`}>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[13px] font-semibold">{m.name}</p>
                    <p className={`truncate text-[11px] ${muted}`}>
                      {gb(m.size)}
                    </p>
                  </div>
                  {!it || state === "get" ? (
                    <Chip strong={it && t > 1000}>{tr("get")}</Chip>
                  ) : state === "download" ? (
                    <span className="text-[11px]">{Math.round(p * 100)}%</span>
                  ) : state === "start" ? (
                    <span className="flex items-center gap-1.5 text-[11px]">
                      <Spin t={t} /> {tr("starting")}
                    </span>
                  ) : (
                    <Chip strong>
                      {tr("running")}
                    </Chip>
                  )}
                  {it && state === "download" && <Blocks p={p} className="w-full" />}
                </div>
              );
            })}
            <p className="flex items-center gap-2 pt-2 text-[12px]">
              <SiteIcon name={state === "running" ? "check" : "arrow"} size={1.5} />
              {state === "running" ? tr("readyWorksWithThe") : tr("downloadsFromHuggingFace")}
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
  const tr = useTranslations("site.scenes");
  return (
    <Scene duration={11000} title={tr("webSearch")} label={tr("aQuestionAnsweredWith")}>
      {(t) => {
        const a = stream(SEARCH_A, t, 4200, 50);
        return (
          <div className="min-h-[220px] space-y-2.5 p-4">
            <Bubble>{tr("whenIsTheEclipse")}</Bubble>
            {t > 800 && (
              <Step icon="search" live={t < 3800} t={t} detail={t >= 3800 ? "3 sources" : undefined}>
                {tr("searchedTheWeb")}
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
  const tr = useTranslations("site.scenes");
  return (
    <Scene duration={9000} title={tr("charts")} label={tr("aReplyDrawnAs")}>
      {(t) => (
        <div className="min-h-[220px] space-y-3 p-4">
          <Bubble>{tr("q3SalesByRegion")}</Bubble>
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
  const tr = useTranslations("site.scenes");
  return (
    <Scene duration={9000} title={tr("voice")} label={tr("voiceModeTheMicrophone")}>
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
              <SiteIcon name="mic" size={1.5} /> {talking ? tr("listening") : t < 600 ? tr("tapToTalk") : tr("answering")}
            </Chip>
          </div>
        );
      }}
    </Scene>
  );
}

export function MemoryScene() {
  const tr = useTranslations("site.scenes");
  const items = ["Prefers metric units", "Works in Berlin, CET", "Writing a book on bees"];
  return (
    <Scene duration={9000} title={tr("settingsMemory")} label={tr("theMemoryListA")}>
      {(t) => (
        <div className="min-h-[220px] space-y-2 p-4">
          {items.map((m, i) =>
            t > 400 + i * 1500 ? (
              <div key={m} className={`rounded-md flex items-center gap-2 p-2 text-[12px] ${i === 2 && t < 6000 ? "bg-[var(--site-text)] text-[var(--site-bg)]" : "bg-[var(--site-fill)]"}`}>
                <SiteIcon name="bookmark" size={1.5} />
                <span className="min-w-0 flex-1 truncate">{m}</span>
                <span className="text-[10px] opacity-70">{tr("editDelete")}</span>
              </div>
            ) : null,
          )}
          {t > 3400 && <p className={`pt-1 text-[11px] ${muted}`}>{tr("offInPrivateChats")}</p>}
        </div>
      )}
    </Scene>
  );
}

export function DocsScene() {
  const tr = useTranslations("site.scenes");
  return (
    <Scene duration={9000} title={tr("documents")} label={tr("a212PagePdf")}>
      {(t) => {
        const p = prog(t, 600, 4200);
        return (
          <div className="min-h-[220px] space-y-3 p-4">
            <Chip>
              <SiteIcon name="doc" size={1.5} /> {tr("annualReportPdf212")}
            </Chip>
            <Blocks p={p} />
            <p className={`text-[11px] ${muted}`}>{p < 1 ? tr("searchingPageOf212", { max: Math.max(1, Math.round(p * 212)) }) : tr("searchedAll212Pages")}</p>
            {t > 4600 &&
              ["Revenue grew 14% in Europe", "Headcount rose to 1,240", "Two new plants in Ohio"].map((s, i) =>
                t > 4600 + i * 500 ? (
                  <p key={s} className="flex items-center gap-2 text-[12px]">
                    <span className="min-w-0 flex-1 truncate">{s}</span>
                    <Cite>{tr("p", { value: [18, 64, 131][i] })}</Cite>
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
  const tr = useTranslations("site.scenes");
  return (
    <Scene duration={10000} title={tr("python")} label={tr("pythonRunningInThe")}>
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
                {tr("ranPython")}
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

/**
 * A phone drawn in code in the shape of a current large iPhone (iPhone 17 Pro Max: 163.4 × 78 mm, even thin bezels,
 * the Dynamic Island, Action button and volume keys on the left, side button and Camera Control on the right). Drawn
 * rather than Apple's product images, whose terms cover showing App Store apps; the frame is a neutral metal so it
 * sits on light and dark pages, and the screen follows the theme.
 */
function IPhone({ time, children }: { time: string; children: ReactNode }) {
  const metal = "linear-gradient(90deg, #6f7277, #c9cbcf 12%, #8b8e93 50%, #c9cbcf 88%, #6f7277)";
  const key = (side: "left" | "right", top: string, height: string) => (
    <span
      className={`absolute w-[3px] ${side === "left" ? "-left-[2px] rounded-l-[2px]" : "-right-[2px] rounded-r-[2px]"}`}
      style={{ top, height, background: "linear-gradient(180deg, #9a9da2, #5d6065)" }}
    />
  );
  return (
    <div className="relative aspect-[78/163.4] w-[14.5rem] shrink-0 drop-shadow-xl">
      {key("left", "17%", "5%")}
      {key("left", "25%", "8.5%")}
      {key("left", "35.5%", "8.5%")}
      {key("right", "25.5%", "13%")}
      {key("right", "55%", "6.5%")}
      <div className="h-full rounded-[2.15rem] p-[2.5px]" style={{ background: metal }}>
        <div className="h-full rounded-[2rem] bg-[#060606] p-[7px]">
          <div className="relative flex h-full flex-col overflow-hidden rounded-[1.6rem] bg-[var(--site-panel)]">
            <span className="absolute top-[9px] left-1/2 h-[20px] w-[28%] -translate-x-1/2 rounded-full bg-black" />
            <div className="flex h-[38px] shrink-0 items-center justify-between px-4 pt-[2px] text-[11px] font-semibold tabular-nums">
              <span>{time}</span>
              <span className="flex items-center gap-[3px]">
                <svg width="13" height="9" viewBox="0 0 15 10" fill="currentColor" aria-hidden>
                  <rect x="0" y="7" width="2.6" height="3" rx="0.6" />
                  <rect x="4" y="5" width="2.6" height="5" rx="0.6" />
                  <rect x="8" y="2.5" width="2.6" height="7.5" rx="0.6" />
                  <rect x="12" y="0" width="2.6" height="10" rx="0.6" />
                </svg>
                <svg width="12" height="10" viewBox="0 0 13 10" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden>
                  <path d="M1 3.6a8 8 0 0 1 11 0M3 6a5 5 0 0 1 7 0" />
                  <circle cx="6.5" cy="8.6" r="0.9" fill="currentColor" stroke="none" />
                </svg>
                <svg width="19" height="9" viewBox="0 0 22 10" aria-hidden>
                  <rect x="0.5" y="0.5" width="18.5" height="9" rx="2.6" fill="none" stroke="currentColor" opacity="0.4" />
                  <rect x="2" y="2" width="13" height="6" rx="1.4" fill="currentColor" />
                  <rect x="20" y="3.3" width="1.5" height="3.4" rx="0.7" fill="currentColor" opacity="0.4" />
                </svg>
              </span>
            </div>
            <div className="flex min-h-0 flex-1 flex-col gap-2.5 px-3.5 pt-1 pb-6">{children}</div>
            <span className="absolute bottom-[6px] left-1/2 h-[4px] w-[36%] -translate-x-1/2 rounded-full bg-[var(--site-text)] opacity-80" />
          </div>
        </div>
      </div>
    </div>
  );
}

/** Code on a phone (docs/product/phone.md): the session list, a session waiting for an answer, Allow, the tests pass. */
export function PhoneScene() {
  const tr = useTranslations("site.scenes");
  return (
    <Scene duration={12000} title={tr("phoneTitle")} label={tr("phoneLabel")}>
      {(t) => {
        const open = t > 3000;
        const allowed = t > 6200;
        return (
          <div className="flex min-h-[360px] justify-center bg-[var(--site-sunk)] px-5 py-6">
            <IPhone time={tr("phoneTime")}>
              {!open ? (
                <>
                  <p className={`text-[11px] ${muted}`}>{tr("phoneSessions")}</p>
                  <div className={`rounded-md p-2.5 ${t > 2200 ? "bg-[var(--site-fill-2)]" : "bg-[var(--site-fill)]"}`}>
                    <p className="text-[13px] font-semibold">{tr("csvImporter")}</p>
                    <p className="mt-0.5 flex items-center gap-1.5 text-[11px]">
                      {tr("phoneWaiting")}
                    </p>
                  </div>
                  <div className="rounded-md bg-[var(--site-panel-2)] p-2.5">
                    <p className="text-[13px] font-semibold">{tr("supplierContract")}</p>
                    <p className={`mt-0.5 text-[11px] ${muted}`}>{tr("phoneFinished")}</p>
                  </div>
                </>
              ) : (
                <>
                  <p className="text-[13px] font-semibold">{tr("csvImporter")}</p>
                  <Step icon="code" detail="+2 −1">
                    {tr("editSrcImportTs")}
                  </Step>
                  {t < 7000 ? (
                    <div className="rounded-md space-y-2 bg-[var(--site-fill)] p-2 text-[12px]">
                      <p>{tr.rich("runNpmTest", { code: (chunks) => <code>{chunks}</code> })}</p>
                      <div className="flex gap-2">
                        <Chip strong={allowed}>{tr("allow")}</Chip>
                        <Chip>{tr("deny")}</Chip>
                      </div>
                    </div>
                  ) : (
                    <Step icon={t > 8600 ? "check" : "terminal"} live={t < 8600} t={t} detail={t > 8600 ? tr("phonePassed") : undefined}>
                      {tr("ranNpmTest")}
                    </Step>
                  )}
                  <p className="mt-auto rounded-xl border border-[var(--site-line)] px-2.5 py-1.5 text-[11px] text-[var(--site-muted)]">{tr("phoneSteer")}</p>
                </>
              )}
            </IPhone>
          </div>
        );
      }}
    </Scene>
  );
}

/** Local Anywhere (docs/product/local-anywhere.md): a phone asks, the computer's model writes, the answer lands on the phone. */
export function AnywhereScene() {
  const tr = useTranslations("site.scenes");
  return (
    <Scene duration={12000} title={tr("anywhereTitle")} label={tr("anywhereLabel")}>
      {(t) => {
        const sent = t > 1600;
        const writing = t > 3000 && t < 8600;
        const answer = tr("anywhereAnswer");
        const [a] = stream([answer], t, 3400, 26);
        return (
          <div className="flex min-h-[360px] flex-col items-center justify-center gap-4 bg-[var(--site-sunk)] px-5 py-6 sm:flex-row sm:gap-5">
            <IPhone time={tr("phoneTime")}>
              <p className="text-[12px] font-semibold">
                {tr("anywhereModel")} <span className={`font-normal ${muted}`}>{tr("anywhereOn")}</span>
              </p>
              {sent && <p className="ml-auto max-w-[88%] rounded-xl bg-[var(--site-fill)] px-2.5 py-1.5 text-[12px]">{tr("anywhereAsk")}</p>}
              {a && <p className="text-[12px] leading-5">{a}</p>}
            </IPhone>
            <div className="flex shrink-0 flex-row items-center gap-2 sm:flex-col">
              <span className="relative block h-px w-16 bg-[var(--site-line)] sm:w-14">
                {(sent && t < 3000) || writing ? (
                  <span
                    className="absolute -top-[3px] size-[7px] rounded-full bg-[var(--site-text)]"
                    style={{ left: `${(writing ? 1 - ((t / 700) % 1) : prog(t, 1600, 3000)) * 100}%` }}
                  />
                ) : null}
              </span>
              <span className={`flex items-center gap-1 text-[11px] ${muted}`}>
                <SiteIcon name="lock" size={1.25} /> {tr("anywhereLink")}
              </span>
            </div>
            <div className="w-full max-w-44 rounded-lg border border-[var(--site-line)] bg-[var(--site-panel)] p-3">
              <p className={`text-[11px] ${muted}`}>{tr("anywhereComputer")}</p>
              <p className="mt-1 text-[13px] font-semibold">{tr("anywhereModel")}</p>
              <div className="mt-2">
                <Step icon={writing ? "computer" : "check"} live={writing} t={t}>
                  {writing ? tr("anywhereWriting") : tr("anywhereReady")}
                </Step>
              </div>
            </div>
          </div>
        );
      }}
    </Scene>
  );
}

/**
 * Screen control in the desktop app (docs/product/desktop.md#screen-control): the model looks, clicks a cell and types,
 * while the screen's edges glow and the Pause / Stop bar sits at the top.
 */
export function ScreenScene() {
  const tr = useTranslations("site.scenes");
  const rows = [
    { label: tr("screenRent"), value: "1,450" },
    { label: tr("screenFood"), value: "612" },
    { label: tr("screenTravel"), value: "230" },
    { label: tr("screenBills"), value: "188" },
  ];
  return (
    <Scene
      duration={14000}
      title={tr.rich("screenTitle", { span: (chunks) => <span className={muted}>{chunks}</span> })}
      label={tr("screenLabel")}
    >
      {(t) => {
        const working = t > 1200 && t < 7600;
        // The cursor glides from the middle of the screen to the first empty cell, then down the column as it types.
        const row = Math.min(3, Math.max(0, Math.floor((t - 4000) / 750)));
        const glide = prog(t, 2600, 3600);
        // In px inside the sheet: from below it to the value column (rows are about 24 px under a 28 px title).
        const x = 40 + (80 - 40) * glide;
        const top = 150 + (36 + row * 24 - 150) * (t < 4000 ? glide : 1);
        const filled = (i: number) => t > 4000 + i * 750 + 500;
        const answer = tr("screenDone");
        const a = stream([answer], t, 8000, 50);
        return (
          <div className="flex min-h-[360px] flex-col">
            <div
              className="relative flex-1 bg-[var(--site-sunk)] p-4 transition-shadow duration-500 sm:p-6"
              style={{ boxShadow: working ? "inset 0 0 0 3px var(--site-text), inset 0 0 28px var(--site-fill-2)" : "none" }}
            >
              {working && (
                <div className="absolute top-2 left-1/2 z-10 flex -translate-x-1/2 items-center gap-1.5 rounded-full bg-[var(--site-panel)] px-2 py-1 text-[11px] shadow-sm">
                  <LogoMark size={12} />
                  <Chip>{tr("screenPause")}</Chip>
                  <Chip strong>{tr("screenStop")}</Chip>
                </div>
              )}
              <div className="relative mx-auto mt-9 max-w-sm">
                <div className="rounded-md overflow-hidden border border-[var(--site-line)] bg-[var(--site-panel)] text-[12px]">
                  <p className={`border-b border-[var(--site-line)] px-3 py-1.5 text-[11px] ${muted}`}>{tr("screenApp")}</p>
                  <div className="site-mono grid grid-cols-[1.6rem_1fr_1fr] text-[11px]">
                    {rows.map((r, i) => (
                      <div key={r.label} className="contents">
                        <span className={`border-b border-[var(--site-line)] px-1.5 py-1 ${muted}`}>{i + 4}</span>
                        <span className="border-b border-l border-[var(--site-line)] px-2 py-1">{r.label}</span>
                        <span
                          className={`border-b border-l border-[var(--site-line)] px-2 py-1 text-right ${t > 3600 && row === i && working ? "bg-[var(--site-fill-2)]" : ""}`}
                        >
                          {filled(i) ? r.value : ""}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
                {working && t > 2600 && (
                  <span className="pointer-events-none absolute" style={{ left: `${x}%`, top }}>
                    <svg width="14" height="18" viewBox="0 0 14 18" className="drop-shadow">
                      <path d="M1 1 L1 15 L5 11 L8 17 L10 16 L7 10 L13 10 Z" fill="var(--site-text)" stroke="var(--site-bg)" strokeWidth="1" />
                    </svg>
                    {t > 3600 && t < 4100 && <span className="absolute -top-2 -left-2 size-5 rounded-full border-2 border-[var(--site-text)] opacity-60" />}
                  </span>
                )}
              </div>
            </div>
            <div className="space-y-2 border-t border-[var(--site-line)] p-4">
              <Bubble>{tr("screenAsk")}</Bubble>
              {t > 1800 && <Step icon="computer">{tr("screenShot")}</Step>}
              {t > 3600 && <Step icon="check">{tr("screenClick")}</Step>}
              {t > 4000 && (
                <Step icon={t > 7200 ? "check" : "code"} live={t <= 7200} t={t}>
                  {tr("screenType")}
                </Step>
              )}
              {t > 8000 && (
                <p className="pt-1 text-[13px] leading-5">
                  {a[0]}
                  {a[0].length < answer.length && <Caret />}
                </p>
              )}
            </div>
          </div>
        );
      }}
    </Scene>
  );
}
