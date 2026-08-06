import { access, mkdir, readFile, stat, writeFile } from "node:fs/promises";
import {
  basename,
  dirname,
  isAbsolute,
  join,
  relative,
  resolve,
  sep,
} from "node:path";

import {
  configPath,
  defaultConfig,
  loadConfig,
  serializeConfig,
} from "./config.js";
import {
  createReviewSummary,
  readManifest,
  sha256,
  sha256File,
  writeManifest,
} from "./manifest.js";
import type {
  PublicationDryRun,
  PublicationState,
  RunManifest,
} from "./manifest.js";
import { validateMedia } from "./media.js";
import type { ProcessRunner } from "./process.js";
import { runProcess } from "./process.js";
import {
  createPrMediaPublishCommand,
  executePrMediaPublication,
  preparePrMediaPublication,
  PrMediaExecutionError,
} from "./publishers/pr-media.js";
import type {
  PrMediaPublicationPlan,
  PublicationMediaInput,
} from "./publishers/pr-media.js";
import { createRecorder } from "./recorders/index.js";
import { buildRecorderEnvironment, scanForSecrets } from "./secrets.js";

const starterTape = `Set Shell "bash"
Set FontSize 18
Set Width 1200
Set Height 700

Type "echo 'pr-demo is ready'"
Enter
Sleep 1s
`;

export interface CommandDependencies {
  runner?: ProcessRunner;
  now?: () => Date;
  environment?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
}

export interface InitResult {
  created: string[];
  unchanged: string[];
}

export interface RecordCommandResult {
  runDirectory: string;
  manifest: RunManifest;
}

export interface PreviewCommandResult {
  manifest: RunManifest;
  summary: string;
}

export interface PublishCommandResult {
  mode: "dry-run" | "published";
  manifest: RunManifest;
  summary: string;
}

const exists = async (path: string): Promise<boolean> => {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
};

const writeProjectFile = async (
  path: string,
  content: string,
  force: boolean,
  result: InitResult,
): Promise<void> => {
  if (!force && (await exists(path))) {
    result.unchanged.push(path);
    return;
  }

  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, content, "utf8");
  result.created.push(path);
};

export const initProject = async (
  projectRoot: string,
  force = false,
): Promise<InitResult> => {
  const result: InitResult = { created: [], unchanged: [] };
  const scenarioPath = join(projectRoot, ".pr-demo", "scenarios", "demo.tape");

  await writeProjectFile(
    configPath(projectRoot),
    serializeConfig(defaultConfig),
    force,
    result,
  );
  await writeProjectFile(scenarioPath, starterTape, force, result);

  const ignorePath = join(projectRoot, ".gitignore");
  const ignoreRule = ".pr-demo/runs/";
  const currentIgnore = (await exists(ignorePath))
    ? await readFile(ignorePath, "utf8")
    : "";

  if (
    currentIgnore.split(/\r?\n/u).some((line) => line.trim() === ignoreRule)
  ) {
    result.unchanged.push(ignorePath);
  } else {
    const separator =
      currentIgnore.length > 0 && !currentIgnore.endsWith("\n") ? "\n" : "";
    await writeFile(
      ignorePath,
      `${currentIgnore}${separator}${ignoreRule}\n`,
      "utf8",
    );
    result.created.push(ignorePath);
  }

  return result;
};

const ensureInsideProject = (projectRoot: string, path: string): string => {
  const absolute = resolve(projectRoot, path);
  const relativePath = relative(projectRoot, absolute);

  if (
    relativePath === ".." ||
    relativePath.startsWith(`..${sep}`) ||
    isAbsolute(relativePath)
  ) {
    throw new Error(`Path must stay inside the project: ${path}`);
  }

  return absolute;
};

const resolveScenario = (projectRoot: string, scenario: string): string => {
  const requestedPath =
    scenario.includes("/") ||
    scenario.includes("\\") ||
    scenario.endsWith(".tape")
      ? scenario
      : join(".pr-demo", "scenarios", `${scenario}.tape`);
  return ensureInsideProject(projectRoot, requestedPath);
};

const createRunId = (
  scenarioPath: string,
  tapeHash: string,
  now: Date,
): string => {
  const timestamp = now.toISOString().replace(/\D/gu, "").slice(0, 17);
  const scenarioName = basename(scenarioPath, ".tape")
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, "-")
    .replace(/^-|-$/gu, "");
  return `${timestamp}-${scenarioName || "scenario"}-${tapeHash.slice(0, 8)}`;
};

const readGitSha = async (
  projectRoot: string,
  gitBinary: string,
  runner: ProcessRunner,
): Promise<string | null> => {
  const result = await runner(gitBinary, ["rev-parse", "HEAD"], {
    cwd: projectRoot,
  });
  return result.exitCode === 0 ? result.stdout.trim() : null;
};

export const recordScenario = async (
  projectRoot: string,
  scenario: string,
  dependencies: CommandDependencies = {},
): Promise<RecordCommandResult> => {
  const runner = dependencies.runner ?? runProcess;
  const now = dependencies.now ?? (() => new Date());
  const inheritedEnvironment = dependencies.environment ?? process.env;
  const config = await loadConfig(projectRoot);
  const recorder = createRecorder(config.recorder, config.tools.vhs, runner);
  const tapePath = resolveScenario(projectRoot, scenario);
  const tape = await readFile(tapePath, "utf8");
  const tapeFindings = scanForSecrets(tape);

  if (tapeFindings.length > 0) {
    const locations = tapeFindings
      .map((finding) => `${finding.pattern} on line ${finding.line}`)
      .join(", ");
    throw new Error(`Possible secret found in tape: ${locations}`);
  }

  const startedAt = now();
  const tapeHash = sha256(tape);
  const runId = createRunId(tapePath, tapeHash, startedAt);
  const runDirectory = join(projectRoot, ".pr-demo", "runs", runId);
  await mkdir(join(projectRoot, ".pr-demo", "runs"), { recursive: true });
  await mkdir(runDirectory, { recursive: false });

  const recordResult = await recorder.record({
    projectRoot,
    tapePath,
    runDirectory,
    outputs: config.outputs,
    environment: buildRecorderEnvironment(
      inheritedEnvironment,
      config.environment.passThrough,
    ),
  });

  const media = await Promise.all(
    recordResult.media.map((artifact) =>
      validateMedia(artifact, projectRoot, config, runner),
    ),
  );
  const transcript = await readFile(recordResult.transcriptPath, "utf8");
  const transcriptFindings = scanForSecrets(transcript);
  const errors = [
    ...media.flatMap((artifact) => artifact.validation.errors),
    ...transcriptFindings.map(
      (finding) =>
        `Possible ${finding.pattern} found in transcript on line ${finding.line}.`,
    ),
  ];
  const completedAt = now();
  const manifest: RunManifest = {
    schemaVersion: 1,
    runId,
    scenario: {
      name: basename(tapePath, ".tape"),
      path: relative(projectRoot, tapePath),
    },
    recorder: { kind: recorder.kind },
    startedAt: startedAt.toISOString(),
    completedAt: completedAt.toISOString(),
    gitSha: await readGitSha(projectRoot, config.tools.git, runner),
    tape: {
      path: relative(projectRoot, tapePath),
      sha256: tapeHash,
    },
    commands: [recordResult.command],
    media,
    transcript: {
      path: relative(projectRoot, recordResult.transcriptPath),
      sha256: await sha256File(recordResult.transcriptPath),
      secretFindings: transcriptFindings,
    },
    validation: {
      ok: errors.length === 0,
      errors,
    },
    preview: {
      previewedAt: null,
      publishable: false,
    },
    publication: {
      status: "unpublished",
    },
  };
  await writeManifest(runDirectory, manifest);

  return { runDirectory, manifest };
};

const resolveRunDirectory = (projectRoot: string, runId: string): string => {
  if (!/^[A-Za-z0-9._-]+$/u.test(runId)) {
    throw new Error(`Invalid run ID: ${runId}`);
  }
  return join(projectRoot, ".pr-demo", "runs", runId);
};

const openMedia = async (
  projectRoot: string,
  mediaPath: string,
  platform: NodeJS.Platform,
  runner: ProcessRunner,
): Promise<void> => {
  const absolutePath = ensureInsideProject(projectRoot, mediaPath);
  let executable: string;
  let args: string[];

  switch (platform) {
    case "darwin":
      executable = "open";
      args = [absolutePath];
      break;
    case "win32":
      executable = "cmd";
      args = ["/c", "start", "", absolutePath];
      break;
    case "aix":
    case "android":
    case "cygwin":
    case "freebsd":
    case "haiku":
    case "linux":
    case "netbsd":
    case "openbsd":
    case "sunos":
      executable = "xdg-open";
      args = [absolutePath];
      break;
    default: {
      const exhaustivePlatform: never = platform;
      throw new Error(`Unsupported platform: ${String(exhaustivePlatform)}`);
    }
  }

  const result = await runner(executable, args, { cwd: projectRoot });
  if (result.exitCode !== 0) {
    throw new Error(
      `Could not open preview: ${result.error ?? result.stderr.trim()}`,
    );
  }
};

export const previewRun = async (
  projectRoot: string,
  runId: string,
  dependencies: CommandDependencies = {},
): Promise<PreviewCommandResult> => {
  const runner = dependencies.runner ?? runProcess;
  const now = dependencies.now ?? (() => new Date());
  const platform = dependencies.platform ?? process.platform;
  const runDirectory = resolveRunDirectory(projectRoot, runId);
  const manifest = await readManifest(runDirectory);
  const preferredMedia =
    manifest.media.find((artifact) => artifact.kind === "gif") ??
    manifest.media[0];

  if (preferredMedia === undefined) {
    throw new Error(`Run ${runId} has no media to preview.`);
  }

  await openMedia(projectRoot, preferredMedia.path, platform, runner);

  const previewedManifest: RunManifest = {
    ...manifest,
    preview: {
      previewedAt: now().toISOString(),
      publishable: manifest.validation.ok,
    },
  };
  await writeManifest(runDirectory, previewedManifest);

  return {
    manifest: previewedManifest,
    summary: createReviewSummary(previewedManifest),
  };
};

const validatePublicationArtifacts = async (
  projectRoot: string,
  requestedRunId: string,
  manifest: RunManifest,
): Promise<PublicationMediaInput[]> => {
  if (manifest.runId !== requestedRunId) {
    throw new Error(
      `Run manifest ID ${manifest.runId} does not match ${requestedRunId}.`,
    );
  }
  if (!manifest.validation.ok) {
    throw new Error(
      `Run ${requestedRunId} failed validation and cannot publish.`,
    );
  }
  if (manifest.preview.previewedAt === null || !manifest.preview.publishable) {
    throw new Error(
      `Run ${requestedRunId} must pass local preview before publishing.`,
    );
  }

  return Promise.all(
    manifest.media.map(async (artifact) => {
      if (!artifact.validation.ok) {
        throw new Error(
          `${artifact.kind.toUpperCase()} validation failed and cannot publish.`,
        );
      }

      const absolutePath = ensureInsideProject(projectRoot, artifact.path);
      const file = await stat(absolutePath);
      if (!file.isFile() || file.size !== artifact.bytes) {
        throw new Error(
          `Publication artifact changed after recording: ${artifact.path}.`,
        );
      }
      if ((await sha256File(absolutePath)) !== artifact.sha256) {
        throw new Error(
          `Publication artifact checksum changed after recording: ${artifact.path}.`,
        );
      }

      return {
        kind: artifact.kind,
        path: artifact.path,
        absolutePath,
        bytes: artifact.bytes,
        sha256: artifact.sha256,
      };
    }),
  );
};

const assertDryRunAllowed = (publication: PublicationState): void => {
  switch (publication.status) {
    case "unpublished":
    case "ready":
      return;
    case "publishing":
      throw new Error(
        "Publication is already marked in progress; refusing another attempt.",
      );
    case "published":
      throw new Error(
        `Run was already published to ${publication.dryRun.target.prUrl}; refusing a duplicate comment.`,
      );
    case "uncertain":
      throw new Error(
        "A previous publication may have written externally; refusing a duplicate attempt.",
      );
    default: {
      const exhaustiveState: never = publication;
      throw new Error(
        `Unhandled publication state: ${JSON.stringify(exhaustiveState)}`,
      );
    }
  }
};

const requireReadyDryRun = (
  publication: PublicationState,
): PublicationDryRun => {
  switch (publication.status) {
    case "ready":
      return publication.dryRun;
    case "unpublished":
      throw new Error(
        "Run a dry-run publish first, review its target and Markdown, then confirm.",
      );
    case "publishing":
      throw new Error(
        "Publication is already marked in progress; refusing another attempt.",
      );
    case "published":
      throw new Error(
        `Run was already published to ${publication.dryRun.target.prUrl}; refusing a duplicate comment.`,
      );
    case "uncertain":
      throw new Error(
        "A previous publication may have written externally; refusing a duplicate attempt.",
      );
    default: {
      const exhaustiveState: never = publication;
      throw new Error(
        `Unhandled publication state: ${JSON.stringify(exhaustiveState)}`,
      );
    }
  }
};

const publicationPlanFromDryRun = (
  projectRoot: string,
  dryRun: PublicationDryRun,
): PrMediaPublicationPlan => ({
  target: dryRun.target,
  media: dryRun.media.map((artifact) => ({
    ...artifact,
    absolutePath: ensureInsideProject(projectRoot, artifact.path),
  })),
  markdownPreview: dryRun.markdownPreview,
  command: dryRun.command,
});

const createPublicationPreview = (
  runId: string,
  dryRun: PublicationDryRun,
): string =>
  [
    "## Publication preview",
    "",
    `- Run: ${runId}`,
    `- Target: ${dryRun.target.prUrl}`,
    `- Destination: PR ${dryRun.target.destination}`,
    `- Strategy: ${dryRun.target.strategy}`,
    "- External write: no (dry run)",
    "",
    "### Markdown preview",
    dryRun.markdownPreview,
    "",
    "### Approval gate",
    `After explicit approval, run: pr-demo publish ${runId} --confirm-publish ${runId}`,
    "The confirmation flag is an auditable policy gate, not cryptographic proof that a human supplied approval.",
  ].join("\n");

const createPublishedSummary = (
  runId: string,
  dryRun: PublicationDryRun,
  markdown: string,
): string =>
  [
    `Published run ${runId} to ${dryRun.target.prUrl}.`,
    `Strategy: ${dryRun.target.strategy}; destination: PR ${dryRun.target.destination}.`,
    "",
    "### Published Markdown",
    markdown,
  ].join("\n");

export const publishRun = async (
  projectRoot: string,
  runId: string,
  confirmPublish?: string,
  dependencies: CommandDependencies = {},
): Promise<PublishCommandResult> => {
  const runner = dependencies.runner ?? runProcess;
  const now = dependencies.now ?? (() => new Date());
  const runDirectory = resolveRunDirectory(projectRoot, runId);
  const manifest = await readManifest(runDirectory);

  if (confirmPublish !== undefined && confirmPublish !== runId) {
    throw new Error(
      `Confirmation must exactly match run ID "${runId}"; no external write was attempted.`,
    );
  }

  const media = await validatePublicationArtifacts(
    projectRoot,
    runId,
    manifest,
  );

  if (confirmPublish === undefined) {
    assertDryRunAllowed(manifest.publication);
    const config = await loadConfig(projectRoot);
    const plan = await preparePrMediaPublication(
      projectRoot,
      media,
      { gh: config.tools.gh, prMedia: config.tools.prMedia },
      runner,
    );
    const dryRun: PublicationDryRun = {
      plannedAt: now().toISOString(),
      target: plan.target,
      media: plan.media.map((artifact) => ({
        kind: artifact.kind,
        path: artifact.path,
        name: artifact.name,
        mime: artifact.mime,
        bytes: artifact.bytes,
        sha256: artifact.sha256,
      })),
      markdownPreview: plan.markdownPreview,
      command: { ...plan.command, exitCode: 0 },
    };
    const readyManifest: RunManifest = {
      ...manifest,
      publication: {
        status: "ready",
        dryRun,
      },
    };
    await writeManifest(runDirectory, readyManifest);

    return {
      mode: "dry-run",
      manifest: readyManifest,
      summary: createPublicationPreview(runId, dryRun),
    };
  }

  const dryRun = requireReadyDryRun(manifest.publication);
  const plan = publicationPlanFromDryRun(projectRoot, dryRun);
  const pendingCommand = createPrMediaPublishCommand(plan);
  const startedAt = now().toISOString();
  const publishingManifest: RunManifest = {
    ...manifest,
    publication: {
      status: "publishing",
      dryRun,
      attempt: {
        startedAt,
        completedAt: null,
        command: { ...pendingCommand, exitCode: null },
        markdown: null,
        error: null,
      },
    },
  };
  await writeManifest(runDirectory, publishingManifest);

  let published;
  try {
    published = await executePrMediaPublication(projectRoot, plan, runner);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const command =
      error instanceof PrMediaExecutionError
        ? error.command
        : { ...pendingCommand, exitCode: null };
    const uncertainManifest: RunManifest = {
      ...publishingManifest,
      publication: {
        status: "uncertain",
        dryRun,
        attempt: {
          startedAt,
          completedAt: now().toISOString(),
          command,
          markdown: null,
          error: message,
        },
      },
    };
    await writeManifest(runDirectory, uncertainManifest);
    throw new Error(
      `${message} Publication outcome is marked uncertain; duplicate attempts are blocked.`,
      { cause: error },
    );
  }

  const publishedManifest: RunManifest = {
    ...publishingManifest,
    publication: {
      status: "published",
      dryRun,
      attempt: {
        startedAt,
        completedAt: now().toISOString(),
        command: { ...published.command, exitCode: 0 },
        markdown: published.markdown,
        error: null,
      },
    },
  };
  await writeManifest(runDirectory, publishedManifest);

  return {
    mode: "published",
    manifest: publishedManifest,
    summary: createPublishedSummary(runId, dryRun, published.markdown),
  };
};
