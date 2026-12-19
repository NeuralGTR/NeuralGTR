import { translator } from "@/lib/i18n/core";
import { RUN_MS, WORKER_TOOLS } from "@/lib/cloud/worker-tools";
import { AccountError } from "@/lib/server/accounts/core";
import { json, rateLimit, userHandler } from "@/lib/server/accounts/http";
import { cleanStart, cloudCodingOn, listRuns, startRun, stopRun, sweepSoon } from "@/lib/server/cloud/broker";
import { cloudProvider } from "@/lib/server/cloud/providers";
import { relayOn } from "@/lib/server/relay";

const errorText = translator("errors");

/**
 * Cloud computers (docs/product/cloud-coding.md#the-broker): GET the account's runs and what this server offers, POST
 * start one (the page's pairing offer, session id, public repository and commit), DELETE `?id=` stop and delete one.
 * 404 unless NEURALGTR_CLOUD_CODING=on. Every request sweeps runs that are due for cleanup first.
 */

/**
 * This server's public origin for a request without an Origin header (the desktop app's main process starts runs for
 * Code sessions, docs/product/cloud-coding.md#sessions-on-the-cloud-computer): behind a proxy the public host comes
 * from X-Forwarded-Host / X-Forwarded-Proto, the same entries the rest of the app trusts.
 */
function ownOrigin(request: Request): string {
  const url = new URL(request.url);
  const host = request.headers.get("x-forwarded-host")?.split(",")[0].trim() || request.headers.get("host") || url.host;
  const https = request.headers.get("x-forwarded-proto")?.split(",")[0].trim() === "https" || url.protocol === "https:";
  return `${https ? "https" : "http"}://${host}`;
}

const off = () => json({ error: errorText("cloud.off") }, { status: 404 });

function provider() {
  const p = cloudProvider();
  if (!p) throw new AccountError(errorText("cloud.noProvider"), 503);
  return p;
}

const handle = (fn: Parameters<typeof userHandler>[0]) => {
  const h = userHandler(fn);
  return (request: Request) => (cloudCodingOn() ? h(request) : off());
};

export const GET = handle(async ({ user }) => {
  const p = cloudProvider();
  if (p) await sweepSoon(p.provider, p.name);
  return json({
    provider: p ? { label: p.provider.label } : null,
    relay: relayOn(),
    minutes: RUN_MS / 60_000,
    tools: WORKER_TOOLS,
    runs: await listRuns(user.id),
  });
});

export const POST = handle(async ({ request, user }) => {
  rateLimit(`cloud-start:${user.id}`, 30, 60 * 60_000);
  const p = provider();
  if (!relayOn()) throw new AccountError(errorText("cloud.needsRelay"), 503);
  await sweepSoon(p.provider, p.name);
  const input = cleanStart(await request.json().catch(() => null));
  const origin = request.headers.get("origin") || ownOrigin(request);
  const run = await startRun(p.provider, p.name, user.id, input, origin);
  await sweepSoon(p.provider, p.name);
  return json({ run, provider: { label: p.provider.label } });
});

export const DELETE = handle(async ({ request, user }) => {
  const p = provider();
  const run = await stopRun(p.provider, user.id, new URL(request.url).searchParams.get("id") ?? "");
  return json({ run });
});
