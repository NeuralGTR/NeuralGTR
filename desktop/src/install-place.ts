/**
 * On macOS, an app opened from Downloads (or a disk image) runs from a read-only, randomised copy: it can't update
 * itself and isn't in Launchpad. So at launch the packaged app offers once to move itself to Applications, as Mac apps
 * downloaded from the web do (docs/product/desktop.md#installing-on-a-mac). "Not Now" is remembered.
 */

import { existsSync, writeFileSync } from "node:fs";
import path from "node:path";

import { app, dialog } from "electron";

import { systemLocale, translator } from "./i18n.js";

const t = translator("desktop.install", () => systemLocale(app.getPreferredSystemLanguages()));

/** True when the app is moving (it quits and opens again from Applications): start nothing else. */
export async function offerMoveToApplications(): Promise<boolean> {
  if (process.platform !== "darwin" || !app.isPackaged || app.isInApplicationsFolder()) return false;
  const declined = path.join(app.getPath("userData"), "stay-outside-applications");
  if (existsSync(declined)) return false;
  const { response } = await dialog.showMessageBox({
    type: "question",
    message: t("moveTitle"),
    detail: t("moveDetail"),
    buttons: [t("move"), t("notNow")],
    defaultId: 0,
    cancelId: 1,
  });
  if (response !== 0) {
    writeFileSync(declined, "");
    return false;
  }
  try {
    // Asks the user's permission itself if Applications needs it, and replaces an older copy there.
    return app.moveToApplicationsFolder({ conflictHandler: () => true });
  } catch (e) {
    dialog.showErrorBox(t("moveFailed"), e instanceof Error ? e.message : String(e));
    return false;
  }
}
