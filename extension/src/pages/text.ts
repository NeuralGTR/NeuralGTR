/**
 * The pages' fixed words: an element's `data-i18n` names the `extension` message for its text, and `data-i18n-title`,
 * `data-i18n-placeholder` and `data-i18n-aria-label` the one for that attribute (docs/product/i18n.md#the-browser-extension).
 * The catalog test reads these keys from public/*.html.
 */

import { messageLookup } from "@/lib/i18n/core";
import { browserLocale } from "@/lib/i18n/locale";

const ATTRIBUTES = ["title", "placeholder", "aria-label"];

export function fillText(root: ParentNode = document) {
  const text = messageLookup("extension", browserLocale());
  for (const el of root.querySelectorAll<HTMLElement>("[data-i18n]")) el.textContent = text(el.dataset.i18n!);
  for (const name of ATTRIBUTES) {
    for (const el of root.querySelectorAll(`[data-i18n-${name}]`)) el.setAttribute(name, text(el.getAttribute(`data-i18n-${name}`)!));
  }
}
