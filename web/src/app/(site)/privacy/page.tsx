import type { Metadata } from "next";

import { PROMISES, ROUTES } from "@/components/site/content";
import { Heading, PageHero, SiteIcon, Section, Tick } from "@/components/site/parts";
import { EndCta } from "@/components/site/shell";

export const metadata: Metadata = {
  title: "Privacy · NeuralGTR",
  description: "No account needed, no training on your chats, no ads, and you choose where every chat goes.",
};

export default function PrivacyPage() {
  return (
    <>
      <PageHero icon="lock" eyebrow="Privacy" tint="sage" person="shades" title="Private by default.">
        Your chats are yours. These are promises the app keeps today, and the one choice that matters most is yours: where the
        model that answers runs.
      </PageHero>
      <Section>
        <ul className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {PROMISES.map((p) => (
            <li key={p.title} className="site-box p-6">
              <ul>
                <Tick>
                  <b className="text-base">{p.title}</b>
                </Tick>
              </ul>
              <p className="mt-3 pl-7 text-sm leading-6 text-[var(--site-muted)]">{p.body}</p>
            </li>
          ))}
        </ul>
      </Section>
      <section className="px-4 sm:px-6">
        <div className="site-invert mx-auto max-w-6xl rounded-[var(--site-radius)]">
        <Section>
          <Heading eyebrow="Where your messages go" title="It depends on the model you pick, and the app shows it." />
          <ul className="mt-10 grid gap-6 md:grid-cols-3">
            {ROUTES.map((r) => (
              <li key={r.title} className="site-box p-6">
                <p className="flex items-center gap-3 font-semibold">
                  <SiteIcon name={r.icon} size={2} /> {r.title}
                </p>
                <p className="mt-4 text-sm leading-6">{r.data}</p>
              </li>
            ))}
          </ul>
        </Section>
        </div>
      </section>
      <EndCta title="See for yourself." />
    </>
  );
}
