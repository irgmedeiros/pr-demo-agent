import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { z } from "zod";

const secretFindingSchema = z
  .object({
    pattern: z.string(),
    line: z.number().int().positive(),
  })
  .strict();

const validationSchema = z
  .object({
    ok: z.boolean(),
    errors: z.array(z.string()),
  })
  .strict();

const mediaSchema = z
  .object({
    kind: z.enum(["gif", "mp4"]),
    path: z.string(),
    bytes: z.number().int().nonnegative(),
    durationSeconds: z.number().nonnegative(),
    format: z.string(),
    sha256: z.string().regex(/^[a-f0-9]{64}$/u),
    validation: validationSchema,
  })
  .strict();

const publicationTargetSchema = z
  .object({
    prNumber: z.number().int().positive(),
    prUrl: z.url(),
    destination: z.literal("comment"),
    strategy: z.literal("hidden-ref"),
  })
  .strict();

const publicationMediaSchema = z
  .object({
    kind: z.enum(["gif", "mp4"]),
    path: z.string(),
    name: z.string().min(1),
    mime: z.string().min(1),
    bytes: z.number().int().nonnegative(),
    sha256: z.string().regex(/^[a-f0-9]{64}$/u),
  })
  .strict();

const publicationCommandSchema = z
  .object({
    executable: z.string().min(1),
    args: z.array(z.string()),
    exitCode: z.number().int().nullable(),
  })
  .strict();

const publicationDryRunSchema = z
  .object({
    plannedAt: z.string().datetime(),
    target: publicationTargetSchema,
    media: z.array(publicationMediaSchema).min(1),
    markdownPreview: z.string().min(1),
    command: publicationCommandSchema.extend({ exitCode: z.literal(0) }),
  })
  .strict();

const pendingPublicationAttemptSchema = z
  .object({
    startedAt: z.string().datetime(),
    completedAt: z.null(),
    command: publicationCommandSchema.extend({ exitCode: z.null() }),
    markdown: z.null(),
    error: z.null(),
  })
  .strict();

const publishedPublicationAttemptSchema = z
  .object({
    startedAt: z.string().datetime(),
    completedAt: z.string().datetime(),
    command: publicationCommandSchema.extend({ exitCode: z.literal(0) }),
    markdown: z.string().min(1),
    error: z.null(),
  })
  .strict();

const uncertainPublicationAttemptSchema = z
  .object({
    startedAt: z.string().datetime(),
    completedAt: z.string().datetime(),
    command: publicationCommandSchema,
    markdown: z.string().nullable(),
    error: z.string().min(1),
  })
  .strict();

const publicationSchema = z
  .discriminatedUnion("status", [
    z.object({ status: z.literal("unpublished") }).strict(),
    z
      .object({
        status: z.literal("ready"),
        dryRun: publicationDryRunSchema,
      })
      .strict(),
    z
      .object({
        status: z.literal("publishing"),
        dryRun: publicationDryRunSchema,
        attempt: pendingPublicationAttemptSchema,
      })
      .strict(),
    z
      .object({
        status: z.literal("published"),
        dryRun: publicationDryRunSchema,
        attempt: publishedPublicationAttemptSchema,
      })
      .strict(),
    z
      .object({
        status: z.literal("uncertain"),
        dryRun: publicationDryRunSchema,
        attempt: uncertainPublicationAttemptSchema,
      })
      .strict(),
  ])
  .default({ status: "unpublished" });

export const runManifestSchema = z
  .object({
    schemaVersion: z.literal(1),
    runId: z.string().regex(/^[A-Za-z0-9._-]+$/u),
    scenario: z
      .object({
        name: z.string(),
        path: z.string(),
      })
      .strict(),
    recorder: z
      .object({
        kind: z.enum(["terminal", "browser"]),
      })
      .strict(),
    startedAt: z.string().datetime(),
    completedAt: z.string().datetime(),
    gitSha: z.string().nullable(),
    tape: z
      .object({
        path: z.string(),
        sha256: z.string().regex(/^[a-f0-9]{64}$/u),
      })
      .strict(),
    commands: z.array(
      z
        .object({
          executable: z.string(),
          args: z.array(z.string()),
          exitCode: z.number().int(),
        })
        .strict(),
    ),
    media: z.array(mediaSchema).min(1),
    transcript: z
      .object({
        path: z.string(),
        sha256: z.string().regex(/^[a-f0-9]{64}$/u),
        secretFindings: z.array(secretFindingSchema),
      })
      .strict(),
    validation: validationSchema,
    preview: z
      .object({
        previewedAt: z.string().datetime().nullable(),
        publishable: z.boolean(),
      })
      .strict(),
    publication: publicationSchema,
  })
  .strict();

export type RunManifest = z.infer<typeof runManifestSchema>;
export type ManifestMedia = RunManifest["media"][number];
export type PublicationState = RunManifest["publication"];
export type PublicationDryRun = Extract<
  PublicationState,
  { status: "ready" }
>["dryRun"];

export const sha256 = (content: string | Buffer): string =>
  createHash("sha256").update(content).digest("hex");

export const sha256File = async (path: string): Promise<string> =>
  sha256(await readFile(path));

export const manifestPath = (runDirectory: string): string =>
  join(runDirectory, "manifest.json");

export const writeManifest = async (
  runDirectory: string,
  manifest: RunManifest,
): Promise<void> => {
  const validated = runManifestSchema.parse(manifest);
  await writeFile(
    manifestPath(runDirectory),
    `${JSON.stringify(validated, null, 2)}\n`,
    "utf8",
  );
};

export const readManifest = async (
  runDirectory: string,
): Promise<RunManifest> => {
  const parsed: unknown = JSON.parse(
    await readFile(manifestPath(runDirectory), "utf8"),
  );
  return runManifestSchema.parse(parsed);
};

export const createReviewSummary = (manifest: RunManifest): string => {
  const validation = manifest.validation.ok ? "passed" : "failed";
  const artifacts = manifest.media
    .map(
      (media) =>
        `- ${media.kind.toUpperCase()}: ${media.path} (${media.bytes} bytes, ${media.durationSeconds.toFixed(2)}s)`,
    )
    .join("\n");

  return [
    "## Demo receipt",
    "",
    `- Run: ${manifest.runId}`,
    `- Scenario: ${manifest.scenario.name}`,
    `- Git SHA: ${manifest.gitSha ?? "unavailable"}`,
    `- Validation: ${validation}`,
    "",
    "### Artifacts",
    artifacts,
  ].join("\n");
};
