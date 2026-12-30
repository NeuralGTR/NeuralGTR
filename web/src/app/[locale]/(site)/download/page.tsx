import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";
import { SiteLink as Link } from "@/components/site/site-link";

import { wrap } from "@/components/site/parts";
import { DownloadForThisComputer } from "@/components/site/download-button";
import { Actions } from "@/components/site/shell";
import { downloadFile } from "@/lib/changelog/downloads";
import { docsPageUrl } from "@/lib/docs/url";
import { releasesOrNone } from "@/lib/server/changelog";
import { DOWNLOAD_URL, EARLIER, WINDOWS_SIGNED } from "@/lib/site";
import { sitePageMetadata } from "@/components/site/seo";
import type { Locale } from "@/messages";

export async function generateMetadata(): Promise<Metadata> {
  return sitePageMetadata("/download", (await getLocale()) as Locale);
}

const link = "underline underline-offset-4 hover:text-[var(--site-text)]";
// Each file starts at once through /download/<package> (a route handler, so a plain link rather than a client-side one).
const fileHref = (pkg: string) => `/download/${pkg}`;
// ngtr's two ways in (docs/product/desktop.md#homebrew, the npm package @neuralgtr/ngtr): commands, not words.
const NGTR_INSTALL = ["npm install -g @neuralgtr/ngtr", "brew install neuralgtr/tap/ngtr"] as const;

/**
 * /download: the desktop app for each system (docs/product/desktop.md#builds), kept to one screen: a title, the file
 * for the visitor's own computer, then one line per system. Every link starts its file at once through
 * /download/<package> (lib/changelog/downloads.ts), then `ngtr` for the terminal (npm or Homebrew). Who has the earlier app is told
 * first how to bring their chats, as on a Mac this one takes its place. While our Windows installer isn't signed, the page says so and
 * shows the files' SHA-256. Until DOWNLOAD_URL is
 * set (lib/site.ts) it says plainly that the app isn't out yet and points to the browser app.
 */
export default async function DownloadPage() {
  const t = await getTranslations("site.download");
  const shell = await getTranslations("site.shell");
  const releases = WINDOWS_SIGNED ? [] : await releasesOrNone();
  const windowsFiles = [downloadFile(releases, "windows"), downloadFile(releases, "windows-arm")].filter((f) => f?.sha256);
  const windowsSteps = WINDOWS_SIGNED ? t("windowsSteps") : `${t("windowsSteps")} ${t("windowsUnsigned")}`;
  // Each system: its name, what it needs and how to install it, and its files (the Mac's one per processor; elsewhere
  // x64 first, then the Arm build if any).
  const platforms: { id: string; name: string; steps: string; files: { pkg: string; label: string; arm?: string }[] }[] = [
    {
      id: "macos",
      name: t("macos"),
      steps: t("macosSteps"),
      files: [
        { pkg: "mac", label: t("appleSilicon") },
        { pkg: "mac-intel", label: t("intel") },
      ],
    },
    { id: "windows", name: t("windows"), steps: windowsSteps, files: [{ pkg: "windows", label: t("download"), arm: "windows-arm" }] },
    {
      id: "linux",
      name: t("linux"),
      steps: t("linuxSteps"),
      files: [
        { pkg: "linux-deb", label: t("deb"), arm: "linux-deb-arm" },
        { pkg: "linux-rpm", label: t("rpm"), arm: "linux-rpm-arm" },
        { pkg: "linux-appimage", label: t("appimage"), arm: "linux-appimage-arm" },
      ],
    },
  ];
  return (
    <section className={`${wrap} max-w-4xl pt-10 pb-20 sm:pt-14 sm:pb-24`}>
      <h1 className="site-display text-[2.5rem] text-balance sm:text-[3.5rem]">{t("title")}</h1>
      <p className="mt-4 max-w-2xl text-lg leading-8 text-pretty text-[var(--site-muted)]">{t("lead")}</p>
      {DOWNLOAD_URL ? (
        <>
          <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:items-center sm:gap-6">
            {/* The file for the visitor's own computer; phones and unknown systems see only the list below. */}
            <DownloadForThisComputer labels={{ mac: t("forThisMac"), macIntel: t("forThisMacIntel"), windows: t("forThisWindows"), windowsArm: t("forThisWindowsArm"), linux: t("forThisLinux") }} />
            <Link href="/app" className={`text-[15px] text-[var(--site-muted)] ${link}`}>
              {shell("openInYourBrowser")}
            </Link>
          </div>
          <div id="moving" className="mt-10 max-w-2xl scroll-mt-24 rounded-xl border border-[var(--site-line)] p-5">
            <h2 className="font-semibold">{t("movingTitle")}</h2>
            <p className="mt-2 text-sm leading-6 text-[var(--site-muted)]">
              {t.rich("movingBody", {
                b: (s) => <strong className="font-semibold text-[var(--site-text)]">{s}</strong>,
                docs: (s) => (
                  <a href={docsPageUrl("moving")} className={link}>
                    {s}
                  </a>
                ),
                earlier: (s) => (
                  <a href={fileHref(EARLIER)} className={link}>
                    {s}
                  </a>
                ),
              })}
            </p>
          </div>
          <ul className="mt-10 border-t border-[var(--site-line)]">
            {platforms.map((p) => (
              <li key={p.id} id={p.id} className="grid scroll-mt-24 gap-3 border-b border-[var(--site-line)] py-5 sm:grid-cols-[8rem_1fr] sm:gap-8">
                <h2 className="text-lg font-semibold">{p.name}</h2>
                <div>
                  <div className="flex flex-wrap gap-2">
                    {p.files.map((f) => (
                      <a key={f.pkg} href={fileHref(f.pkg)} className="site-btn site-ghost min-h-10 px-4 text-sm">
                        {f.label}
                      </a>
                    ))}
                  </div>
                  <p className="mt-3 text-sm leading-6 text-[var(--site-muted)]">
                    {p.steps}{" "}
                    {p.files.some((f) => f.arm) &&
                      (p.files.length === 1 ? (
                        <a href={fileHref(p.files[0].arm!)} className={link}>
                          {t("armVersion")}
                        </a>
                      ) : (
                        t.rich("armFiles", {
                          deb: (s) => (
                            <a href={fileHref("linux-deb-arm")} className={link}>
                              {s}
                            </a>
                          ),
                          rpm: (s) => (
                            <a href={fileHref("linux-rpm-arm")} className={link}>
                              {s}
                            </a>
                          ),
                          appimage: (s) => (
                            <a href={fileHref("linux-appimage-arm")} className={link}>
                              {s}
                            </a>
                          ),
                        })
                      ))}
                  </p>
                  {p.id === "windows" &&
                    windowsFiles.map((f) => (
                      <p key={f!.name} className="mt-3 text-xs leading-5 text-[var(--site-muted)]">
                        {t("sha256Of", { file: f!.name })} <code className="font-mono break-all select-all">{f!.sha256}</code>
                      </p>
                    ))}
                </div>
              </li>
            ))}
            <li id="terminal" className="grid scroll-mt-24 gap-3 border-b border-[var(--site-line)] py-5 sm:grid-cols-[8rem_1fr] sm:gap-8">
              <h2 className="text-lg font-semibold">{t("terminal")}</h2>
              <div className="min-w-0">
                <div className="flex flex-col gap-2">
                  {NGTR_INSTALL.map((cmd) => (
                    <code key={cmd} className="block overflow-x-auto rounded-lg border border-[var(--site-line)] px-3 py-2 font-mono text-sm whitespace-pre select-all">
                      {cmd}
                    </code>
                  ))}
                </div>
                <p className="mt-3 text-sm leading-6 text-[var(--site-muted)]">
                  {t.rich("terminalSteps", {
                    code: (s) => <code className="font-mono text-[13px]">{s}</code>,
                    docs: (s) => (
                      <a href={docsPageUrl("vscode-and-ngtr")} className={link}>
                        {s}
                      </a>
                    ),
                  })}
                </p>
              </div>
            </li>
          </ul>
          <p className="mt-6 text-sm text-[var(--site-muted)]">
            {t("keepsUpToDate")}{" "}
            <a href={DOWNLOAD_URL} className={link}>
              {t("allFiles")}
            </a>
          </p>
        </>
      ) : (
        <>
          <p className="mt-4 max-w-2xl text-[15px] leading-7 text-[var(--site-muted)]">{t("comingSoon")}</p>
          <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:items-center">
            <Actions />
          </div>
        </>
      )}
    </section>
  );
}
