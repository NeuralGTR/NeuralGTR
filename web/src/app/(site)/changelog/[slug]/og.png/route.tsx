import { readFile } from "node:fs/promises";
import path from "node:path";

import { ImageResponse } from "next/og";

import { CHANGELOG, entryBySlug } from "@/lib/changelog/changelog";
import { translator } from "@/lib/i18n/core";

/**
 * /changelog/<slug>/og.png: each release's share picture, in the site banner's style (app/opengraph-image.png): the
 * white lockup on black, with the release's title and date under it. A route of its own (not opengraph-image.tsx) so
 * the page's metadata and its JSON-LD can name one fixed address for it.
 */

export const OG_SIZE = { width: 1200, height: 630 };

export function generateStaticParams() {
  return CHANGELOG.map((e) => ({ slug: e.slug }));
}

const lockup = readFile(path.join(process.cwd(), "public/brand/lockup-dark-v4.png")).then((b) => `data:image/png;base64,${b.toString("base64")}`);

export async function GET(_: Request, { params }: RouteContext<"/changelog/[slug]/og.png">) {
  const entry = entryBySlug((await params).slug);
  if (!entry) return new Response(null, { status: 404 });
  const t = translator("changelog");
  const title = entry.title;
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", justifyContent: "space-between", background: "#000", color: "#fff", padding: "72px 80px" }}>
        {/* eslint-disable-next-line @next/next/no-img-element -- ImageResponse draws plain <img> only */}
        <img src={await lockup} width={348} height={70} alt="" />
        <div style={{ display: "flex", flexDirection: "column" }}>
          <div style={{ fontSize: 30, color: "#a3a29c", letterSpacing: 1 }}>{t("ogLine", { date: entry.date })}</div>
          <div style={{ fontSize: title.length > 60 ? 60 : 72, fontWeight: 700, lineHeight: 1.1, marginTop: 20, letterSpacing: -1.5 }}>{title}</div>
        </div>
      </div>
    ),
    OG_SIZE,
  );
}
