import { stat } from "node:fs/promises";
import { relative } from "node:path";

import { z } from "zod";

import type { PrDemoConfig } from "./config.js";
import type { ManifestMedia } from "./manifest.js";
import { sha256File } from "./manifest.js";
import type { ProcessRunner } from "./process.js";
import { runProcess } from "./process.js";
import type { RecordedMedia } from "./recorders/types.js";

const probeSchema = z
  .object({
    format: z
      .object({
        duration: z.union([z.string(), z.number()]).optional(),
        format_name: z.string().optional(),
      })
      .passthrough(),
  })
  .passthrough();

export const validateMedia = async (
  artifact: RecordedMedia,
  projectRoot: string,
  config: PrDemoConfig,
  runner: ProcessRunner = runProcess,
): Promise<ManifestMedia> => {
  const file = await stat(artifact.path);
  const errors: string[] = [];
  const result = await runner(
    config.tools.ffprobe,
    [
      "-v",
      "error",
      "-show_entries",
      "format=duration,format_name",
      "-of",
      "json",
      artifact.path,
    ],
    { cwd: projectRoot },
  );

  let durationSeconds = 0;
  let format = "unknown";

  if (result.exitCode !== 0) {
    errors.push(
      `ffprobe failed for ${artifact.kind}: ${result.error ?? result.stderr.trim()}`,
    );
  } else {
    try {
      const probe = probeSchema.parse(JSON.parse(result.stdout) as unknown);
      durationSeconds = Number(probe.format.duration ?? 0);
      format = probe.format.format_name ?? "unknown";
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      errors.push(`Invalid ffprobe output for ${artifact.kind}: ${message}`);
    }
  }

  if (!Number.isFinite(durationSeconds) || durationSeconds < 0) {
    errors.push(`Invalid duration reported for ${artifact.kind}.`);
    durationSeconds = 0;
  } else if (durationSeconds > config.limits.maxDurationSeconds) {
    errors.push(
      `${artifact.kind.toUpperCase()} duration ${durationSeconds}s exceeds ${config.limits.maxDurationSeconds}s.`,
    );
  }

  const maxBytes =
    artifact.kind === "gif"
      ? config.limits.maxGifBytes
      : config.limits.maxMp4Bytes;
  if (file.size > maxBytes) {
    errors.push(
      `${artifact.kind.toUpperCase()} size ${file.size} bytes exceeds ${maxBytes} bytes.`,
    );
  }

  if (!format.toLowerCase().includes(artifact.kind)) {
    errors.push(
      `Expected ${artifact.kind} media, but ffprobe reported "${format}".`,
    );
  }

  return {
    kind: artifact.kind,
    path: relative(projectRoot, artifact.path),
    bytes: file.size,
    durationSeconds,
    format,
    sha256: await sha256File(artifact.path),
    validation: {
      ok: errors.length === 0,
      errors,
    },
  };
};
