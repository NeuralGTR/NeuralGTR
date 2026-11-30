import { useFormatter, useLocale, useTranslations } from "next-intl";
import type { Metadata } from "next";
import { getLocale } from "next-intl/server";

import { COMPARED_AS_OF, type Mark, RIVALS, siteContent } from "@/components/site/content";
import { Heading, PageHero, SiteIcon, Section } from "@/components/site/parts";
import { RivalMark } from "@/components/site/rival-mark";
import { EndCta } from "@/components/site/shell";
import { sitePageMetadata } from "@/components/site/seo";
import type { Locale } from "@/messages";

export async function generateMetadata(): Promise<Metadata> {
  return sitePageMetadata("/compare", (await getLocale()) as Locale);
}

/** One cell: a plain tick, a quiet dash for no, or the qualifier in words. */
function MarkCell({ mark }: { mark: Mark }) {
  const t = useTranslations("site.compare");
  if (mark === true) return <SiteIcon name="check" size={2.5} label={t("yes")} className="mx-auto" />;
  if (mark === false) {
    return (
      <span role="img" aria-label={t("no")} className="mx-auto block h-0.5 w-3.5 rounded-full bg-[var(--site-line-strong)]" />
    );
  }
  return <span className="block text-[13px] leading-5 text-[var(--site-muted)]">{mark}</span>;
}

export default function ComparePage() {
  const { COMPARE, SWITCHING } = siteContent(useLocale());
  const t = useTranslations("site.compare");
  const format = useFormatter();
  const [year, month] = COMPARED_AS_OF.split("-").map(Number);
  const asOf = format.dateTime(new Date(year, month - 1, 15), { month: "long", year: "numeric" });
  const cols = [{ name: "NeuralGTR" }, ...RIVALS];
  return (
    <>
      <PageHero icon="chart" tint="sky" person="stand" eyebrow={t("compare")} title={t("localAndCloudModels")}>
        {t("neuralgtrNextToThe")}
      </PageHero>

      <Section>
        {/* Wide screens: one table; our column is a soft band, not a block. */}
        <div className="site-box hidden overflow-hidden bg-[var(--site-panel-2)]! md:block">
          <table className="w-full table-fixed border-collapse text-left">
            <caption className="sr-only">{t("neuralgtrComparedWith", { join: format.list(RIVALS.map((r) => r.name), { type: "conjunction" }) })}</caption>
            <thead>
              <tr>
                <th scope="col" className="w-[30%] px-6 pt-7 pb-5 align-bottom">
                  <span className="text-sm font-normal text-[var(--site-muted)]">{t("asOf", { comparedAsOf: asOf })}</span>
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
          {t("comparedAsOfFrom", { comparedAsOf: asOf })}
        </p>
      </Section>

      <section className="px-4 sm:px-6">
        <div className="site-invert mx-auto max-w-6xl rounded-[var(--site-radius)]">
        <Section>
          <Heading eyebrow={t("switching")} title={t("comingFromAnotherApp")} />
          <ul className="mt-10 grid gap-6 md:grid-cols-2 lg:grid-cols-4">
            {SWITCHING.map((s) => (
              <li key={s.from} className="site-box p-6">
                <p className="text-sm text-[var(--site-muted)]">{t("from", { from: s.from })}</p>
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
