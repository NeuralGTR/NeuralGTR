import type { SessionInfo } from "@/lib/accounts/types";
import { accountsMode, currentUser, json } from "@/lib/server/accounts/http";
import { getSettings, toPublic } from "@/lib/server/accounts/store";

/** Who is signed in, and how accounts work on this server. The app asks this once on load. */
export function GET(request: Request) {
  const mode = accountsMode();
  if (mode === "off") return json({ mode, user: null, signup: "closed", announcement: "", signupPromptEvery: 0 } satisfies SessionInfo);
  const s = currentUser(request);
  const settings = getSettings();
  return json({
    mode,
    user: s ? toPublic(s.user) : null,
    signup: settings.signup,
    announcement: settings.announcement,
    signupPromptEvery: mode === "optional" ? settings.signupPromptEvery : 0,
  } satisfies SessionInfo);
}
