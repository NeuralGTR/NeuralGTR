"use client";

import { type ReactNode, useState } from "react";

/**
 * The header's hover menu (site.css `.site-menu-trigger`). Following a link in it closes it: otherwise the pointer
 * still over it and the clicked link's focus keep it open on the next page, since the layout stays mounted. It opens
 * again once the pointer leaves or focus comes back by keyboard.
 */
export function MenuTrigger({ children }: { children: ReactNode }) {
  const [closed, setClosed] = useState(false);
  return (
    <div
      className={`site-menu-trigger relative ${closed ? "site-menu-closed" : ""}`}
      onFocus={() => setClosed(false)}
      onMouseLeave={() => setClosed(false)}
      onClick={(e) => {
        if (!(e.target as HTMLElement).closest("a")) return;
        setClosed(true);
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      }}
    >
      {children}
    </div>
  );
}
