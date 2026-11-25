import "server-only";

import { lookup } from "node:dns/promises";

import { checkUrl, isPublicIp } from "@/lib/search/url-guard";

/**
 * The SSRF guard for provider endpoints (docs/operations/security.md): a base URL is chosen by the user, so
 * every request to it is checked like a page fetch: http(s) only, no credentials in the URL, and
 * the host must resolve only to public addresses. Redirects are refused (an API endpoint has no
 * reason to redirect, and following one would skip the check).
 *
 * `NEURALGTR_LOCAL_PROVIDERS=1` allows private and local addresses (Ollama, LM Studio on the same
 * machine). Only for a self-hosted or desktop install where the server and the user are the same
 * person: on a hosted server it would let any visitor reach the server's own network.
 */

export class EndpointError extends Error {}

const allowLocal = () => process.env.NEURALGTR_LOCAL_PROVIDERS === "1";

/** Throws EndpointError when `raw` may not be fetched. */
export async function checkEndpoint(raw: string): Promise<URL> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new EndpointError("That provider address isn't valid.");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new EndpointError("Provider addresses must start with https://.");
  if (url.username || url.password) throw new EndpointError("Provider addresses can't contain a user name or password.");
  if (allowLocal()) return url;
  const local =
    "This server only connects to public addresses. Local models (Ollama, LM Studio) work when you run NeuralGTR yourself with NEURALGTR_LOCAL_PROVIDERS=1.";
  if (!checkUrl(url.toString())) throw new EndpointError(local);
  const addrs = await lookup(url.hostname, { all: true }).catch(() => []);
  if (!addrs.length) throw new EndpointError(`Couldn't find ${url.hostname}.`);
  if (!addrs.every((a) => isPublicIp(a.address))) throw new EndpointError(local);
  return url;
}

/** fetch() for provider endpoints: checks the URL first and never follows a redirect. */
export const guardedFetch: typeof fetch = async (input, init) => {
  const raw = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
  await checkEndpoint(raw);
  const res = await fetch(input, { ...init, redirect: "manual" });
  if (res.status >= 300 && res.status < 400) {
    await res.body?.cancel();
    throw new EndpointError("The provider answered with a redirect, which isn't followed. Check its address.");
  }
  return res;
};
