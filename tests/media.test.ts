import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";

import { describe, expect, it } from "vitest";

import { defaultConfig } from "../src/config.js";
import { validateMedia } from "../src/media.js";
import type { ProcessRunner } from "../src/process.js";

describe("media validation", () => {
  it("records checksums and enforces duration and size gates", async () => {
    const projectRoot = await mkdtemp(join(tmpdir(), "pr-demo-media-"));

    try {
      const mediaPath = join(projectRoot, "demo.gif");
      await writeFile(mediaPath, "eleven-bytes");
      const config = structuredClone(defaultConfig);
      config.limits.maxDurationSeconds = 1;
      config.limits.maxGifBytes = 10;
      const runner: ProcessRunner = (executable, args) =>
        Promise.resolve({
          invocation: { executable, args },
          exitCode: 0,
          stdout: JSON.stringify({
            format: { duration: "2.5", format_name: "gif" },
          }),
          stderr: "",
        });

      const result = await validateMedia(
        { kind: "gif", path: mediaPath },
        projectRoot,
        config,
        runner,
      );

      expect(result.durationSeconds).toBe(2.5);
      expect(result.sha256).toMatch(/^[a-f0-9]{64}$/u);
      expect(result.validation.ok).toBe(false);
      expect(result.validation.errors).toHaveLength(2);
    } finally {
      await rm(projectRoot, { recursive: true, force: true });
    }
  });

  it("rejects media whose reported format does not match", async () => {
    const projectRoot = await mkdtemp(join(tmpdir(), "pr-demo-media-"));

    try {
      const mediaPath = join(projectRoot, "demo.gif");
      await writeFile(mediaPath, "gif");
      const runner: ProcessRunner = (executable, args) =>
        Promise.resolve({
          invocation: { executable, args },
          exitCode: 0,
          stdout: JSON.stringify({
            format: { duration: "0.5", format_name: "png" },
          }),
          stderr: "",
        });

      const result = await validateMedia(
        { kind: "gif", path: mediaPath },
        projectRoot,
        defaultConfig,
        runner,
      );

      expect(result.validation.errors).toContain(
        'Expected gif media, but ffprobe reported "png".',
      );
    } finally {
      await rm(projectRoot, { recursive: true, force: true });
    }
  });
});
