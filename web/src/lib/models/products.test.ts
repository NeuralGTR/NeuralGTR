import { describe, expect, it } from "vitest";

import { agentSystemPrompt } from "@/lib/agent/prompt";
import { DOWNLOAD_URL, EXTENSION_URL } from "@/lib/site";

import { productsBlock } from "./products";

describe("productsBlock", () => {
  it("lists every product and marks where the conversation runs", () => {
    const text = productsBlock({ here: "desktop" });
    for (const name of ["Browser app", "Desktop app", "NeuralGTR Code", "ngtr", "Browser extension", "Code on your phone"]) expect(text).toContain(`- ${name}`);
    expect(text.match(/\(You are here\.\)/g)).toHaveLength(1);
    expect(text).toMatch(/- Desktop app[^\n]*\(You are here\.\)/);
  });

  it("answers first, then recommends the product that would do the task, once, and only what isn't connected", () => {
    const text = productsBlock({ here: "desktop" });
    expect(text).toContain("answer it fully for where they are now");
    expect(text).toContain("the extension for a task on a website");
    expect(text).toContain("Say it once per conversation");
    expect(text).toContain("don't recommend what they already have connected here: use it");
  });

  it("tells the model to use the extension when it is connected, and that the user has it when it is only on the account", () => {
    expect(productsBlock({ here: "web", browser: true })).toContain("Connected here now: use its user_browser_* tools.");
    const elsewhere = productsBlock({ here: "web", extensionOnAccount: true });
    expect(elsewhere).toContain("The user has it, but it isn't connected here.");
    expect(elsewhere).not.toMatch(/Chrome Web Store|Install:/);
  });

  it("never offers a download that doesn't exist yet", () => {
    const web = productsBlock({ here: "web" });
    if (DOWNLOAD_URL) expect(web).toContain("Download: neuralgtr.com/download.");
    else expect(web).toContain("Not released yet (neuralgtr.com/download says when).");
    if (EXTENSION_URL) expect(web).toContain(`Install: ${EXTENSION_URL}.`);
    else expect(web).toContain("Not in the Chrome Web Store yet");
    // In the desktop app the user has it: no download line for it.
    expect(productsBlock({ here: "desktop" })).not.toMatch(/- Desktop app[^\n]*(Download:|Not released yet)/);
  });

  it("says whether computer access and screen control are on in a desktop chat", () => {
    expect(productsBlock({ here: "desktop", computer: true, screen: true })).toContain("Computer access is on in this chat. Screen control is on.");
    expect(productsBlock({ here: "desktop" })).toContain("Settings → Chat → Computer access turns it on");
  });

  it("points long tasks at what keeps running, with ngtr's own way in ngtr", () => {
    expect(productsBlock({ here: "code" })).toContain("sessions run with the window closed, /goal works until the objective is done");
    expect(productsBlock({ here: "ngtr" })).toContain("`ngtr -p` runs one task to its end");
  });

  it("knows a desktop chat can hand its task to Code, and calls continue_in_code only where it is offered", () => {
    expect(productsBlock({ here: "web" })).toContain("the chat's menu → Continue in Code");
    expect(productsBlock({ here: "web" })).not.toContain("continue_in_code");
    const desktop = productsBlock({ here: "desktop", handoff: true });
    expect(desktop).toContain("From this chat you can move it yourself: continue_in_code, once the user wants it.");
    expect(desktop).toContain("offer to move it there; with a yes, call continue_in_code");
  });

  it("tells Code how to connect the user's browser only while it isn't", () => {
    expect(productsBlock({ here: "code" })).toContain("To give you their browser in Code:");
    expect(productsBlock({ here: "code", browser: true })).not.toContain("To give you their browser in Code:");
    expect(productsBlock({ here: "web" })).not.toContain("To give you their browser in Code:");
  });

  it("reaches Code's system prompt", () => {
    const products = productsBlock({ here: "code" });
    const prompt = agentSystemPrompt({ products, projectName: "p", root: "/p", platform: "darwin", sandbox: false, network: true, mode: "ask", instructions: null });
    expect(prompt).toContain(products);
  });
});
