import "server-only";

import { lookup } from "node:dns/promises";

import { checkUrl, isPublicIp } from "@/lib/search/url-guard";
import { translator } from "@/lib/i18n/core";

const errorText = translator("errors");

/**
 * The SSRF guard for provider endpoints and the user's own SearXNG (docs/operations/security.md): a base URL is
 * chosen by the user, so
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

/** The guard's words for what the address is for: a model provider, or the user's own SearXNG. */
const WORDS = {
  provider: {
    invalid: "That provider address isn't valid.",
    scheme: "Provider addresses must start with https://.",
    credentials: "Provider addresses can't contain a user name or password.",
    local: "This server only connects to public addresses. Local models (Ollama, LM Studio) work when you run NeuralGTR yourself with NEURALGTR_LOCAL_PROVIDERS=1.",
  },
  search: {
    invalid: "That SearXNG address isn't valid.",
    scheme: "SearXNG addresses must start with https://.",
    credentials: "SearXNG addresses can't contain a user name or password.",
    local: "This server only connects to public addresses. A SearXNG on your own computer works in NeuralGTR Desktop, or when you run NeuralGTR yourself with NEURALGTR_LOCAL_PROVIDERS=1.",
  },
};

/** Throws EndpointError when `raw` may not be fetched. */
export async function checkEndpoint(raw: string, purpose: keyof typeof WORDS = "provider"): Promise<URL> {
  const words = WORDS[purpose];
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new EndpointError(words.invalid);
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new EndpointError(words.scheme);
  if (url.username || url.password) throw new EndpointError(words.credentials);
  if (allowLocal()) return url;
  if (!checkUrl(url.toString())) throw new EndpointError(words.local);
  const addrs = await lookup(url.hostname, { all: true }).catch(() => []);
  if (!addrs.length) throw new EndpointError(errorText("providers.hostNotFound", { host: url.hostname }));
  if (!addrs.every((a) => isPublicIp(a.address))) throw new EndpointError(words.local);
  return url;
}

/** fetch() for provider endpoints: checks the URL first and never follows a redirect. */
export const guardedFetch: typeof fetch = async (input, init) => {
  const raw = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
  await checkEndpoint(raw);
  const res = await fetch(input, { ...init, redirect: "manual" });
  if (res.status >= 300 && res.status < 400) {
    await res.body?.cancel();
    throw new EndpointError(errorText("providers.redirect"));
  }
  return res;
};
