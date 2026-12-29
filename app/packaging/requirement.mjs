// By what macOS knows the Mac app again (docs/product/desktop-core.md#the-keychain). The app's entry in the keychain opens without a question
// only for a program that meets the requirement of the one that made it. So a release's must name the app and the team and nothing of one
// version, such as the hash of its code, or every update would ask for the user's password.
//   node app/packaging/requirement.mjs <the .app>   with APPLE_SIGN_IDENTITY: fails unless it is as a release needs it
import { execFileSync } from "node:child_process";

import { appleTeam } from "./engine-signed.mjs";
import { ID } from "./stage.mjs";

/** The requirement in the app's signature. */
export function requirementOf(bundle) {
  const all = execFileSync("/usr/bin/codesign", ["-d", "-r-", bundle], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  const own = /^(?:# )?designated => (.*)$/m.exec(all)?.[1];
  if (!own) throw new Error(`${bundle} has no requirement.`);
  return own;
}

/** Whether this is what codesign writes for a Developer ID: the app's id, Apple's chain and the team, word for word. */
export function lasts(requirement, id, team) {
  const words = requirement.replaceAll("/* exists */", "exists").replaceAll('"', "");
  return words === `identifier ${id} and anchor apple generic and certificate 1[field.1.2.840.113635.100.6.2.6] exists and certificate leaf[field.1.2.840.113635.100.6.1.13] exists and certificate leaf[subject.OU] = ${team}`;
}

export function refuseUnlasting(bundle, team) {
  const own = requirementOf(bundle);
  if (!lasts(own, ID, team)) throw new Error(`macOS wouldn't know the next version again, and would ask for the user's password. ${bundle} is known by: ${own}`);
}

if (import.meta.main) {
  const team = appleTeam(process.env.APPLE_SIGN_IDENTITY);
  if (!team) throw new Error("APPLE_SIGN_IDENTITY says whose signature it must be.");
  refuseUnlasting(process.argv[2], team);
  console.log("macOS will know the next version again.");
}
