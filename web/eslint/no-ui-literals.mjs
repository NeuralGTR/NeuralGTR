/**
 * `i18n/no-ui-literals`: no hard-coded words in the UI of migrated files (docs/product/i18n.md#the-lint-rule).
 * Reports text between JSX tags, string literals rendered as children (`{on ? "Unpin" : "Pin"}`), user-facing JSX
 * attributes (`aria-label`, `title`, `placeholder`, ...) and the same names as object keys (`{ label: "Search" }`,
 * the shape menus and toolbars take). A string counts only if it has a letter, so symbols, numbers and
 * separators (`·`, `⌘`, `#`) stay inline. Everything else (class names, ids, URLs, `data-*`) is left alone.
 */

const UI_NAMES = new Set([
  "alt",
  "aria-description",
  "aria-label",
  "aria-placeholder",
  "aria-roledescription",
  "aria-valuetext",
  "description",
  "empty",
  "eyebrow",
  "hint",
  "label",
  "next",
  "placeholder",
  "prev",
  "title",
]);

const LETTER = /\p{L}/u;

/** The static text of a string literal or an expression-free template, else null. */
function staticText(node) {
  if (node.type === "Literal" && typeof node.value === "string") return node.value;
  if (node.type === "TemplateLiteral" && node.expressions.length === 0) return node.quasis[0].value.cooked ?? "";
  return null;
}

/** String literals a rendered expression can evaluate to: through `a ? b : c`, `a && b`, `a ?? b`, `a || b`. */
function* rendered(node) {
  if (!node) return;
  if (node.type === "ConditionalExpression") {
    yield* rendered(node.consequent);
    yield* rendered(node.alternate);
  } else if (node.type === "LogicalExpression") {
    if (node.operator !== "&&") yield* rendered(node.left);
    yield* rendered(node.right);
  } else if (staticText(node) !== null) {
    yield node;
  } else if (node.type === "TemplateLiteral") {
    // `${count} files`: words around an interpolation are UI text too.
    if (node.quasis.some((q) => LETTER.test(q.value.cooked ?? ""))) yield node;
  }
}

function attributeName(node) {
  return node.name.type === "JSXNamespacedName" ? `${node.name.namespace.name}:${node.name.name.name}` : node.name.name;
}

function propertyName(node) {
  if (node.computed) return null;
  if (node.key.type === "Identifier") return node.key.name;
  return typeof node.key.value === "string" ? node.key.value : null;
}

/** @type {import("eslint").Rule.RuleModule} */
export const noUiLiterals = {
  meta: {
    type: "problem",
    docs: { description: "Disallow hard-coded user-facing strings; use a message from the catalog (docs/product/i18n.md)." },
    messages: { literal: 'Hard-coded UI text "{{text}}": add it to web/src/messages/en/ and use t() (docs/product/i18n.md).' },
    schema: [],
  },
  create(context) {
    const report = (node, text) =>
      context.report({ node, messageId: "literal", data: { text: text.trim().replace(/\s+/g, " ").slice(0, 40) } });
    const check = (expression) => {
      for (const node of rendered(expression)) {
        const text = staticText(node) ?? node.quasis.map((q) => q.value.cooked).join("…");
        if (LETTER.test(text)) report(node, text);
      }
    };
    return {
      JSXText(node) {
        if (LETTER.test(node.value)) report(node, node.value);
      },
      JSXExpressionContainer(node) {
        if (node.parent.type === "JSXElement" || node.parent.type === "JSXFragment") check(node.expression);
      },
      JSXAttribute(node) {
        if (!node.value || !UI_NAMES.has(attributeName(node))) return;
        if (node.value.type === "Literal") check(node.value);
        else if (node.value.type === "JSXExpressionContainer") check(node.value.expression);
      },
      Property(node) {
        const name = propertyName(node);
        if (name && UI_NAMES.has(name)) check(node.value);
      },
    };
  },
};

const plugin = { rules: { "no-ui-literals": noUiLiterals } };

export default plugin;
