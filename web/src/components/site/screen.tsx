import { useTranslations } from "next-intl";
import Image from "next/image";

/**
 * The site's screenshots of the real app (web/public/site/<name>-{light,dark}.png, taken by scripts/readme/screenshots.mjs
 * with sample data; docs/product/web.md#readme-images), in the page's theme (globals.css shows .brand-light or .brand-dark).
 */
export const SCREENS = {
  chat: { width: 1600, height: 1000 },
  documents: { width: 1600, height: 1000 },
  picker: { width: 1600, height: 1000 },
  models: { width: 1600, height: 1000 },
  memory: { width: 1600, height: 1000 },
  code: { width: 1600, height: 1000 },
  changes: { width: 1600, height: 925 },
  phone: { width: 1170, height: 2532 },
} as const;
export type ScreenName = keyof typeof SCREENS;

/** A real screenshot of the app: a window frame on a computer, a glass body on a phone. */
export function Screen({ name, priority = false, className = "" }: { name: ScreenName; priority?: boolean; className?: string }) {
  const t = useTranslations("site.screens");
  const alts: Record<ScreenName, string> = {
    chat: t("chat"),
    documents: t("documents"),
    picker: t("picker"),
    models: t("models"),
    memory: t("memory"),
    code: t("code"),
    changes: t("changes"),
    phone: t("phone"),
  };
  const alt = alts[name];
  const { width, height } = SCREENS[name];
  const phone = name === "phone";
  const sizes = phone ? "(min-width: 1024px) 22rem, 80vw" : "(min-width: 1152px) 72rem, 100vw";
  const img = (scheme: "light" | "dark") => (
    <Image
      src={`/site/${name}-${scheme}.png`}
      alt={alt}
      width={width}
      height={height}
      sizes={sizes}
      priority={priority}
      className={`brand-${scheme} h-auto w-full`}
    />
  );
  const both = (
    <>
      {img("light")}
      {img("dark")}
    </>
  );
  if (phone) {
    return (
      <div className={`site-glass site-phone mx-auto w-full max-w-[22rem] ${className}`}>
        <div>{both}</div>
      </div>
    );
  }
  return <div className={`site-frame ${className}`}>{both}</div>;
}
