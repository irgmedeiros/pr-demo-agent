import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import { z } from "zod";

const environmentName = z
  .string()
  .regex(/^[A-Z_][A-Z0-9_]*$/, "must be an uppercase environment variable");

const terminalRecorderSchema = z
  .object({
    kind: z.literal("terminal"),
  })
  .strict();

const futureBrowserRecorderSchema = z
  .object({
    kind: z.literal("browser"),
  })
  .strict();

export const configSchema = z
  .object({
    version: z.literal(1),
    recorder: z
      .discriminatedUnion("kind", [
        terminalRecorderSchema,
        futureBrowserRecorderSchema,
      ])
      .default({ kind: "terminal" }),
    outputs: z
      .object({
        gif: z.literal(true).default(true),
        mp4: z.boolean().default(false),
      })
      .strict()
      .default({ gif: true, mp4: false }),
    limits: z
      .object({
        maxDurationSeconds: z.number().positive().max(600).default(120),
        maxGifBytes: z.number().int().positive().default(10_000_000),
        maxMp4Bytes: z.number().int().positive().default(50_000_000),
      })
      .strict()
      .default({
        maxDurationSeconds: 120,
        maxGifBytes: 10_000_000,
        maxMp4Bytes: 50_000_000,
      }),
    environment: z
      .object({
        passThrough: z.array(environmentName).default([]),
      })
      .strict()
      .default({ passThrough: [] }),
    tools: z
      .object({
        vhs: z.string().min(1).default("vhs"),
        ffprobe: z.string().min(1).default("ffprobe"),
        ffmpeg: z.string().min(1).default("ffmpeg"),
        git: z.string().min(1).default("git"),
        gh: z.string().min(1).default("gh"),
        prMedia: z.string().min(1).default("pr-media"),
      })
      .strict()
      .default({
        vhs: "vhs",
        ffprobe: "ffprobe",
        ffmpeg: "ffmpeg",
        git: "git",
        gh: "gh",
        prMedia: "pr-media",
      }),
  })
  .strict();

export type PrDemoConfig = z.infer<typeof configSchema>;
export type RecorderConfig = PrDemoConfig["recorder"];

export const defaultConfig: PrDemoConfig = configSchema.parse({ version: 1 });

export const configPath = (projectRoot: string): string =>
  join(projectRoot, ".pr-demo", "config.yaml");

export const parseConfig = (source: string): PrDemoConfig => {
  const parsed: unknown = parseYaml(source);
  return configSchema.parse(parsed);
};

export const loadConfig = async (
  projectRoot: string,
): Promise<PrDemoConfig> => {
  const path = configPath(projectRoot);

  try {
    return parseConfig(await readFile(path, "utf8"));
  } catch (error) {
    if (error instanceof Error) {
      throw new Error(`Invalid configuration at ${path}: ${error.message}`, {
        cause: error,
      });
    }
    throw error;
  }
};

export const serializeConfig = (config: PrDemoConfig): string =>
  stringifyYaml(config, { lineWidth: 0 });
