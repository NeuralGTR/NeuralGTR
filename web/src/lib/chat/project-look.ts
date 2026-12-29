/**
 * A project's tile (docs/product/web.md#projects): one of a fixed set of line icons on a flat tint. The ids are stored
 * on the project, synced and shared, so the server keeps only ids from these lists.
 */

export const PROJECT_ICONS = [
  "folder",
  "book",
  "code",
  "bulb",
  "chat",
  "chart",
  "canvas",
  "globe",
  "image",
  "terminal",
  "sparkle",
  "heart",
  "flag",
  "shield",
  "scale",
  "bolt",
] as const;

export type ProjectIconId = (typeof PROJECT_ICONS)[number];

/** Each colour as the icon's ink; the tile's background is the same colour, faint (project-tile.tsx). */
export const PROJECT_COLORS = {
  gray: "#8e8e93",
  red: "#e5484d",
  orange: "#f76b15",
  amber: "#d6a000",
  green: "#30a46c",
  teal: "#12a594",
  blue: "#3e63dd",
  violet: "#8e4ec6",
  pink: "#d6409f",
} as const;

export type ProjectColorId = keyof typeof PROJECT_COLORS;

export const isProjectIcon = (v: unknown): v is ProjectIconId => typeof v === "string" && (PROJECT_ICONS as readonly string[]).includes(v);
export const isProjectColor = (v: unknown): v is ProjectColorId => typeof v === "string" && Object.hasOwn(PROJECT_COLORS, v);
