import type { Metadata } from "next";

import { COMPARE, COMPARED_AS_OF, type Mark, RIVALS, SWITCHING } from "@/components/site/content";
import { Heading, PageHero, SiteIcon, Section } from "@/components/site/parts";
import { RivalMark } from "@/components/site/rival-mark";
import { EndCta } from "@/components/site/shell";

export const metadata: Metadata = {
  title: "Compare · NeuralGTR",
  description: "How NeuralGTR compares with ChatGPT, Claude, opencode and LM Studio: local models, your own keys, no account, free.",
};

/** One cell: a plain tick, a quiet dash for no, or the qualifier in words. */
function MarkCell({ mark }: { mark: Mark }) {
  if (mark === true) return <SiteIcon name="check" size={2.5} label="Yes" className="mx-auto" />;
  if (mark === false) {
    return (
      <span role="img" aria-label="No" className="mx-auto block h-0.5 w-3.5 rounded-full bg-[var(--site-line-strong)]" />
    );
  }
  return <span className="block text-[13px] leading-5 text-[var(--site-muted)]">{mark}</span>;
}

export default function ComparePage() {
  const cols = [{ name: "NeuralGTR" }, ...RIVALS];
  return (
    <>
      <PageHero icon="chart" tint="sky" person="stand" eyebrow="Compare" title="Local and cloud models, in one free app.">
        NeuralGTR next to the apps you may use today. Each cell is checked against the product&apos;s own pages; where something
        needs a qualifier, it says so in words.
      </PageHero>

      <Section>
        {/* Wide screens: one table; our column is a soft band, not a block. */}
        <div className="site-box hidden overflow-hidden bg-[var(--site-panel-2)]! md:block">
          <table className="w-full table-fixed border-collapse text-left">
            <caption className="sr-only">NeuralGTR compared with {RIVALS.map((r) => r.name).join(", ")}</caption>
            <thead>
              <tr>
                <th scope="col" className="w-[30%] px-6 pt-7 pb-5 align-bottom">
                  <span className="text-sm font-normal text-[var(--site-muted)]">As of {COMPARED_AS_OF}</span>
                </th>
                {cols.map((c, i) => (
                  <th key={c.name} scope="col" className={`px-3 pt-7 pb-5 text-center align-bottom ${i === 0 ? "rounded-t-2xl bg-[var(--tint-sky)]" : ""}`}>
                    <span className="flex flex-col items-center gap-2.5">
                      {i === 0 ? <RivalMark rival="neuralgtr" size={40} /> : <RivalMark rival={RIVALS[i - 1]} size={40} />}
                      <span className="text-sm font-semibold">{c.name}</span>
                    </span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {COMPARE.map((row) => (
                <tr key={row.feature} className="border-t border-[var(--site-line)]">
                  <th scope="row" className="px-6 py-4 text-[15px] font-medium leading-6">
                    {row.feature}
                  </th>
                  {row.marks.map((m, i) => (
                    <td key={i} className={`px-3 py-4 text-center ${i === 0 ? "bg-[var(--tint-sky)]" : ""}`}>
                      <MarkCell mark={m} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Phones: a card per feature, ours first. */}
        <ul className="space-y-4 md:hidden">
          {COMPARE.map((row) => (
            <li key={row.feature} className="site-box overflow-hidden bg-[var(--site-panel-2)]! p-4">
              <h2 className="font-semibold">{row.feature}</h2>
              <ul className="mt-3 divide-y divide-[var(--site-line)]">
                {[{ name: "NeuralGTR" }, ...RIVALS].map((r, i) => (
                  <li key={r.name} className={`flex items-center gap-3 py-2.5 ${i === 0 ? "-mx-2 rounded-xl border-0! bg-[var(--tint-sky)] px-2" : ""}`}>
                    {i === 0 ? <RivalMark rival="neuralgtr" size={26} /> : <RivalMark rival={RIVALS[i - 1]} size={26} />}
                    <span className={`flex-1 text-sm ${i === 0 ? "font-semibold" : ""}`}>{r.name}</span>
                    <span className="flex max-w-[45%] justify-end text-right">
                      <MarkCell mark={row.marks[i]} />
                    </span>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>

        <p className="mt-10 text-xs leading-5 text-[var(--site-muted)]">
          Compared as of {COMPARED_AS_OF}, from each product&apos;s public pages; products change, so check theirs too. ChatGPT,
          Claude, opencode and LM Studio are trademarks of their owners, shown only to compare. &ldquo;Separate app&rdquo; means the
          company offers a coding agent as a different product.
        </p>
      </Section>

      <section className="px-4 sm:px-6">
        <div className="site-invert mx-auto max-w-6xl rounded-[var(--site-radius)]">
        <Section>
          <Heading eyebrow="Switching" title="Coming from another app?" />
          <ul className="mt-10 grid gap-6 md:grid-cols-3">
            {SWITCHING.map((s) => (
              <li key={s.from} className="site-box p-6">
                <p className="text-sm text-[var(--site-muted)]">From {s.from}</p>
                <p className="mt-3 text-sm leading-6">{s.body}</p>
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
