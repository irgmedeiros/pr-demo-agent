import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";

import { describe, expect, it } from "vitest";

import { createProgram } from "../src/cli.js";
import { initProject } from "../src/commands.js";
import { loadConfig } from "../src/config.js";
import { runDoctor } from "../src/doctor.js";
import type { ProcessRunner } from "../src/process.js";

describe("CLI contract", () => {
  it("exposes local and approval-boundary commands", () => {
    const commands = createProgram().commands.map((command) => command.name());

    expect(commands).toEqual([
      "doctor",
      "init",
      "record",
      "preview",
      "publish",
    ]);
  });

  it("doctor checks every local dependency and current PR state", async () => {
    const projectRoot = await mkdtemp(join(tmpdir(), "pr-demo-doctor-"));

    try {
      await initProject(projectRoot);
      const config = await loadConfig(projectRoot);
      const runner: ProcessRunner = (executable, args) =>
        Promise.resolve({
          invocation: { executable, args },
          exitCode: 0,
          stdout: `${executable} available\n`,
          stderr: "",
        });

      const checks = await runDoctor(projectRoot, config, runner);

      expect(checks.map((check) => check.name)).toEqual([
        "Git",
        "GitHub CLI authentication",
        "VHS",
        "ffmpeg",
        "ffprobe",
        "pr-media",
        "Current pull request",
        "Configuration",
      ]);
      expect(checks.every((check) => check.ok)).toBe(true);
    } finally {
      await rm(projectRoot, { recursive: true, force: true });
    }
  });
});
