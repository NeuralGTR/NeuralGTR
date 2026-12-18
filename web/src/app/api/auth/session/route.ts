import type { SessionInfo } from "@/lib/accounts/types";
import { accountsMode, currentUser, json } from "@/lib/server/accounts/http";
import { botCheckSiteKey, getSettings, googleEnabled, hasExtensionSession, toPublic } from "@/lib/server/accounts/store";
import { mailEnabled } from "@/lib/server/mail/mail";
import { sharedProjectsOn } from "@/lib/server/sharing/projects";
import { sharedModelsOn } from "@/lib/server/sharing/model-shares";
import { cloudCodingOn } from "@/lib/server/cloud/broker";
import { requestSurface } from "@/lib/server/request-surface";
import { adminLink, appLink } from "@/lib/surface";

/** Who is signed in, and how accounts work on this server. The app asks this once on load. */
export async function GET(request: Request) {
  const mode = accountsMode();
  if (mode === "off") return json({ mode, user: null, signup: "closed", announcement: "", signupPromptEvery: 0, google: false } satisfies SessionInfo);
  const s = await currentUser(request, { bearer: true });
  const settings = await getSettings();
  // The admin console's sign-in page offers no sign-up; accounts are made on the product.
  const where = await requestSurface();
  const console = where === "admin";
  return json({
    mode,
    user: s ? toPublic(s.user) : null,
    signup: console ? "closed" : settings.signup,
    announcement: console ? "" : settings.announcement,
    signupPromptEvery: mode === "optional" && !console ? settings.signupPromptEvery : 0,
    adminUrl: s?.user.role === "admin" ? adminLink(where) : null,
    appUrl: appLink(where),
    console,
    google: !console && googleEnabled(),
    extension: s ? await hasExtensionSession(s.user.id) : false,
    mail: mailEnabled(),
    sharedProjects: !console && sharedProjectsOn(),
    sharedModels: !console && sharedModelsOn(),
    cloudCoding: !console && cloudCodingOn(),
    botCheck: console ? null : botCheckSiteKey(),
  } satisfies SessionInfo);
}
