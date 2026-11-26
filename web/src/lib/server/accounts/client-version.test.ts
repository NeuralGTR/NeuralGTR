import { describe, expect, it } from "vitest";

import { clientTooOld, parseMinClients } from "./client-version";

const min = parseMinClients("desktop=0.3.0, ngtr=1.2.0, junk=1, ngtr=x");

describe("client versions", () => {
  it("reads NEURALGTR_MIN_CLIENT", () => {
    expect(min).toEqual({ desktop: [0, 3, 0], ngtr: [1, 2, 0] });
    expect(parseMinClients(undefined)).toEqual({});
  });
  it("refuses an app older than the minimum, with how to update", () => {
    expect(clientTooOld("NeuralGTR-Desktop/0.2.9 (darwin; arm64)", min)).toMatch(/0\.2\.9.*0\.3\.0.*Update the app/);
    expect(clientTooOld("NeuralGTR-ngtr/1.1.12", min)).toMatch(/ngtr/);
  });
  it("lets current apps, browsers and dev builds through", () => {
    expect(clientTooOld("NeuralGTR-Desktop/0.3.0 (darwin; arm64)", min)).toBeNull();
    expect(clientTooOld("NeuralGTR-ngtr/1.10.0", min)).toBeNull();
    expect(clientTooOld("Mozilla/5.0 (Macintosh)", min)).toBeNull();
    expect(clientTooOld("NeuralGTR-ngtr/dev", min)).toBeNull();
    expect(clientTooOld(null, min)).toBeNull();
    expect(clientTooOld("NeuralGTR-Desktop/0.0.1", {})).toBeNull();
  });
});
