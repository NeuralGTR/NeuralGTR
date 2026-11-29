import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";

import { ENGINES, FEATURES, KEYS, PRODUCTS, PROMISES, RIVALS } from "@/components/site/content";
import { EngineMark, Eyebrow, Heading, MoreLink, PRODUCT_LOOK, SiteIcon, Section, Tick, wrap } from "@/components/site/parts";
import { Person } from "@/components/site/people";
import { Reveal } from "@/components/site/reveal";
import { CodeScene, HeroScene, LocalModelScene, RoutesScene, SearchScene } from "@/components/site/scenes";
import { Actions, EndCta, Status } from "@/components/site/shell";
import { RivalMark } from "@/components/site/rival-mark";
import { ProviderLogo } from "@/components/ui/provider-logos";
import { SOURCE_URL } from "@/lib/site";

export const metadata: Metadata = {
  title: "NeuralGTR · Your private AI workspace, for every model",
};

/** A feature told in two columns: the words on one side, the app doing it on the other (sides alternate). */
function Row({ eyebrow, title, children, more, scene, flip = false }: { eyebrow: string; title: string; children: ReactNode; more: [string, string]; scene: ReactNode; flip?: boolean }) {
  return (
    <div className="grid items-center gap-10 lg:grid-cols-[0.85fr_1.15fr] lg:gap-16">
      <Reveal className={flip ? "lg:order-2" : ""}>
        <Eyebrow>{eyebrow}</Eyebrow>
        <h3 className="site-display mt-4 text-[2rem] text-balance sm:text-5xl">{title}</h3>
        <div className="mt-5 space-y-4 text-lg leading-8 text-[var(--site-muted)] text-pretty">{children}</div>
        <div className="mt-8">
          <MoreLink href={more[0]}>{more[1]}</MoreLink>
        </div>
      </Reveal>
      <Reveal delay={0.1}>{scene}</Reveal>
    </div>
  );
}

/**
 * The website's home page (docs/product/web.md#website): what NeuralGTR is, the app at work, then a short tour that
 * links to the pages with the details. The app itself is at /app; the desktop app's / goes there (lib/surface.ts).
 */
export default function HomePage() {
  return (
    <>
      <section className={`${wrap} flex flex-col items-center pt-16 text-center sm:pt-24`}>
        {/* Only once the repository is public: until then nothing may call the code open source (lib/site.ts). */}
        {SOURCE_URL && (
          <a href={SOURCE_URL} className="mb-7 inline-flex items-center gap-2 rounded-full bg-[var(--site-fill)] px-4 py-1.5 text-sm hover:bg-[var(--site-fill-2)]">
            Open source, AGPL-3.0
            <SiteIcon name="arrow" size={1.5} />
          </a>
        )}
        <h1 className="site-display max-w-4xl text-[2.75rem] text-balance sm:text-7xl">Run AI on your own computer.</h1>
        <p className="mt-6 max-w-2xl text-lg leading-8 text-pretty sm:text-[1.375rem] sm:leading-9">
          Chat and code with open models that run on your machine.{" "}
          <span className="text-[var(--site-muted)]">Documents, web search and voice built in. Need a bigger model? Use your own key, or ours.</span>
        </p>
        <div className="mt-10 flex w-full flex-col justify-center gap-3 sm:w-auto sm:flex-row">
          <Actions />
        </div>
      </section>

      <section className={`${wrap} mt-16 sm:mt-20`}>
        <div data-tint="sand" className="site-box relative overflow-hidden px-3 pt-8 sm:px-10 sm:pt-14 lg:px-40">
          <Person name="wave" delay={0} className="site-sway absolute bottom-0 left-6 hidden h-80 w-auto lg:block" />
          <Person name="sit" delay={-1.6} className="site-sway absolute right-4 bottom-0 hidden h-64 w-auto lg:block" />
          <div className="relative -mb-px translate-y-px">
            <HeroScene />
          </div>
        </div>
      </section>

      <section aria-label="Works with" className="mt-16 overflow-hidden py-2">
        <p className="mb-5 text-center text-sm text-[var(--site-muted)]">Works with the models and servers you already use</p>
        <div className="site-marquee gap-3">
          {[0, 1].map((copy) => (
            <div key={copy} className="flex shrink-0 gap-3 pr-3" aria-hidden={copy === 1}>
              {ENGINES.map((e) => (
                <span key={e.name} className="flex items-center gap-2 whitespace-nowrap rounded-full bg-[var(--site-panel)] px-4 py-2 text-sm">
                  <EngineMark engine={e} /> {e.name}
                </span>
              ))}
              {KEYS.map((k) => (
                <span key={k.kind} className="flex items-center gap-2 whitespace-nowrap rounded-full bg-[var(--site-panel)] px-4 py-2 text-sm">
                  <ProviderLogo kind={k.kind} size={15} /> {k.name}
                </span>
              ))}
            </div>
          ))}
        </div>
      </section>

      <section className={`${wrap} py-28 text-center sm:py-40`}>
        <Reveal>
          <p className="site-display mx-auto max-w-4xl text-[2.5rem] text-balance sm:text-7xl">
            Your models. Your keys.
            <br />
            <span className="text-[var(--site-muted)]">Your computer.</span>
          </p>
        </Reveal>
      </section>

      <div className={`${wrap} space-y-28 sm:space-y-40`}>
        <Row
          eyebrow="Local models"
          title="Models that run on your machine."
          more={["/products/desktop", "The desktop app"]}
          scene={<LocalModelScene />}
        >
          <p>Pick a recommended model and the desktop app downloads and starts it. Your chats never leave the computer, and it works offline.</p>
          <p>Any GGUF from Hugging Face runs too, or connect the Ollama or LM Studio server you already have.</p>
        </Row>
        <Row
          flip
          eyebrow="Every model"
          title="Any provider, with your own key."
          more={["/how-it-works", "How it works"]}
          scene={<RoutesScene />}
        >
          <p>Add a key for OpenAI, Anthropic, Gemini, OpenRouter or any OpenAI-compatible server, next to the models on your computer and the free hosted ones.</p>
          <p>Switch for any chat. The app always shows which model you&apos;re using, and where your messages go.</p>
        </Row>
        <Row eyebrow="Code" title="An agent that works in your projects." more={["/products/code", "NeuralGTR Code"]} scene={<CodeScene />}>
          <p>It reads, edits and tests your code, and saves checkpoints you can rewind to. You decide what it may do without asking.</p>
          <p>In the desktop app, in your terminal with ngtr, and with whichever model you choose.</p>
        </Row>
        <Row flip eyebrow="Built in" title="Search, documents and voice." more={["/features", "Every feature"]} scene={<SearchScene />}>
          <p>Answers from the web cite their sources with numbers you can click. Long PDFs are searched in full, and you can talk instead of type.</p>
        </Row>
      </div>

      <Section className="mt-12">
        <Reveal>
          <Heading eyebrow="Products" title="One workspace, wherever you work." center>
            The same models, chats and settings in each.
          </Heading>
        </Reveal>
        <ul className="mt-14 grid gap-4 sm:grid-cols-2 lg:grid-cols-6">
          {PRODUCTS.map((p, i) => {
            const look = PRODUCT_LOOK[p.id];
            return (
              <li key={p.id} className={`flex ${i < 2 ? "lg:col-span-3" : "lg:col-span-2"}`}>
                <Link href={`/products/${p.id}`} data-tint={look.tint} className="site-box site-raise group flex w-full overflow-hidden">
                  <span className="flex min-w-0 flex-1 flex-col p-6 sm:p-7">
                    <SiteIcon name={p.icon} size={3} />
                    <span className="site-display mt-6 text-2xl">{p.name}</span>
                    <span className="mt-2 flex-1 text-[15px] leading-6 text-[var(--site-muted)]">{p.line}</span>
                    <span className="mt-6">
                      <Status product={p} />
                    </span>
                  </span>
                  {i < 2 && <Person name={look.person} className="mt-6 -mb-3 hidden h-56 w-auto shrink-0 self-end pr-4 sm:block" />}
                </Link>
              </li>
            );
          })}
          <li className="flex sm:col-span-2 lg:col-span-6">
            <Link href="/features" className="site-box site-raise group flex w-full flex-col gap-6 p-6 sm:p-7 lg:flex-row lg:items-center">
              <span className="site-display shrink-0 text-2xl">In every product</span>
              <span className="flex flex-1 flex-wrap gap-2">
                {FEATURES.map((f) => (
                  <span key={f.title} className="inline-flex items-center gap-2 rounded-full bg-[var(--site-bg)] px-3.5 py-2 text-sm">
                    <SiteIcon name={f.icon} size={2} /> {f.title}
                  </span>
                ))}
              </span>
              <SiteIcon name="arrow" size={3} className="transition-transform duration-200 group-hover:translate-x-1" />
            </Link>
          </li>
        </ul>
      </Section>

      <section className={wrap}>
        <div className="site-invert grid gap-12 overflow-hidden rounded-[var(--site-radius)] px-6 pt-14 sm:px-12 sm:pt-20 lg:grid-cols-[1fr_1.2fr]">
          <Reveal className="flex flex-col">
            <Heading eyebrow="Privacy" title="Private by default.">
              Your chats are yours. These are promises the app keeps today.
            </Heading>
            <div className="mt-8">
              <MoreLink href="/privacy">How we handle your data</MoreLink>
            </div>
            <Person name="shades" className="mt-12 hidden h-56 w-auto self-start lg:block" />
          </Reveal>
          <ul className="grid content-start gap-3 pb-14 sm:grid-cols-2 sm:pb-20">
            {PROMISES.slice(0, 4).map((p, i) => (
              <li key={p.title}>
                <Reveal delay={i * 0.08} className="site-box h-full p-6">
                  <ul>
                    <Tick>
                      <b className="font-semibold">{p.title}</b>
                    </Tick>
                  </ul>
                  <p className="mt-2 pl-8 text-[15px] leading-6 text-[var(--site-muted)]">{p.body}</p>
                </Reveal>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <Section>
        <div className="grid items-center gap-10 lg:grid-cols-[1fr_1fr]">
          <Reveal>
            <Heading eyebrow="Compare" title="Local and cloud models, in one free app.">
              How NeuralGTR stands next to the apps you may use today, checked against their own pages.
            </Heading>
            <div className="mt-8">
              <MoreLink href="/compare">See the comparison</MoreLink>
            </div>
          </Reveal>
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {RIVALS.map((r) => (
              <li key={r.name} className="site-box flex flex-col items-center gap-3 p-5">
                <RivalMark rival={r} />
                <span className="text-sm text-[var(--site-muted)]">vs {r.name}</span>
              </li>
            ))}
          </ul>
        </div>
      </Section>

      <EndCta />
    </>
  );
}
