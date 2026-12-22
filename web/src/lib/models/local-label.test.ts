import { describe, expect, it } from "vitest";

import { localConnectionId, localReady, onLocalStates, ownSampling, setLocalStates, setOwnSampling } from "./local-label";

describe("whether a local model is loaded, for the wait line", () => {
  it("is unknown until the desktop app says, then follows what it says, by connection", () => {
    expect(localReady("This Mac: A")).toBeUndefined();
    let told = 0;
    const off = onLocalStates(() => told++);
    setLocalStates({ "This Mac: A": true, "This Mac: B": false });
    expect([localReady("This Mac: A"), localReady("This Mac: B"), localReady("Mistral"), localReady(undefined), told]).toEqual([true, false, undefined, undefined, 1]);
    off();
    setLocalStates({ "This Mac: A": false });
    expect([localReady("This Mac: A"), told]).toEqual([false, 1]);
  });
});

describe("the settings a model of one's own brings", () => {
  it("apply to that model on this computer only", () => {
    setOwnSampling({ mine: { temperature: 0.1 } });
    expect(ownSampling(`ext:${localConnectionId("mine")}:mine`)).toEqual({ temperature: 0.1 });
    for (const id of [`ext:${localConnectionId("other")}:other`, "ext:abcdef:mine", "mine"]) expect(ownSampling(id)).toEqual({});
  });
});
