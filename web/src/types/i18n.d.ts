// Typed message keys and ICU arguments (docs/product/i18n.md#typed-keys): a key missing from the English catalog,
// or a message called without its arguments, is a type error. Strict argument types come from the `.d.json.ts`
// files next.config.ts generates for each catalog during `next dev` and `next build`.
import type { formats } from "@/lib/i18n/formats";
import type { Locale, Messages } from "@/messages";

declare module "use-intl" {
  interface AppConfig {
    Locale: Locale;
    Messages: Messages;
    Formats: typeof formats;
  }
}
