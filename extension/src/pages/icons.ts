/** The extension pages' icons: fixed SVG markup only (never text from a page or a model), put in `[data-icon]` elements. */

const stroke = (d: string, size = 18) =>
  `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;

export const ICONS: Record<string, string> = {
  // The NeuralGTR mark, as in web/src/components/ui/icons.tsx (LogoMark).
  logo: `<svg viewBox="0 0 300 300" aria-hidden="true"><path fill="currentColor" d="M50 0H112L225 188.5V0H250A50 50 0 0 1 300 50V250A50 50 0 0 1 250 300H188L75 111.5V300H50A50 50 0 0 1 0 250V50A50 50 0 0 1 50 0Z"/></svg>`,
  history: stroke('<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5M12 7v5l3 2"/>'),
  new: stroke('<path d="M12 20H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v6"/><path d="M18 15v6M15 18h6"/>'),
  more: stroke('<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>'),
  up: stroke('<path d="M12 19V5M6 11l6-6 6 6"/>', 16),
  stop: '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor"/></svg>',
  tab: stroke('<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18"/>', 14),
  check: stroke('<path d="m5 12 4 4 10-10"/>', 14),
  copy: stroke('<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/>', 14),
  cross: stroke('<path d="M6 6l12 12M18 6 6 18"/>', 14),
  globe: stroke('<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>', 14),
  chevron: stroke('<path d="m9 6 6 6-6 6"/>', 14),
  pause: stroke('<path d="M9 5v14M15 5v14"/>', 14),
  play: stroke('<path d="m7 4 13 8-13 8z"/>', 14),
  image: stroke('<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="1.6"/><path d="m21 16-5-5-9 9"/>', 17),
  lock: stroke('<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>', 13),
  info: stroke('<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>', 14),
  alert: stroke('<path d="M12 8v5M12 16h.01"/><circle cx="12" cy="12" r="9"/>', 14),
  chat: stroke('<path d="M4 5h16v11H8l-4 4z"/>', 16),
};

/** Fills every `[data-icon]` under root with its icon. */
export function fillIcons(root: ParentNode = document) {
  for (const el of root.querySelectorAll<HTMLElement>("[data-icon]")) setIcon(el, el.dataset.icon ?? "");
}

export function setIcon(el: HTMLElement, name: string) {
  el.dataset.icon = name;
  el.innerHTML = ICONS[name] ?? "";
}
