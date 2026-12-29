/**
 * The size a tab's screenshot is taken at. CDP captures in device pixels, so on a 2x screen a picture is twice
 * the page's size, and a point the model reads off it would click twice as far as meant (user_browser_click
 * takes page pixels). Capturing at 1/devicePixelRatio makes one picture pixel one page pixel. A very wide or
 * tall viewport is scaled down further to MAX_SHOT_SIDE (models downscale anything bigger, and the request
 * grows), and `factor` says how to turn a point in the picture back into page pixels.
 */
export const MAX_SHOT_SIDE = 1568;

export interface Viewport {
  width: number;
  height: number;
  dpr: number;
}

export function shotClip(v: Viewport): { clip: { x: 0; y: 0; width: number; height: number; scale: number }; factor: number } {
  const width = Math.max(1, Math.round(v.width));
  const height = Math.max(1, Math.round(v.height));
  const fit = Math.min(1, MAX_SHOT_SIDE / Math.max(width, height));
  const dpr = v.dpr > 0 && Number.isFinite(v.dpr) ? v.dpr : 1;
  return { clip: { x: 0, y: 0, width, height, scale: fit / dpr }, factor: 1 / fit };
}
