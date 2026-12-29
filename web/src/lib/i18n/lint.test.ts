import { RuleTester } from "eslint";
import { describe, it } from "vitest";

import { noUiLiterals } from "../../../eslint/no-ui-literals.mjs";

// Contract: in migrated files, words shown to the user can't be written inline (docs/product/i18n.md#the-lint-rule),
// while class names, ids, symbols and catalog calls pass.
RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;

const tester = new RuleTester({ languageOptions: { parserOptions: { ecmaFeatures: { jsx: true } } } });

tester.run("no-ui-literals", noUiLiterals, {
  valid: [
    `<button type="button" className="px-2" data-tip="settings" aria-label={t("close")}>{t("save")}</button>`,
    `<span>{chat.title} · {count}</span>`,
    `<kbd>{KEYS}</kbd>`,
    `<p>{"·"} {"#"}{position}</p>`,
    `<input placeholder={placeholder ?? t("placeholder")} />`,
    `const items = [{ label: t("search"), icon: GlobeIcon, type: "button" }];`,
    `const e = { kind: "error", id: "abc" };`,
  ],
  invalid: [
    { code: `<button>Send now</button>`, errors: [{ messageId: "literal" }] },
    { code: `<button aria-label="Close" title="Close" />`, errors: [{ messageId: "literal" }, { messageId: "literal" }] },
    { code: `<span>{on ? "Unpin" : "Pin"}</span>`, errors: [{ messageId: "literal" }, { messageId: "literal" }] },
    { code: `<span>{shared && "Sharing…"}</span>`, errors: [{ messageId: "literal" }] },
    { code: "<span>{`${n} files`}</span>", errors: [{ messageId: "literal" }] },
    { code: `<input placeholder={busy ? t("busy") : "Ask anything"} />`, errors: [{ messageId: "literal" }] },
    { code: `const tools = [{ label: "Search the web", hint: "Always search first" }];`, errors: [{ messageId: "literal" }, { messageId: "literal" }] },
  ],
});
