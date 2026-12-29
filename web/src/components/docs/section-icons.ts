import type { SiteIconName } from "@/components/site/parts";
import type { DocSection } from "@/lib/docs/pages";

/** Each docs section's mark: the sidebar's group titles and the home's topic cards. */
export const SECTION_ICONS: Record<DocSection, SiteIconName> = {
  start: "bolt",
  apps: "computer",
  models: "cloud",
  features: "chat",
  code: "code",
  privacy: "lock",
  help: "question",
};
