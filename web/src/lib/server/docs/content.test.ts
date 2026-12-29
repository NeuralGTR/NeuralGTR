import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { beforeEach, describe, expect, it, vi } from "vitest";

import { GET as listGet, POST as listPost } from "@/app/api/admin/docs/route";
import { GET as docGet, POST as docPost, PUT as docPut } from "@/app/api/admin/docs/[slug]/route";
import type { StaffRole } from "@/lib/accounts/permissions";
import { parseDoc } from "@/lib/docs/pages";
import { DEFAULT_LOCALE, LOCALES } from "@/messages/locales";

import { resetDatabaseForTests } from "../accounts/db";
import { resetRateLimitsForTests } from "../accounts/http";
import { auditEntries, createUser, signIn, type UserRow } from "../accounts/store";
import { livePages, repoPages, translatedPages, type AdminDoc, type AdminDocItem } from "./store";

// revalidateTag needs Next's request context, which a route called directly in a test doesn't have.
const revalidated = vi.hoisted(() => [] as string[]);
vi.mock("next/cache", () => ({ revalidateTag: (tag: string) => revalidated.push(tag), cacheTag: () => {}, cacheLife: () => {} }));

const DIR = path.join(process.cwd(), "content", "docs");

describe("the repository's docs pages", () => {
  const files = readdirSync(DIR).filter((f) => f.endsWith(".md"));
  const slugs = new Set(files.map((f) => f.slice(0, -3)));

  it("all parse, and the site has them", () => {
    expect(files.length).toBeGreaterThan(10);
    for (const f of files) {
      const r = parseDoc(readFileSync(path.join(DIR, f), "utf8"));
      expect(r.ok ? null : `${f}: ${r.error}`).toBeNull();
    }
    expect([...repoPages().keys()].sort()).toEqual([...slugs].sort());
  });

  it("link only to pages that exist, and never name the archived models", () => {
    for (const f of files) {
      const text = readFileSync(path.join(DIR, f), "utf8");
      expect(/\bGTR\b/.test(text.replace(/NeuralGTR/g, "")), `${f} names GTR`).toBe(false);
      for (const [, slug] of text.matchAll(/\]\(\/([a-z0-9-]+)(?:#[\w-]+)?\)/g)) expect(slugs.has(slug), `${f} links to /${slug}`).toBe(true);
      for (const [, src] of text.matchAll(/^sources: (.*)$/gm))
        for (const s of src.split(",").map((x) => x.trim().split("#")[0]).filter(Boolean)) expect(() => readFileSync(path.join(process.cwd(), "..", s)), `${f}: ${s}`).not.toThrow();
    }
  });
});

describe("the docs' translations", () => {
  const english = repoPages();
  // Folders in content/docs/ are translations, and only of a UI language (docs/product/docs-site.md#translations).
  const folders = readdirSync(DIR, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);

  it("are only in UI languages, and each one is of an English page with the same place in the sidebar", () => {
    expect(folders.filter((f) => !LOCALES.includes(f as never) || f === DEFAULT_LOCALE)).toEqual([]);
    for (const locale of folders) {
      for (const [slug, t] of translatedPages(locale)) {
        const en = english.get(slug);
        expect(en, `${locale}/${slug}.md has no English page`).toBeDefined();
        expect([t.section, t.order, t.sources], `${locale}/${slug}.md`).toEqual([en!.page.section, en!.page.order, en!.page.sources]);
      }
    }
  });

  it("record the English page they were made from, link only to pages that exist, and never name the archived models", () => {
    for (const locale of folders) {
      for (const [slug, t] of translatedPages(locale)) {
        // An out-of-date translation is allowed (the site says so); one with no source line can never be checked.
        expect(t.translated, `${locale}/${slug}.md: run node scripts/docs-translations.mts --stamp ${locale}/${slug}`).toMatch(/^[0-9a-f]{16}$/);
        const text = `${t.title}\n${t.description}\n${t.body}`;
        expect(/\bGTR\b/.test(text.replace(/NeuralGTR/g, "")), `${locale}/${slug}.md names GTR`).toBe(false);
        for (const [, to] of text.matchAll(/\]\(\/([a-z0-9-]+)(?:#[^)]*)?\)/g)) expect(english.has(to), `${locale}/${slug}.md links to /${to}`).toBe(true);
      }
    }
  });
});

const client = { ip: "127.0.0.1", userAgent: "vitest" };
const PW = "correct horse battery";

beforeEach(async () => {
  await resetDatabaseForTests();
  resetRateLimitsForTests();
  revalidated.length = 0;
  delete process.env.NEURALGTR_ACCOUNTS;
  delete process.env.NEURALGTR_SURFACE;
  delete process.env.NEURALGTR_ADMIN_MFA;
});

async function as(email: string, staffRole?: StaffRole, actor?: UserRow) {
  const user = await createUser({ email, password: PW, ...(staffRole ? { role: "admin", staffRole } : {}) }, client, actor?.id);
  const s = await signIn(email, PW, client);
  if (s.kind !== "session") throw new Error("expected a session");
  const req = (p: string, method = "GET", body?: unknown) =>
    new Request(`http://localhost${p}`, {
      method,
      headers: { cookie: `ngtr_session=${s.token}`, ...(body ? { "content-type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
  return { user, req };
}

const params = (slug: string) => ({ params: Promise.resolve({ slug }) });
const NEW = "---\ntitle: Exporting chats\ndescription: Save a chat as a file.\nsection: features\norder: 50\nreviewed: 2026-11-30\n---\n\n## How\n\nUse the menu.\n";

describe("the console's Docs API", () => {
  it("lets an admin write, publish, unpublish and delete a page of its own", async () => {
    const admin = await as("admin@x.io");
    const created = await listPost(admin.req("/api/admin/docs", "POST", { slug: "exporting-chats", text: NEW }));
    expect(created.status).toBe(201);
    expect(((await created.json()) as { doc: AdminDoc }).doc).toMatchObject({ origin: "new", status: "draft" });
    expect((await livePages()).some((p) => p.slug === "exporting-chats")).toBe(false);

    const pub = await docPost(admin.req("/api/admin/docs/exporting-chats", "POST", { action: "publish" }), params("exporting-chats"));
    expect(((await pub.json()) as { doc: AdminDoc }).doc.status).toBe("live");
    expect(revalidated).toContain("docs");
    expect((await livePages()).find((p) => p.slug === "exporting-chats")?.title).toBe("Exporting chats");

    // A saved draft doesn't change the site until it's published.
    await docPut(admin.req("/api/admin/docs/exporting-chats", "PUT", { text: NEW.replace("Exporting chats", "Saving chats") }), params("exporting-chats"));
    expect((await livePages()).find((p) => p.slug === "exporting-chats")?.title).toBe("Exporting chats");
    const got = (await (await docGet(admin.req("/api/admin/docs/exporting-chats"), params("exporting-chats"))).json()) as { doc: AdminDoc };
    expect(got.doc).toMatchObject({ unpublishedChanges: true, title: "Exporting chats" });

    await docPost(admin.req("/api/admin/docs/exporting-chats", "POST", { action: "unpublish" }), params("exporting-chats"));
    expect((await livePages()).some((p) => p.slug === "exporting-chats")).toBe(false);
    const gone = await docPost(admin.req("/api/admin/docs/exporting-chats", "POST", { action: "discard" }), params("exporting-chats"));
    expect(((await gone.json()) as { doc: AdminDoc | null }).doc).toBeNull();
    expect((await docGet(admin.req("/api/admin/docs/exporting-chats"), params("exporting-chats"))).status).toBe(404);
    const actions = (await auditEntries({})).items.map((e: { action: string }) => e.action);
    for (const a of ["admin.docs_create", "admin.docs_publish", "admin.docs_draft", "admin.docs_unpublish", "admin.docs_discard"]) expect(actions).toContain(a);
  });

  it("edits, hides and restores a repository page", async () => {
    const admin = await as("admin@x.io");
    const slug = "faq";
    const repo = repoPages().get(slug)!;
    await docPut(admin.req(`/api/admin/docs/${slug}`, "PUT", { text: repo.text.replace(/^title: .*$/m, "title: Questions") }), params(slug));
    await docPost(admin.req(`/api/admin/docs/${slug}`, "POST", { action: "publish" }), params(slug));
    expect((await livePages()).find((p) => p.slug === slug)?.title).toBe("Questions");
    const list = (await (await listGet(admin.req("/api/admin/docs"))).json()) as { items: AdminDocItem[]; site: string | null };
    expect(list.items.find((d) => d.slug === slug)).toMatchObject({ origin: "edited", status: "live" });

    await docPost(admin.req(`/api/admin/docs/${slug}`, "POST", { action: "unpublish" }), params(slug));
    expect((await livePages()).some((p) => p.slug === slug)).toBe(false);
    await docPost(admin.req(`/api/admin/docs/${slug}`, "POST", { action: "discard" }), params(slug));
    expect((await livePages()).find((p) => p.slug === slug)?.title).toBe(repo.page.title);
  });

  it("refuses bad input with a reason", async () => {
    const admin = await as("admin@x.io");
    const post = (body: unknown) => listPost(admin.req("/api/admin/docs", "POST", body));
    expect((await post({ slug: "Bad Slug", text: NEW })).status).toBe(400);
    expect((await post({ slug: "sitemap", text: NEW })).status).toBe(400);
    expect((await post({ slug: "faq", text: NEW })).status).toBe(409);
    const bad = await post({ slug: "x-page", text: "no front matter" });
    expect(bad.status).toBe(400);
    expect(((await bad.json()) as { error: string }).error).toMatch(/front matter/);
    expect((await docPost(admin.req("/api/admin/docs/faq", "POST", { action: "drop-table" }), params("faq"))).status).toBe(400);
    expect((await docGet(admin.req("/api/admin/docs/nope"), params("nope"))).status).toBe(404);
    expect((await docGet(admin.req("/api/admin/docs/..%2F"), params("../"))).status).toBe(404);
  });

  it("keeps viewers and support read-only, and everyone else out", async () => {
    const admin = await as("admin@x.io");
    for (const role of ["viewer", "support", "moderator"] as const) {
      const staff = await as(`${role}@x.io`, role, admin.user);
      const canView = role !== "moderator";
      expect((await listGet(staff.req("/api/admin/docs"))).status).toBe(canView ? 200 : 403);
      expect((await listPost(staff.req("/api/admin/docs", "POST", { slug: "x-page", text: NEW }))).status).toBe(403);
      expect((await docPut(staff.req("/api/admin/docs/faq", "PUT", { text: NEW }), params("faq"))).status).toBe(403);
      expect((await docPost(staff.req("/api/admin/docs/faq", "POST", { action: "unpublish" }), params("faq"))).status).toBe(403);
    }
    const plain = await as("p@x.io");
    expect((await listGet(plain.req("/api/admin/docs"))).status).toBe(403);
    expect((await listGet(new Request("http://localhost/api/admin/docs"))).status).toBe(401);
    expect((await livePages()).some((p) => p.slug === "faq")).toBe(true);
  });

  it("doesn't exist on the docs or product hosts", async () => {
    const admin = await as("admin@x.io");
    for (const s of ["docs", "app"]) {
      process.env.NEURALGTR_SURFACE = s;
      expect((await listGet(admin.req("/api/admin/docs"))).status).toBe(404);
      expect((await docPost(admin.req("/api/admin/docs/faq", "POST", { action: "unpublish" }), params("faq"))).status).toBe(404);
    }
  });
});
