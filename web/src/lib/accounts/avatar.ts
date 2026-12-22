/**
 * The picture every account has (docs/product/accounts.md#profile-pictures): a soft blend of three colours worked out
 * from the account's id. Nothing is stored, and a new name or email doesn't change it.
 */

/** Each blend: the colour all over, a light one on one side and a deep one opposite. */
const BLENDS = [
  ["#ff8a5b", "#ffd36e", "#f2547d"],
  ["#5b8cff", "#8fe3ff", "#7a5cff"],
  ["#1fb58f", "#b6f09c", "#1787b8"],
  ["#b06bff", "#ffa8d9", "#5a5cf0"],
  ["#ffb52e", "#fff0a3", "#ff7a45"],
  ["#f0568c", "#ffc2a8", "#a845d6"],
  ["#17a2b8", "#a5f2dc", "#3568e0"],
  ["#6bbf4b", "#f3ee8b", "#16967a"],
] as const;

/** FNV-1a with a final mix, so ids that differ by one character still land far apart. */
function hash(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

/** The blend of an account's picture, for a client that draws it itself. */
export interface AvatarBlend {
  /** The colour all over, the light one and the deep one opposite it. */
  colors: readonly [string, string, string];
  /** Where the light side sits, on a ring around the middle, in degrees. */
  angle: number;
}

export function avatarBlend(id: string): AvatarBlend {
  const h = hash(id);
  // The angle is the rest of the hash, as one of 360 degrees.
  return { colors: BLENDS[h % BLENDS.length], angle: Math.floor(h / BLENDS.length) % 360 };
}

/** The CSS `background` of an account's picture, `size` pixels across. */
export function avatarBackground(id: string, size: number): string {
  const blend = avatarBlend(id);
  const [base, light, deep] = blend.colors;
  const angle = (blend.angle * Math.PI) / 180;
  const x = 37.5 * Math.cos(angle);
  const y = 37.5 * Math.sin(angle);
  const glow = (colour: string, dx: number, dy: number, radius: number) =>
    `radial-gradient(circle ${(size * radius).toFixed(1)}px at ${(50 + dx).toFixed(1)}% ${(50 + dy).toFixed(1)}%, ${colour}, ${colour}00)`;
  return `${glow(light, x, y, 0.725)}, ${glow(deep, -x, -y, 0.7)}, ${base}`;
}
