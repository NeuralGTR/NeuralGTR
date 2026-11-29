import type { Metadata } from "next";

import { ENGINES, FAQ, KEYS, ROUTES } from "@/components/site/content";
import { EngineMark, Heading, MoreLink, PageHero, SiteIcon, Section } from "@/components/site/parts";
import { LocalModelScene, RoutesScene } from "@/components/site/scenes";
import { EndCta } from "@/components/site/shell";
import { ProviderLogo } from "@/components/ui/provider-logos";

export const metadata: Metadata = {
  title: "How it works · NeuralGTR",
  description: "NeuralGTR is the app you chat and code in. The model that answers runs on your computer, at a provider you pick, or on our servers.",
};

const WAYS_IN = [
  ["Desktop app", "The full app for macOS, Windows and Linux, and the one that runs models on your computer."],
  ["Browser app", "The same app in any browser, with your own keys or our hosted models. Nothing to install."],
  ["Terminal and Chrome", "Extra ways in: ngtr and the Chrome extension connect to the desktop app on your computer, or to your account."],
];

export default function HowItWorksPage() {
  const local = FAQ.find((f) => f.q.startsWith("What do I need"))!;
  return (
    <>
      <PageHero icon="question" eyebrow="How it works" tint="sky" person="point" title="One app. You choose where the AI runs.">
        NeuralGTR is the app you chat and code in. The model that answers can run in one of three places; switch for any chat,
        and the app always shows which one you&apos;re using.
      </PageHero>

      <Section>
        <ol className="grid gap-8 md:grid-cols-3">
          {ROUTES.map((r, i) => (
            <li key={r.title} className="site-box flex flex-col p-6 sm:p-7">
              <span className="flex items-center justify-between">
                <span className="flex size-10 items-center justify-center rounded-full bg-[var(--site-text)] text-lg text-[var(--site-bg)]">{i + 1}</span>
                <SiteIcon name={r.icon} size={3} />
              </span>
              <h2 className="site-display mt-6 text-xl font-semibold">{r.title}</h2>
              <p className="mt-1 text-xs text-[var(--site-muted)]">{r.where}</p>
              <p className="mt-4 flex-1 text-sm leading-6">{r.body}</p>
              <p className="mt-6 rounded-2xl bg-[var(--site-bg)] p-4 text-sm leading-6">
                <span className="block text-xs text-[var(--site-muted)]">Where your messages go</span>
                {r.data}
              </p>
            </li>
          ))}
        </ol>
      </Section>

      <Section className="pt-0 sm:pt-0">
        <div className="grid items-center gap-12 lg:grid-cols-[1fr_1.2fr]">
          <Heading eyebrow="Always visible" title="The picker shows where each chat goes.">
            Every chat names its model and where it runs, on the picker next to the message box. Change it and the next message
            goes to the new place, and only there.
          </Heading>
          <RoutesScene />
        </div>
      </Section>

      <section className="site-sunk">
        <Section>
          <div className="grid items-center gap-12 lg:grid-cols-[1.2fr_1fr]">
            <LocalModelScene />
            <div>
              <Heading eyebrow="Local models" title="A model on your computer in one click.">
                {local.a}
              </Heading>
              <ul className="mt-8 flex flex-wrap gap-2">
                {ENGINES.map((e) => (
                  <li key={e.name} className="flex items-center gap-2 rounded-full bg-[var(--site-panel-2)] px-3.5 py-1.5 text-sm">
                    <EngineMark engine={e} /> {e.name}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </Section>
      </section>

      <Section>
        <Heading eyebrow="Your own keys" title="Bring the models you already pay for.">
          Add a key once; it&apos;s encrypted and never sent back to the browser. Any OpenAI-compatible server works too, including
          your company&apos;s own.
        </Heading>
        <ul className="mt-10 grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
          {KEYS.map((k) => (
            <li key={k.kind} className="site-box flex flex-col items-center gap-3 p-5">
              <ProviderLogo kind={k.kind} size={28} />
              <span className="text-[13px]">{k.name}</span>
            </li>
          ))}
        </ul>
      </Section>

      <Section className="pt-0 sm:pt-0">
        <Heading eyebrow="Ways in" title="Where you use it." />
        <div className="mt-10 grid gap-6 md:grid-cols-3">
          {WAYS_IN.map(([t, b]) => (
            <div key={t} className="border-l-2 border-[var(--site-text)] pl-5">
              <h3 className="font-semibold">{t}</h3>
              <p className="mt-2 text-sm leading-6 text-[var(--site-muted)]">{b}</p>
            </div>
          ))}
        </div>
        <div className="mt-10">
          <MoreLink href="/products">All products</MoreLink>
        </div>
      </Section>
      <EndCta />
    </>
  );
}
