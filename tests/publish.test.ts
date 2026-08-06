import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  initProject,
  previewRun,
  publishRun,
  recordScenario,
} from "../src/commands.js";
import { configPath, loadConfig, serializeConfig } from "../src/config.js";
import { readManifest } from "../src/manifest.js";
import type {
  ProcessOptions,
  ProcessResult,
  ProcessRunner,
} from "../src/process.js";
import { runProcess } from "../src/process.js";

const writeExecutable = async (path: string, source: string): Promise<void> => {
  await writeFile(path, source, "utf8");
  await chmod(path, 0o755);
};

const successfulResult = (
  executable: string,
  args: string[],
): ProcessResult => ({
  invocation: { executable, args },
  exitCode: 0,
  stdout: "",
  stderr: "",
});

describe("approval-boundary publication flow", () => {
  it("uses fake executables for dry-run, exact confirmation, and duplicate prevention", async () => {
    const projectRoot = await mkdtemp(join(tmpdir(), "pr-demo-publish-"));
    const fakeDirectory = join(projectRoot, "fake-bin");
    const callsPath = join(projectRoot, "pr-media-calls.jsonl");
    await mkdir(fakeDirectory);

    try {
      const vhsPath = join(fakeDirectory, "vhs");
      await writeExecutable(
        vhsPath,
        `#!/usr/bin/env node
import { readFile, writeFile } from "node:fs/promises";

const tapePath = process.argv[2];
if (tapePath === undefined) {
  process.exit(2);
}
const tape = await readFile(tapePath, "utf8");
for (const match of tape.matchAll(/^Output (.+)$/gmu)) {
  const outputPath = JSON.parse(match[1]);
  if (outputPath.endsWith(".txt")) {
    await writeFile(outputPath, "safe terminal transcript\\n", "utf8");
  } else {
    await writeFile(outputPath, Buffer.from("47494638396101000100", "hex"));
  }
}
process.stdout.write("fake VHS completed\\n");
`,
      );

      const ffprobePath = join(fakeDirectory, "ffprobe");
      await writeExecutable(
        ffprobePath,
        `#!/usr/bin/env node
process.stdout.write(JSON.stringify({
  format: { duration: "1.25", format_name: "gif" }
}));
`,
      );

      const gitPath = join(fakeDirectory, "git");
      await writeExecutable(
        gitPath,
        `#!/usr/bin/env node
process.stdout.write("0123456789abcdef0123456789abcdef01234567\\n");
`,
      );

      const ghPath = join(fakeDirectory, "gh");
      await writeExecutable(
        ghPath,
        `#!/usr/bin/env node
const args = process.argv.slice(2);
if (JSON.stringify(args) !== JSON.stringify(["pr", "view", "--json", "number,url"])) {
  process.stderr.write("unexpected fake gh invocation");
  process.exit(2);
}
process.stdout.write(JSON.stringify({
  number: 42,
  url: "https://github.com/acme/widgets/pull/42"
}));
`,
      );

      const prMediaPath = join(fakeDirectory, "pr-media");
      await writeExecutable(
        prMediaPath,
        `#!/usr/bin/env node
import { appendFile, stat } from "node:fs/promises";
import { basename, resolve } from "node:path";

const args = process.argv.slice(2);
const targetIndex = args.indexOf("--pr-url");
const strategyIndex = args.indexOf("--strategy");
const destinationIndex = args.indexOf("--to");
const files = args.slice(1, targetIndex);
const dryRun = args.includes("--dry-run");
if (
  args[0] !== "add" ||
  args[targetIndex + 1] !== "https://github.com/acme/widgets/pull/42" ||
  args[strategyIndex + 1] !== "hidden-ref" ||
  args[destinationIndex + 1] !== "comment" ||
  !args.includes("--json")
) {
  process.stderr.write("unsafe pr-media arguments");
  process.exit(2);
}
await appendFile(${JSON.stringify(callsPath)}, JSON.stringify({ dryRun, args }) + "\\n");
const media = await Promise.all(files.map(async (path) => ({
  name: basename(path),
  path: resolve(path),
  mime: "image/gif",
  size: (await stat(path)).size
})));
if (dryRun) {
  process.stdout.write(JSON.stringify({
    dryRun: true,
    pr: {
      number: 42,
      url: "https://github.com/acme/widgets/pull/42"
    },
    strategy: "hidden-ref",
    to: "comment",
    files: media
  }));
} else {
  process.stdout.write(JSON.stringify(media.map((file) => {
    const url = "https://github.com/acme/widgets/blob/abc123/" + file.name + "?raw=true";
    return {
      name: file.name,
      url,
      markdown: "![" + file.name + "](" + url + ")",
      strategy: "hidden-ref"
    };
  })));
}
`,
      );

      await initProject(projectRoot);
      const config = await loadConfig(projectRoot);
      config.tools.vhs = vhsPath;
      config.tools.ffprobe = ffprobePath;
      config.tools.git = gitPath;
      config.tools.gh = ghPath;
      config.tools.prMedia = prMediaPath;
      await writeFile(configPath(projectRoot), serializeConfig(config), "utf8");

      const recorded = await recordScenario(projectRoot, "demo", {
        now: () => new Date("2026-08-07T12:00:00.000Z"),
      });
      const previewRunner: ProcessRunner = (
        executable: string,
        args: string[],
        options: ProcessOptions,
      ) =>
        executable === "open"
          ? Promise.resolve(successfulResult(executable, args))
          : runProcess(executable, args, options);
      await previewRun(projectRoot, recorded.manifest.runId, {
        runner: previewRunner,
        now: () => new Date("2026-08-07T12:01:00.000Z"),
        platform: "darwin",
      });

      await expect(
        publishRun(
          projectRoot,
          recorded.manifest.runId,
          recorded.manifest.runId,
        ),
      ).rejects.toThrow(/dry-run publish first/u);

      const dryRun = await publishRun(
        projectRoot,
        recorded.manifest.runId,
        undefined,
        { now: () => new Date("2026-08-07T12:02:00.000Z") },
      );
      expect(dryRun.mode).toBe("dry-run");
      expect(dryRun.summary).toContain(
        "Target: https://github.com/acme/widgets/pull/42",
      );
      expect(dryRun.summary).toContain("Strategy: hidden-ref");
      expect(dryRun.summary).toContain(
        "blob/{hidden-ref-commit-sha}/demo.gif?raw=true",
      );
      expect(dryRun.summary).toContain("External write: no");

      const callsAfterDryRun = await readFile(callsPath, "utf8");
      expect(callsAfterDryRun.trim().split("\n")).toHaveLength(1);
      expect(JSON.parse(callsAfterDryRun) as unknown).toMatchObject({
        dryRun: true,
      });

      await expect(
        publishRun(
          projectRoot,
          recorded.manifest.runId,
          `${recorded.manifest.runId}-wrong`,
        ),
      ).rejects.toThrow(/must exactly match run ID/u);
      expect(await readFile(callsPath, "utf8")).toBe(callsAfterDryRun);

      const mediaPath = join(recorded.runDirectory, "demo.gif");
      const originalMedia = await readFile(mediaPath);
      await writeFile(mediaPath, "changed after approval", "utf8");
      await expect(
        publishRun(
          projectRoot,
          recorded.manifest.runId,
          recorded.manifest.runId,
        ),
      ).rejects.toThrow(/changed after recording/u);
      expect(await readFile(callsPath, "utf8")).toBe(callsAfterDryRun);
      await writeFile(mediaPath, originalMedia);

      const published = await publishRun(
        projectRoot,
        recorded.manifest.runId,
        recorded.manifest.runId,
        { now: () => new Date("2026-08-07T12:03:00.000Z") },
      );
      expect(published.mode).toBe("published");
      expect(published.summary).toContain("Published run");

      const persisted = await readManifest(recorded.runDirectory);
      expect(persisted.publication.status).toBe("published");
      if (persisted.publication.status !== "published") {
        throw new Error("Expected published audit metadata.");
      }
      expect(persisted.publication.attempt.markdown).toContain(
        "https://github.com/acme/widgets/blob/abc123/demo.gif?raw=true",
      );
      expect(persisted.publication.attempt.command.exitCode).toBe(0);

      const callsAfterPublish = await readFile(callsPath, "utf8");
      expect(callsAfterPublish.trim().split("\n")).toHaveLength(2);
      await expect(
        publishRun(
          projectRoot,
          recorded.manifest.runId,
          recorded.manifest.runId,
        ),
      ).rejects.toThrow(/already published/u);
      expect(await readFile(callsPath, "utf8")).toBe(callsAfterPublish);
    } finally {
      await rm(projectRoot, { recursive: true, force: true });
    }
  });
});
