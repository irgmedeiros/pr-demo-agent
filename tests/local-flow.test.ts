import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";

import { describe, expect, it } from "vitest";

import { initProject, previewRun, recordScenario } from "../src/commands.js";
import { configPath, loadConfig, serializeConfig } from "../src/config.js";
import { readManifest } from "../src/manifest.js";
import type {
  ProcessOptions,
  ProcessResult,
  ProcessRunner,
} from "../src/process.js";

const successfulResult = (
  executable: string,
  args: string[],
  stdout = "",
): ProcessResult => ({
  invocation: { executable, args },
  exitCode: 0,
  stdout,
  stderr: "",
});

describe("local record and preview flow", () => {
  it("initializes, records GIF/MP4, writes a manifest, and marks preview", async () => {
    const projectRoot = await mkdtemp(join(tmpdir(), "pr-demo-flow-"));
    const calls: Array<{
      executable: string;
      args: string[];
      options: ProcessOptions;
    }> = [];

    try {
      const initialized = await initProject(projectRoot);
      expect(initialized.created).toHaveLength(3);

      const config = await loadConfig(projectRoot);
      config.outputs.mp4 = true;
      config.environment.passThrough = ["DEMO_THEME"];
      await writeFile(configPath(projectRoot), serializeConfig(config), "utf8");

      const runner: ProcessRunner = async (executable, args, options) => {
        calls.push({ executable, args, options });

        if (executable === "vhs") {
          const renderedTapePath = args[0];
          if (renderedTapePath === undefined) {
            throw new Error("Expected a rendered tape path.");
          }
          const renderedTape = await readFile(renderedTapePath, "utf8");
          const outputLines = renderedTape
            .split(/\r?\n/u)
            .filter((line) => line.startsWith("Output "));

          for (const line of outputLines) {
            const outputPath = JSON.parse(
              line.slice("Output ".length),
            ) as unknown;
            if (typeof outputPath !== "string") {
              throw new Error("Expected an output path.");
            }
            const output = outputPath.endsWith(".txt")
              ? "pr-demo is ready\n"
              : `fake-${outputPath}`;
            await writeFile(outputPath, output, "utf8");
          }

          return successfulResult(executable, args, "VHS rendered demo");
        }

        if (executable === "ffprobe") {
          const mediaPath = args.at(-1) ?? "";
          const formatName = mediaPath.endsWith(".gif")
            ? "gif"
            : "mov,mp4,m4a,3gp,3g2,mj2";
          return successfulResult(
            executable,
            args,
            JSON.stringify({
              format: { duration: "1.25", format_name: formatName },
            }),
          );
        }

        if (executable === "git") {
          return successfulResult(
            executable,
            args,
            "0123456789abcdef0123456789abcdef01234567\n",
          );
        }

        if (executable === "open") {
          return successfulResult(executable, args);
        }

        throw new Error(`Unexpected executable: ${executable}`);
      };

      const recorded = await recordScenario(projectRoot, "demo", {
        runner,
        now: () => new Date("2026-08-07T12:00:00.000Z"),
        environment: {
          PATH: "/bin",
          DEMO_THEME: "dark",
          GITHUB_TOKEN: "must-not-pass",
        },
      });

      expect(recorded.manifest.validation).toEqual({ ok: true, errors: [] });
      expect(recorded.manifest.media.map((media) => media.kind)).toEqual([
        "gif",
        "mp4",
      ]);
      expect(recorded.manifest.gitSha).toHaveLength(40);
      expect(recorded.manifest.preview).toEqual({
        previewedAt: null,
        publishable: false,
      });

      const vhsCall = calls.find((call) => call.executable === "vhs");
      expect(vhsCall?.args).toHaveLength(1);
      expect(vhsCall?.options.env).toEqual({
        PATH: "/bin",
        DEMO_THEME: "dark",
      });
      expect(
        await readFile(join(recorded.runDirectory, "terminal.txt"), "utf8"),
      ).toBe("pr-demo is ready\n");

      const previewed = await previewRun(projectRoot, recorded.manifest.runId, {
        runner,
        now: () => new Date("2026-08-07T12:01:00.000Z"),
        platform: "darwin",
      });

      expect(previewed.manifest.preview).toEqual({
        previewedAt: "2026-08-07T12:01:00.000Z",
        publishable: true,
      });
      expect(previewed.summary).toContain("## Demo receipt");
      expect(calls.some((call) => call.executable === "open")).toBe(true);

      const persisted = await readManifest(recorded.runDirectory);
      expect(persisted.preview.publishable).toBe(true);
      expect(persisted.commands[0]?.executable).toBe("vhs");
      expect(persisted.transcript.sha256).toMatch(/^[a-f0-9]{64}$/u);
    } finally {
      await rm(projectRoot, { recursive: true, force: true });
    }
  });

  it("blocks a suspicious tape before invoking VHS", async () => {
    const projectRoot = await mkdtemp(join(tmpdir(), "pr-demo-flow-"));
    let recorderCalled = false;
    const runner: ProcessRunner = (executable, args) => {
      recorderCalled = true;
      return Promise.resolve(successfulResult(executable, args));
    };

    try {
      await initProject(projectRoot);
      await writeFile(
        join(projectRoot, ".pr-demo", "scenarios", "demo.tape"),
        'Type "token=1234567890abcdef"\n',
        "utf8",
      );

      await expect(
        recordScenario(projectRoot, "demo", { runner }),
      ).rejects.toThrow(/Possible secret found in tape/u);
      expect(recorderCalled).toBe(false);
    } finally {
      await rm(projectRoot, { recursive: true, force: true });
    }
  });

  it("marks a secret found in terminal output as invalid", async () => {
    const projectRoot = await mkdtemp(join(tmpdir(), "pr-demo-flow-"));

    try {
      await initProject(projectRoot);
      const runner: ProcessRunner = async (executable, args) => {
        if (executable === "vhs") {
          const renderedTapePath = args[0];
          if (renderedTapePath === undefined) {
            throw new Error("Expected a rendered tape path.");
          }
          const renderedTape = await readFile(renderedTapePath, "utf8");
          const outputPaths = renderedTape
            .split(/\r?\n/u)
            .filter((line) => line.startsWith("Output "))
            .map((line) => JSON.parse(line.slice("Output ".length)) as unknown);

          for (const outputPath of outputPaths) {
            if (typeof outputPath !== "string") {
              throw new Error("Expected an output path.");
            }
            await writeFile(
              outputPath,
              outputPath.endsWith(".txt")
                ? "token=1234567890abcdef\n"
                : "fake gif",
              "utf8",
            );
          }

          return successfulResult(executable, args);
        }

        if (executable === "ffprobe") {
          return successfulResult(
            executable,
            args,
            JSON.stringify({
              format: { duration: "1.25", format_name: "gif" },
            }),
          );
        }

        if (executable === "git") {
          return successfulResult(executable, args, "");
        }

        throw new Error(`Unexpected executable: ${executable}`);
      };

      const recorded = await recordScenario(projectRoot, "demo", { runner });

      expect(recorded.manifest.validation.ok).toBe(false);
      expect(recorded.manifest.transcript.secretFindings).toEqual([
        { pattern: "credential assignment", line: 1 },
      ]);
      expect(recorded.manifest.validation.errors).toContain(
        "Possible credential assignment found in transcript on line 1.",
      );
    } finally {
      await rm(projectRoot, { recursive: true, force: true });
    }
  });
});
