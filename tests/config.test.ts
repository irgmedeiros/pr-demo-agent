import { describe, expect, it } from "vitest";

import { defaultConfig, parseConfig } from "../src/config.js";
import {
  createRecorder,
  UnsupportedRecorderError,
} from "../src/recorders/index.js";
import { VhsRecorder } from "../src/recorders/vhs.js";
import { buildRecorderEnvironment, scanForSecrets } from "../src/secrets.js";

describe("configuration and recorder contract", () => {
  it("applies safe version 1 defaults", () => {
    const config = parseConfig("version: 1\n");

    expect(config).toEqual(defaultConfig);
    expect(config.outputs).toEqual({ gif: true, mp4: false });
    expect(config.limits.maxGifBytes).toBe(10_000_000);
    expect(config.tools.prMedia).toBe("pr-media");
  });

  it("reserves browser as an exhaustive future recorder kind", () => {
    const config = parseConfig("version: 1\nrecorder:\n  kind: browser\n");

    expect(() =>
      createRecorder(config.recorder, config.tools.vhs),
    ).toThrowError(UnsupportedRecorderError);
  });

  it("dispatches terminal recording to VHS", () => {
    const recorder = createRecorder({ kind: "terminal" }, "vhs");

    expect(recorder).toBeInstanceOf(VhsRecorder);
    expect(recorder.kind).toBe("terminal");
  });

  it("rejects unknown configuration keys", () => {
    expect(() => parseConfig("version: 1\nsurprise: true\n")).toThrow();
  });
});

describe("secret boundaries", () => {
  it("reports common secret patterns without echoing values", () => {
    const findings = scanForSecrets(
      "export API_KEY=super-secret-value\nAuthorization: Bearer abcdefghijklmnopqrstuvwxyz",
    );

    expect(findings).toEqual([
      { pattern: "credential assignment", line: 1 },
      { pattern: "bearer token", line: 2 },
    ]);
  });

  it("filters inherited environment and permits explicit safe values", () => {
    const environment = buildRecorderEnvironment(
      {
        PATH: "/bin",
        DEMO_THEME: "dark",
        UNRELATED: "discard-me",
      },
      ["DEMO_THEME"],
    );

    expect(environment).toEqual({ PATH: "/bin", DEMO_THEME: "dark" });
    expect(() =>
      buildRecorderEnvironment({ GITHUB_TOKEN: "secret" }, ["GITHUB_TOKEN"]),
    ).toThrow(/sensitive environment variable/u);
  });
});
