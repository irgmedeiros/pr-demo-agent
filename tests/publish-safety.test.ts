import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { publishRun } from "../src/commands.js";
import { configPath, defaultConfig, serializeConfig } from "../src/config.js";
import {
  readManifest,
  sha256,
  sha256File,
  writeManifest,
} from "../src/manifest.js";
import type { RunManifest } from "../src/manifest.js";
import type { ProcessRunner } from "../src/process.js";

describe("publication failure safety", () => {
  it("marks an ambiguous external failure uncertain and blocks retries", async () => {
    const projectRoot = await mkdtemp(join(tmpdir(), "pr-demo-uncertain-"));
    const runId = "20260807-demo-12345678";
    const runDirectory = join(projectRoot, ".pr-demo", "runs", runId);
    const mediaPath = join(runDirectory, "demo.gif");
    const transcriptPath = join(runDirectory, "terminal.txt");
    const tapeHash = sha256("demo tape");

    try {
      await mkdir(runDirectory, { recursive: true });
      await writeFile(mediaPath, Buffer.from("47494638396101000100", "hex"));
      await writeFile(transcriptPath, "safe transcript\n", "utf8");
      await mkdir(join(projectRoot, ".pr-demo"), { recursive: true });
      await writeFile(
        configPath(projectRoot),
        serializeConfig(defaultConfig),
        "utf8",
      );

      const mediaFile = await stat(mediaPath);
      const manifest: RunManifest = {
        schemaVersion: 1,
        runId,
        scenario: { name: "demo", path: ".pr-demo/scenarios/demo.tape" },
        recorder: { kind: "terminal" },
        startedAt: "2026-08-07T12:00:00.000Z",
        completedAt: "2026-08-07T12:00:01.000Z",
        gitSha: "0123456789abcdef0123456789abcdef01234567",
        tape: {
          path: ".pr-demo/scenarios/demo.tape",
          sha256: tapeHash,
        },
        commands: [{ executable: "vhs", args: [], exitCode: 0 }],
        media: [
          {
            kind: "gif",
            path: `.pr-demo/runs/${runId}/demo.gif`,
            bytes: mediaFile.size,
            durationSeconds: 1,
            format: "gif",
            sha256: await sha256File(mediaPath),
            validation: { ok: true, errors: [] },
          },
        ],
        transcript: {
          path: `.pr-demo/runs/${runId}/terminal.txt`,
          sha256: await sha256File(transcriptPath),
          secretFindings: [],
        },
        validation: { ok: true, errors: [] },
        preview: {
          previewedAt: "2026-08-07T12:01:00.000Z",
          publishable: true,
        },
        publication: { status: "unpublished" },
      };
      await writeManifest(runDirectory, manifest);

      const calls: string[][] = [];
      const runner: ProcessRunner = (executable, args) => {
        calls.push([executable, ...args]);

        if (executable === "gh") {
          return Promise.resolve({
            invocation: { executable, args },
            exitCode: 0,
            stdout: JSON.stringify({
              number: 42,
              url: "https://github.com/acme/widgets/pull/42",
            }),
            stderr: "",
          });
        }

        if (args.includes("--dry-run")) {
          return Promise.resolve({
            invocation: { executable, args },
            exitCode: 0,
            stdout: JSON.stringify({
              dryRun: true,
              pr: {
                number: 42,
                url: "https://github.com/acme/widgets/pull/42",
              },
              strategy: "hidden-ref",
              to: "comment",
              files: [
                {
                  name: "demo.gif",
                  path: mediaPath,
                  mime: "image/gif",
                  size: mediaFile.size,
                },
              ],
            }),
            stderr: "",
          });
        }

        return Promise.resolve({
          invocation: { executable, args },
          exitCode: 1,
          stdout: "",
          stderr: "simulated failure after a possible external write",
        });
      };

      await publishRun(projectRoot, runId, undefined, { runner });
      await expect(
        publishRun(projectRoot, runId, runId, { runner }),
      ).rejects.toThrow(/outcome is marked uncertain/u);

      const persisted = await readManifest(runDirectory);
      expect(persisted.publication.status).toBe("uncertain");
      const callCount = calls.length;
      await expect(
        publishRun(projectRoot, runId, runId, { runner }),
      ).rejects.toThrow(/may have written externally/u);
      expect(calls).toHaveLength(callCount);
      expect(await readFile(mediaPath)).toHaveLength(mediaFile.size);
    } finally {
      await rm(projectRoot, { recursive: true, force: true });
    }
  });
});
