/**
 * Marks <html data-desktop="<platform>"> before first paint, so the title bar and sidebar styles in globals.css never
 * flash. Inlined in the root layout's <head>, so it is in no "use client" file: from one, <head> would wait for that
 * file and the page could stay at its loading screen (docs/product/web.md#nothing-in-head-waits).
 */
export const DESKTOP_SCRIPT = `try{var d=window.neuralgtrDesktop;if(d&&typeof d.platform==="string")document.documentElement.setAttribute("data-desktop",d.platform)}catch(e){}`;
