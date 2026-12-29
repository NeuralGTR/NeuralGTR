"use client";

import { useEffect, useState } from "react";

import { onPreferences, readPreferences, type Preferences } from "@/lib/sync/preferences";

/** The synced preferences as they are now (lib/sync/preferences.ts), read again whenever one of them changes. */
export function usePreferences(): Preferences {
  const [prefs, setPrefs] = useState(readPreferences);
  useEffect(() => {
    const read = () =>
      setPrefs((prev) => {
        const next = readPreferences();
        return JSON.stringify(next) === JSON.stringify(prev) ? prev : next;
      });
    read();
    return onPreferences(read);
  }, []);
  return prefs;
}
