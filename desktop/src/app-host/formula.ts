/**
 * A formula as a drawing for the native app (docs/product/desktop-core.md#visual-answers). The web app lays formulas out with
 * KaTeX, which needs a browser; MathJax gives the same letters as shapes, with no words to find a font for.
 */

import { MathJaxTexFont } from "@mathjax/mathjax-tex-font/js/svg.js";
import { liteAdaptor } from "@mathjax/src/js/adaptors/liteAdaptor.js";
import { RegisterHTMLHandler } from "@mathjax/src/js/handlers/html.js";
import { TeX } from "@mathjax/src/js/input/tex.js";
import "@mathjax/src/js/input/tex/ams/AmsConfiguration.js";
import "@mathjax/src/js/input/tex/boldsymbol/BoldsymbolConfiguration.js";
import "@mathjax/src/js/input/tex/braket/BraketConfiguration.js";
import "@mathjax/src/js/input/tex/cancel/CancelConfiguration.js";
import "@mathjax/src/js/input/tex/color/ColorConfiguration.js";
import "@mathjax/src/js/input/tex/newcommand/NewcommandConfiguration.js";
import { mathjax } from "@mathjax/src/js/mathjax.js";
import { SVG } from "@mathjax/src/js/output/svg.js";

import { translator } from "@/lib/i18n/core";

/** `width`, `height` and how far it reaches below the line (`depth`) are in ems. */
export type Formula = { svg: string; width: number; height: number; depth: number };

const PACKAGES = ["base", "ams", "newcommand", "boldsymbol", "braket", "cancel", "color"];
/** Longer than any formula worth reading. */
const LONGEST = 20_000;

let adaptor: ReturnType<typeof liteAdaptor> | undefined;

/** Throws with what is wrong with it. Each one is read on its own: what a formula defines is gone after it, as in the web app. */
export function formula(tex: string, display: boolean): Formula {
  if (tex.length > LONGEST) throw new Error(translator("code")("hostErrors.tooLongToDraw"));
  if (!adaptor) RegisterHTMLHandler((adaptor = liteAdaptor()));
  const wrong = (_: unknown, error: { message: string }) => {
    throw new Error(error.message);
  };
  const page = mathjax.document("", {
    InputJax: new TeX({ packages: PACKAGES, formatError: wrong, maxMacros: 1000 }),
    // One drawing for each, not one for every part that a line may break after.
    OutputJax: new SVG({ fontCache: "none", fontData: MathJaxTexFont, linebreaks: { inline: false } }),
  });
  // Without its notes about what each shape was in the source.
  const svg = adaptor.innerHTML(page.convert(tex, { display })).replace(/ data-[\w-]+="[^"]*"/g, "");
  const box = /viewBox="([-\d. ]+)"/.exec(svg)?.[1].split(" ").map(Number);
  if (box?.length !== 4 || !(box[2] > 0 && box[3] > 0)) throw new Error("Nothing to draw.");
  const [, top, width, height] = box.map((n) => n / 1000);
  // Its size is the text's around it, which the app knows.
  return { svg: svg.replace(/ (?:style|width|height)="[^"]*"/g, (a, at) => (at < svg.indexOf(">") ? "" : a)), width, height, depth: height + top };
}
