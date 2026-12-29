/**
 * The bot check widget's lifecycle on sign-up and "Forgot password?" (docs/product/accounts.md#bot-check;
 * web/AGENTS.md#lifecycles-are-state-machines): Cloudflare's script loads and draws the widget, the visitor passes it
 * and gets a one-time token, which a submit uses up. Pure; components/account/bot-check.tsx is the driver.
 */

export type BotCheckState =
  /** The script is loading, or the widget is waiting for the visitor (most pass without doing anything). */
  | { status: "waiting"; attempt: number }
  | { status: "passed"; attempt: number; token: string }
  /** The script didn't load (a blocker, no network) or the widget reported an error. */
  | { status: "failed"; attempt: number; reason: "load" | "widget" };

export type BotCheckEvent =
  | { type: "passed"; attempt: number; token: string }
  /** Tokens last five minutes; the widget then asks again by itself. */
  | { type: "expired"; attempt: number }
  | { type: "failed"; attempt: number; reason: "load" | "widget" }
  /** A submit used the token (or the visitor pressed Try again): a new round of the widget. */
  | { type: "reset" };

export const startBotCheck = (): BotCheckState => ({ status: "waiting", attempt: 1 });

export function botCheckTransition(state: BotCheckState, event: BotCheckEvent): BotCheckState {
  if (event.type === "reset") return { status: "waiting", attempt: state.attempt + 1 };
  // A callback from a widget round that a reset already replaced.
  if (event.attempt !== state.attempt) return state;
  switch (event.type) {
    case "passed":
      return { status: "passed", attempt: state.attempt, token: event.token };
    case "expired":
      return state.status === "passed" ? { status: "waiting", attempt: state.attempt } : state;
    case "failed":
      return { status: "failed", attempt: state.attempt, reason: event.reason };
  }
}

/** The token a submit sends, or null when the visitor hasn't passed (yet). */
export const botCheckToken = (s: BotCheckState): string | null => (s.status === "passed" ? s.token : null);
