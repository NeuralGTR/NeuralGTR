import { expect, it } from "vitest";

import type { KeyPress } from "@/lib/shortcuts";

import { transition, type Recorder } from "./shortcut-recorder-machine";

const p = { mac: true, desktop: false };
const press = (key: string, code: string, mods = "") => ({ type: "pressed" as const, key: { key, code, metaKey: mods.includes("m"), ctrlKey: mods.includes("c"), altKey: mods.includes("a"), shiftKey: mods.includes("s") } satisfies KeyPress });
const listening: Recorder = { status: "listening", id: "searchChats", refused: null };

it("records free keys", () => {
  const started = transition({ status: "idle" }, { type: "record", id: "searchChats" }, {}, p).state;
  expect(started).toEqual(listening);
  // Holding ⌘ first is not an answer yet.
  expect(transition(started, press("Meta", "MetaLeft", "m"), {}, p).state).toBe(started);
  expect(transition(started, press("j", "KeyJ", "m"), {}, p)).toEqual({ state: { status: "idle" }, save: { searchChats: "mod+j" } });
});

it("keeps listening after keys that can't be used, and says why", () => {
  const r = transition(listening, press("t", "KeyT", "m"), {}, p);
  expect(r).toEqual({ state: { ...listening, refused: { combo: "mod+t", why: "reserved" } } });
  expect(transition(r.state, press("j", "KeyJ"), {}, p).state).toMatchObject({ refused: { combo: "j", why: "needs-modifier" } });
  expect(transition(r.state, press("j", "KeyJ", "m"), {}, p).save).toEqual({ searchChats: "mod+j" });
});

it("asks before taking another action's keys", () => {
  const r = transition(listening, press("b", "KeyB", "m"), {}, p);
  expect(r).toEqual({ state: { status: "conflict", id: "searchChats", combo: "mod+b", other: "sidebar" } });
  // A key pressed meanwhile is not the answer.
  expect(transition(r.state, press("j", "KeyJ", "m"), {}, p)).toEqual({ state: r.state });
  expect(transition(r.state, { type: "cancel" }, {}, p)).toEqual({ state: { status: "idle" } });
  expect(transition(r.state, { type: "take" }, {}, p).save).toEqual({ searchChats: "mod+b", sidebar: null });
});

it("stops on Esc without saving, and takes its own keys again", () => {
  expect(transition(listening, press("Escape", "Escape"), {}, p)).toEqual({ state: { status: "idle" } });
  expect(transition(listening, press("k", "KeyK", "m"), {}, p)).toEqual({ state: { status: "idle" }, save: {} });
});
