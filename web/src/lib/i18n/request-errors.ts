/**
 * What the server's routes answer when something is wrong, in the language of who asked (docs/product/i18n.md#outside-react).
 * Requests in different languages share the server's modules, so the language belongs to the request: it is read from its
 * headers as the request arrives and follows it through every await. `translator("errors")` reads it; work of the
 * server's own (scheduled chats) has none and stays English.
 */

import { AsyncLocalStorage } from "node:async_hooks";
import { subscribe } from "node:diagnostics_channel";
import type { IncomingHttpHeaders, IncomingMessage } from "node:http";

import { DESKTOP_LANGUAGE_HEADER, surface } from "@/lib/surface";
import { loadLocale, messagesFor } from "@/messages";
import { LOCALES, type Locale } from "@/messages/locales";

import { setRequestLanguage, type RequestLanguage } from "./core";
import { LOCALE_COOKIE, negotiateLocale } from "./locale";

/** The language a request asks for, as the proxy picks a page's (proxy.ts). */
export function languageOf(headers: IncomingHttpHeaders): Locale {
  const setting = surface() === "desktop" ? headers[DESKTOP_LANGUAGE_HEADER] : undefined;
  const cookie = headers.cookie?.split(";").map((c) => c.trim().split("=")).find(([name]) => name === LOCALE_COOKIE)?.[1];
  const saved = typeof setting === "string" ? (setting === "auto" ? undefined : setting) : cookie;
  return negotiateLocale({ cookie: saved, acceptLanguage: headers["accept-language"] });
}

/** From here on every request this process gets is answered in its own language. Once, when the server starts. */
export async function followRequests(): Promise<void> {
  await Promise.all(LOCALES.map((l) => loadLocale(l)));
  const language = new AsyncLocalStorage<RequestLanguage>();
  setRequestLanguage(() => language.getStore());
  // Node says this right before it hands the request to the server, in the same turn.
  subscribe("http.server.request.start", (message) => {
    const locale = languageOf((message as { request: IncomingMessage }).request.headers);
    language.enterWith({ locale, messages: messagesFor(locale) });
  });
}
