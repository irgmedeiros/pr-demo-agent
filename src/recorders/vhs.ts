import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import type { ProcessRunner } from "../process.js";
import { runProcess } from "../process.js";
import type {
  RecordedMedia,
  Recorder,
  RecordRequest,
  RecordResult,
} from "./types.js";

const withoutOutputDirectives = (tape: string): string =>
  tape
    .split(/\r?\n/u)
    .filter((line) => !/^\s*Output\s+/u.test(line))
    .join("\n")
    .trimStart();

export class VhsRecorder implements Recorder {
  readonly kind = "terminal" as const;

  constructor(
    private readonly binary = "vhs",
    private readonly runner: ProcessRunner = runProcess,
  ) {}

  async record(request: RecordRequest): Promise<RecordResult> {
    const sourceTape = await readFile(request.tapePath, "utf8");
    const media: RecordedMedia[] = [
      { kind: "gif", path: join(request.runDirectory, "demo.gif") },
    ];

    if (request.outputs.mp4) {
      media.push({ kind: "mp4", path: join(request.runDirectory, "demo.mp4") });
    }

    const transcriptPath = join(request.runDirectory, "terminal.txt");
    const outputDirectives = [
      ...media.map((artifact) => artifact.path),
      transcriptPath,
    ]
      .map((path) => `Output ${JSON.stringify(path)}`)
      .join("\n");
    const renderedTapePath = join(request.runDirectory, "render.tape");
    const renderedTape = `${outputDirectives}\n\n${withoutOutputDirectives(sourceTape)}\n`;
    await writeFile(renderedTapePath, renderedTape, "utf8");

    const result = await this.runner(this.binary, [renderedTapePath], {
      cwd: request.projectRoot,
      env: request.environment,
    });

    if (result.exitCode !== 0) {
      const reason = result.error ?? result.stderr.trim() ?? "unknown error";
      throw new Error(`VHS recording failed: ${reason}`);
    }

    return {
      media,
      transcriptPath,
      command: {
        ...result.invocation,
        exitCode: result.exitCode,
      },
    };
  }
}
