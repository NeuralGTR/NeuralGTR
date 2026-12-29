import { describe, expect, it } from "vitest";

import { ENGINE_HAS, readManifest } from "./browser-extension-rules.js";

const none = () => undefined;
const base = { manifest_version: 3, name: "Notes", version: "1.2" };

describe("an extension's manifest", () => {
  it("lists every site it asks for, whatever part of the manifest asks", () => {
    expect(readManifest({ ...base, permissions: ["storage", "https://a.test/*"], host_permissions: ["https://b.test/*"], optional_host_permissions: ["https://c.test/*"], content_scripts: [{ matches: ["https://d.test/*"] }, null] }, none)).toEqual({
      name: "Notes", version: "1.2", hosts: ["https://a.test/*", "https://b.test/*", "https://c.test/*", "https://d.test/*"], everySite: false, blocks: false, missing: [],
    });
  });
  it.each(["<all_urls>", "*://*/*", "https://*/*", "https://*.com/*"])("says %s means every site", (h) => expect(readManifest({ ...base, host_permissions: [h] }, none)).toMatchObject({ everySite: true }));
  it("names what won't work here", () => {
    expect(readManifest({ ...base, permissions: ["cookies", "tabs"], action: {}, side_panel: {} }, none)).toMatchObject({ missing: ["cookies", "action", "side_panel"] });
  });
  it("names what won't work in the native app's engine, which runs no older kind", () => {
    const wants = { ...base, permissions: ["alarms", "tabs", "activeTab", "management", "storage"], commands: {} };
    expect(readManifest(wants, none, ENGINE_HAS)).toMatchObject({ missing: ["tabs", "activeTab", "management", "commands"] });
    expect(readManifest({ ...base, manifest_version: 2 }, none, ENGINE_HAS)).toEqual({ error: "old" });
    expect(readManifest({ ...base, manifest_version: 2 }, none)).toMatchObject({ name: "Notes" });
  });
  it("says that one can block what websites load, only where that works", () => {
    const wants = { ...base, permissions: ["declarativeNetRequest", "declarativeNetRequestFeedback"], declarative_net_request: { rule_resources: [] } };
    expect(readManifest(wants, none, ENGINE_HAS)).toMatchObject({ blocks: true, hosts: [], missing: ["declarativeNetRequestFeedback"] });
    expect(readManifest(wants, none)).toMatchObject({ blocks: false, missing: ["declarativeNetRequest", "declarativeNetRequestFeedback", "declarative_net_request"] });
  });
  it("shows a translated name", () => {
    expect(readManifest({ ...base, name: "__MSG_app__" }, (k) => (k === "app" ? "Real name" : undefined))).toMatchObject({ name: "Real name" });
  });
  it.each<[string, unknown]>([["no object", "x"], ["a list", []], ["no version", { ...base, version: undefined }], ["an odd version", { ...base, version: "1.x" }], ["manifest 1", { ...base, manifest_version: 1 }], ["a blank name", { ...base, name: " " }]])("refuses %s", (_w, m) => expect(readManifest(m, none)).toEqual({ error: "manifest" }));
  it("refuses a theme", () => expect(readManifest({ ...base, theme: {} }, none)).toEqual({ error: "theme" }));
});
