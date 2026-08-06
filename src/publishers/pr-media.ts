import { resolve } from "node:path";

import { z } from "zod";

import type { ProcessRunner } from "../process.js";
import { runProcess } from "../process.js";

export const publicationStrategy = "hidden-ref" as const;
export const publicationDestination = "comment" as const;

export type PublicationMediaKind = "gif" | "mp4";

export interface PublicationMediaInput {
  kind: PublicationMediaKind;
  path: string;
  absolutePath: string;
  bytes: number;
  sha256: string;
}

export interface PreparedPublicationMedia extends PublicationMediaInput {
  name: string;
  mime: string;
}

export interface PublicationTarget {
  prNumber: number;
  prUrl: string;
  destination: typeof publicationDestination;
  strategy: typeof publicationStrategy;
}

export interface PublicationCommand {
  executable: string;
  args: string[];
  exitCode: number | null;
}

export interface PrMediaPublicationPlan {
  target: PublicationTarget;
  media: PreparedPublicationMedia[];
  markdownPreview: string;
  command: PublicationCommand;
}

export interface PrMediaPublicationResult {
  markdown: string;
  command: PublicationCommand & { exitCode: number };
}

export class PrMediaExecutionError extends Error {
  constructor(
    message: string,
    readonly command: PublicationCommand,
  ) {
    super(message);
    this.name = "PrMediaExecutionError";
  }
}

const prViewSchema = z
  .object({
    number: z.number().int().positive(),
    url: z.url(),
  })
  .strict();

const dryRunSchema = z
  .object({
    dryRun: z.literal(true),
    pr: z
      .object({
        number: z.number().int().positive(),
        url: z.url(),
      })
      .passthrough(),
    strategy: z.literal(publicationStrategy),
    to: z.literal(publicationDestination),
    files: z.array(
      z
        .object({
          name: z.string().min(1),
          path: z.string().min(1),
          mime: z.string().min(1),
          size: z.number().int().nonnegative(),
        })
        .strict(),
    ),
  })
  .strict();

const publishResultSchema = z.array(
  z
    .object({
      name: z.string().min(1),
      url: z.url(),
      markdown: z.string().min(1),
      strategy: z.literal(publicationStrategy),
    })
    .strict(),
);

const parseJson = (source: string, description: string): unknown => {
  try {
    return JSON.parse(source) as unknown;
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`${description} returned invalid JSON: ${detail}`, {
      cause: error,
    });
  }
};

const commandError = (
  name: string,
  command: PublicationCommand,
  stderr: string,
  spawnError?: string,
): PrMediaExecutionError => {
  const detail =
    spawnError ?? (stderr.trim() || `exit code ${command.exitCode}`);
  return new PrMediaExecutionError(`${name} failed: ${detail}`, command);
};

const resolveTarget = async (
  projectRoot: string,
  ghBinary: string,
  runner: ProcessRunner,
): Promise<PublicationTarget> => {
  const args = ["pr", "view", "--json", "number,url"];
  const result = await runner(ghBinary, args, { cwd: projectRoot });
  const command: PublicationCommand = {
    executable: ghBinary,
    args,
    exitCode: result.exitCode,
  };

  if (result.exitCode !== 0) {
    throw commandError(
      "Current pull request lookup",
      command,
      result.stderr,
      result.error,
    );
  }

  const view = prViewSchema.parse(
    parseJson(result.stdout, "Current pull request lookup"),
  );
  const url = new URL(view.url);
  const pathSegments = url.pathname.split("/").filter(Boolean);
  const urlPrNumber = Number(pathSegments[3]);

  if (
    url.protocol !== "https:" ||
    url.hostname !== "github.com" ||
    pathSegments.length !== 4 ||
    pathSegments[2] !== "pull" ||
    urlPrNumber !== view.number
  ) {
    throw new Error(
      `GitHub CLI returned an unsupported pull request target: ${view.url}`,
    );
  }

  return {
    prNumber: view.number,
    prUrl: view.url,
    destination: publicationDestination,
    strategy: publicationStrategy,
  };
};

const expectedMime = (kind: PublicationMediaKind): string => {
  switch (kind) {
    case "gif":
      return "image/gif";
    case "mp4":
      return "video/mp4";
    default: {
      const exhaustiveKind: never = kind;
      throw new Error(
        `Unsupported publication media: ${String(exhaustiveKind)}`,
      );
    }
  }
};

const previewMarkdownFor = (
  target: PublicationTarget,
  media: PreparedPublicationMedia[],
): string => {
  const url = new URL(target.prUrl);
  const [owner, repository] = url.pathname.split("/").filter(Boolean);
  const markdown = media.map((artifact) => {
    const mediaUrl = `https://github.com/${owner}/${repository}/blob/{hidden-ref-commit-sha}/${artifact.name}?raw=true`;

    switch (artifact.kind) {
      case "gif":
        return `![${artifact.name}](${mediaUrl})`;
      case "mp4":
        return `<video src="${mediaUrl}" controls></video>`;
      default: {
        const exhaustiveKind: never = artifact.kind;
        throw new Error(
          `Unsupported publication media: ${String(exhaustiveKind)}`,
        );
      }
    }
  });

  return ["<!-- pr-media -->", ...markdown].join("\n");
};

const publicationArgs = (
  target: PublicationTarget,
  mediaPaths: string[],
  dryRun: boolean,
): string[] => [
  "add",
  ...mediaPaths,
  "--pr-url",
  target.prUrl,
  "--strategy",
  target.strategy,
  "--to",
  target.destination,
  "--json",
  ...(dryRun ? ["--dry-run"] : []),
];

export const preparePrMediaPublication = async (
  projectRoot: string,
  media: PublicationMediaInput[],
  binaries: { gh: string; prMedia: string },
  runner: ProcessRunner = runProcess,
): Promise<PrMediaPublicationPlan> => {
  const target = await resolveTarget(projectRoot, binaries.gh, runner);
  const args = publicationArgs(
    target,
    media.map((artifact) => artifact.absolutePath),
    true,
  );
  const result = await runner(binaries.prMedia, args, { cwd: projectRoot });
  const command: PublicationCommand = {
    executable: binaries.prMedia,
    args,
    exitCode: result.exitCode,
  };

  if (result.exitCode !== 0) {
    throw commandError(
      "pr-media dry run",
      command,
      result.stderr,
      result.error,
    );
  }

  const dryRun = dryRunSchema.parse(
    parseJson(result.stdout, "pr-media dry run"),
  );
  if (
    dryRun.pr.number !== target.prNumber ||
    dryRun.pr.url !== target.prUrl ||
    dryRun.files.length !== media.length
  ) {
    throw new Error(
      "pr-media dry run did not preserve the requested target and media.",
    );
  }

  const preparedMedia = media.map((artifact, index) => {
    const file = dryRun.files[index];
    if (
      file === undefined ||
      resolve(file.path) !== resolve(artifact.absolutePath) ||
      file.size !== artifact.bytes ||
      file.mime !== expectedMime(artifact.kind)
    ) {
      throw new Error(
        `pr-media dry run returned unexpected metadata for ${artifact.path}.`,
      );
    }

    return {
      ...artifact,
      name: file.name,
      mime: file.mime,
    };
  });

  return {
    target,
    media: preparedMedia,
    markdownPreview: previewMarkdownFor(target, preparedMedia),
    command: { ...command, exitCode: 0 },
  };
};

export const createPrMediaPublishCommand = (
  plan: Pick<PrMediaPublicationPlan, "target" | "media" | "command">,
): PublicationCommand => ({
  executable: plan.command.executable,
  args: publicationArgs(
    plan.target,
    plan.media.map((artifact) => artifact.absolutePath),
    false,
  ),
  exitCode: null,
});

export const executePrMediaPublication = async (
  projectRoot: string,
  plan: Pick<PrMediaPublicationPlan, "target" | "media" | "command">,
  runner: ProcessRunner = runProcess,
): Promise<PrMediaPublicationResult> => {
  const pendingCommand = createPrMediaPublishCommand(plan);
  const result = await runner(pendingCommand.executable, pendingCommand.args, {
    cwd: projectRoot,
  });
  const command = { ...pendingCommand, exitCode: result.exitCode };

  if (result.exitCode !== 0) {
    throw commandError(
      "pr-media publish",
      command,
      result.stderr,
      result.error,
    );
  }

  let published: z.infer<typeof publishResultSchema>;
  try {
    published = publishResultSchema.parse(
      parseJson(result.stdout, "pr-media publish"),
    );
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new PrMediaExecutionError(detail, command);
  }

  if (
    published.length !== plan.media.length ||
    published.some(
      (artifact, index) => artifact.name !== plan.media[index]?.name,
    )
  ) {
    throw new PrMediaExecutionError(
      "pr-media publish returned unexpected media results.",
      command,
    );
  }

  return {
    markdown: [
      "<!-- pr-media -->",
      ...published.map((artifact) => artifact.markdown),
    ].join("\n"),
    command: { ...command, exitCode: 0 },
  };
};
