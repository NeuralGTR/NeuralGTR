import { useId } from "react";

import { PEOPLE, type PersonName } from "./people-data";

/** Each person's colour (site.css --peep-1 … --peep-5) and which way they face; some are turned from the originals. */
const LOOK: Record<PersonName, { colour: 1 | 2 | 3 | 4 | 5; flip?: boolean }> = {
  wave: { colour: 1 },
  point: { colour: 3, flip: true },
  talk: { colour: 2 },
  walk: { colour: 5, flip: true },
  stand: { colour: 4 },
  arms: { colour: 3 },
  chair: { colour: 2, flip: true },
  sit: { colour: 4, flip: true },
  squat: { colour: 5 },
  think: { colour: 1, flip: true },
  bust: { colour: 2 },
  shades: { colour: 1 },
};

/**
 * One of the website's hand-drawn people (people-data.ts, after Open Peeps, CC0), redrawn in the site's own style:
 * heavier ink lines, a flat colour of their own, a sticker edge in that colour around the figure (so it reads on
 * light and dark tiles alike), and some turned to face the other way (site.css).
 * Decorative unless given a `label`.
 */
export function Person({ name, className = "", label, delay }: { name: PersonName; className?: string; label?: string; delay?: number }) {
  const p = PEOPLE[name];
  const look = LOOK[name];
  const [, , w, h] = p.viewBox.split(" ").map(Number);
  const turn = look.flip ? ` transform="translate(${w} 0) scale(-1 1)"` : "";
  // The drawing is written once and drawn twice, edge under ink: the two <use> copies only set the colours and line
  // widths that site.css reads, so the page carries each figure's paths once instead of twice.
  const id = `peep-${useId().replace(/[^\w-]/g, "")}`;
  const body = `<defs><g id="${id}"${turn}>${p.body}</g></defs><use href="#${id}" class="peep-edge"/><use href="#${id}" class="peep-ink"/>`;
  // The edge's width in the drawing's own units, so every figure gets the same edge at the same height.
  const edge = Math.round(Math.max(w, h) * 0.05);
  const style = { "--peep-colour": `var(--peep-${look.colour})`, "--peep-edge": `${edge}px`, ...(delay === undefined ? {} : { "--sway-delay": `${delay}s` }) } as React.CSSProperties;
  return (
    <svg
      viewBox={p.viewBox}
      className={`site-person ${className}`}
      style={style}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      // Fixed artwork from this repository, never user content.
      dangerouslySetInnerHTML={{ __html: body }}
    />
  );
}
