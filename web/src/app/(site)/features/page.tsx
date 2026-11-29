import type { Metadata } from "next";

import { FEATURES, MORE } from "@/components/site/content";
import { PageHero, SiteIcon, Section } from "@/components/site/parts";
import { ChartScene, DocsScene, MemoryScene, PythonScene, SearchScene, VoiceScene } from "@/components/site/scenes";
import { EndCta } from "@/components/site/shell";

export const metadata: Metadata = {
  title: "Features · NeuralGTR",
  description: "Web search with sources, long documents, charts, voice, memory you control and Python, with any model.",
};

const SCENES = [SearchScene, DocsScene, ChartScene, VoiceScene, MemoryScene, PythonScene];

export default function FeaturesPage() {
  return (
    <>
      <PageHero icon="bolt" tint="peach" person="walk" eyebrow="Features" title="Everything you'd expect, with any model.">
        Every feature works with local models, your own keys and ours, in the desktop app and the browser.
      </PageHero>
      <Section>
        <ul className="grid gap-x-8 gap-y-14 md:grid-cols-2 lg:grid-cols-3">
          {FEATURES.map((f, i) => {
            const Scene = SCENES[i];
            return (
              <li key={f.title}>
                <Scene />
                <h2 className="mt-7 flex items-center gap-2.5 text-lg font-semibold">
                  <SiteIcon name={f.icon} size={2} /> {f.title}
                </h2>
                <p className="mt-1.5 text-sm leading-6 text-[var(--site-muted)]">{f.body}</p>
              </li>
            );
          })}
        </ul>
      </Section>
      <section className="px-4 sm:px-6">
        <div className="site-invert mx-auto max-w-6xl rounded-[var(--site-radius)]">
        <Section>
          <h2 className="site-display text-3xl font-semibold sm:text-4xl">And more</h2>
          <ul className="mt-10 grid gap-px bg-[var(--site-line)] sm:grid-cols-2 lg:grid-cols-4">
            {MORE.map(([t, b]) => (
              <li key={t} className="bg-[var(--site-bg)] p-5">
                <h3 className="font-semibold">{t}</h3>
                <p className="mt-1.5 text-sm leading-6 text-[var(--site-muted)]">{b}</p>
              </li>
            ))}
          </ul>
        </Section>
        </div>
      </section>
      <EndCta />
    </>
  );
}
