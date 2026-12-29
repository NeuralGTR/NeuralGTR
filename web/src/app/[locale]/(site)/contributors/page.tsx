import type { Metadata } from "next";
import Image from "next/image";
import { getLocale, getTranslations } from "next-intl/server";

import { PillLink } from "@/components/site/changelog";
import { PageHero, Section, SiteIcon, type SiteIconName } from "@/components/site/parts";
import { EndCta } from "@/components/site/shell";
import { sitePageMetadata } from "@/components/site/seo";
import { loadContributors } from "@/lib/server/contributors";
import { SOURCE_URL } from "@/lib/site";
import type { Locale } from "@/messages";

export async function generateMetadata(): Promise<Metadata> {
  return sitePageMetadata("/contributors", (await getLocale()) as Locale);
}

/**
 * /contributors (docs/product/web.md#contributors): everyone whose commits are in the repository, most first, from
 * GitHub's contributors list (cached, lib/server/contributors.ts), then the ways to join them. Pictures go through
 * the site's image server (next/image), so a visitor's browser never calls GitHub. When GitHub can't be reached the
 * page says so and links the list on GitHub instead. Its breadcrumb comes from the site layout, as for every page.
 */
export default async function ContributorsPage() {
  const t = await getTranslations("site.contributors");
  const list = await loadContributors();
  const people = list.status === "ok" ? list.contributors : [];
  const ways: { icon: SiteIconName; title: string; body: string; link: string; href: string }[] = SOURCE_URL
    ? [
        {
          icon: "check",
          title: t("ways.firstIssue.title"),
          body: t("ways.firstIssue.body"),
          link: t("ways.firstIssue.link"),
          href: `${SOURCE_URL}/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22`,
        },
        { icon: "code", title: t("ways.helpWanted.title"), body: t("ways.helpWanted.body"), link: t("ways.helpWanted.link"), href: `${SOURCE_URL}/issues?q=is%3Aissue+is%3Aopen+label%3A%22help+wanted%22` },
        { icon: "chat", title: t("ways.idea.title"), body: t("ways.idea.body"), link: t("ways.idea.link"), href: `${SOURCE_URL}/discussions` },
      ]
    : [];
  return (
    <>
      <PageHero
        icon="heart"
        tint="lilac"
        person="arms"
        title={t("title")}
        actions={
          SOURCE_URL && (
            <>
              <a href={`${SOURCE_URL}/blob/main/CONTRIBUTING.md`} target="_blank" rel="noopener noreferrer" className="site-btn w-fit">
                {t("contribute")}
              </a>
              <PillLink href={SOURCE_URL} icon="github">
                {t("onGithub")}
              </PillLink>
            </>
          )
        }
      >
        {t("lead")}
      </PageHero>

      <Section className="sm:py-20!">
        {list.status === "unavailable" ? (
          <p className="max-w-2xl text-lg leading-8 text-[var(--site-muted)]">
            {t("unavailable")}{" "}
            {SOURCE_URL && (
              <a href={`${SOURCE_URL}/graphs/contributors`} target="_blank" rel="noopener noreferrer" className="font-medium text-[var(--site-text)] underline underline-offset-4">
                {t("unavailableLink")}
              </a>
            )}
          </p>
        ) : (
          <>
            <h2 className="text-sm font-medium tracking-wide text-[var(--site-muted)] uppercase">{t("count", { count: people.length })}</h2>
            <ul className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 lg:grid-cols-4">
              {people.map((p) => (
                <li key={p.login}>
                  <a
                    href={p.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="group flex h-full flex-col items-center rounded-[var(--site-radius)] bg-[var(--site-fill)] px-4 pt-8 pb-6 text-center transition-colors hover:bg-[var(--site-fill-2)]"
                  >
                    <Image
                      src={p.avatar}
                      alt=""
                      width={80}
                      height={80}
                      className="size-16 rounded-full ring-4 ring-[var(--site-bg)] transition-transform group-hover:scale-105 sm:size-20"
                    />
                    <span className="mt-4 max-w-full truncate font-semibold">{p.login}</span>
                    <span className="mt-1 text-sm text-[var(--site-muted)]">{t("commits", { count: p.commits })}</span>
                  </a>
                </li>
              ))}
            </ul>
          </>
        )}

        {ways.length > 0 && (
          <div className="mt-20 border-t border-[var(--site-line)] pt-12">
            <h2 className="site-display text-3xl text-balance sm:text-4xl">{t("joinTitle")}</h2>
            <p className="mt-4 max-w-2xl text-lg leading-8 text-[var(--site-muted)] text-pretty">{t("joinLead")}</p>
            <ul className="mt-10 grid gap-x-10 gap-y-10 md:grid-cols-3">
              {ways.map((w) => (
                <li key={w.href} className="flex flex-col">
                  <span className="flex size-11 items-center justify-center rounded-full bg-[var(--site-fill)]">
                    <SiteIcon name={w.icon} size={2.5} />
                  </span>
                  <h3 className="mt-5 text-lg font-semibold">{w.title}</h3>
                  <p className="mt-2 flex-1 leading-7 text-[var(--site-muted)]">{w.body}</p>
                  <a href={w.href} target="_blank" rel="noopener noreferrer" className="mt-4 w-fit text-[15px] font-medium underline decoration-[var(--site-line-strong)] underline-offset-4 hover:decoration-[var(--site-text)]">
                    {w.link}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        )}
      </Section>
      <EndCta />
    </>
  );
}
