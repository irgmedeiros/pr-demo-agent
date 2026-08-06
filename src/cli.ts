#!/usr/bin/env node

import { realpathSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { Command } from "commander";

import {
  initProject,
  previewRun,
  publishRun,
  recordScenario,
} from "./commands.js";
import { loadConfig } from "./config.js";
import { runDoctor } from "./doctor.js";

export const createProgram = (): Command => {
  const program = new Command();

  program
    .name("pr-demo")
    .description("Create reproducible local demo receipts for pull requests.")
    .version("0.1.0");

  program
    .command("doctor")
    .description("Check local tools, GitHub state, and configuration.")
    .action(async () => {
      const projectRoot = resolve(process.cwd());
      const config = await loadConfig(projectRoot).catch(() => undefined);
      const checks = await runDoctor(projectRoot, config);

      for (const check of checks) {
        const status = check.ok ? "PASS" : "FAIL";
        console.log(`${status} ${check.name}: ${check.detail}`);
      }

      if (checks.some((check) => !check.ok)) {
        process.exitCode = 1;
      }
    });

  program
    .command("init")
    .description("Create project configuration and a starter VHS scenario.")
    .option("--force", "replace existing config and starter scenario")
    .action(async (options: { force?: boolean }) => {
      const result = await initProject(resolve(process.cwd()), options.force);
      for (const path of result.created) {
        console.log(`created ${path}`);
      }
      for (const path of result.unchanged) {
        console.log(`unchanged ${path}`);
      }
    });

  program
    .command("record")
    .description("Record a VHS scenario and validate its local artifacts.")
    .argument("<scenario>", "scenario name or path to a .tape file")
    .action(async (scenario: string) => {
      const result = await recordScenario(resolve(process.cwd()), scenario);
      console.log(`run ${result.manifest.runId}`);
      console.log(`manifest ${result.runDirectory}/manifest.json`);

      if (result.manifest.validation.ok) {
        console.log("validation passed");
      } else {
        for (const error of result.manifest.validation.errors) {
          console.error(`validation failed: ${error}`);
        }
        process.exitCode = 2;
      }
    });

  program
    .command("preview")
    .description("Open a recorded artifact and print its review summary.")
    .argument("<run-id>", "run identifier from the record command")
    .action(async (runId: string) => {
      const result = await previewRun(resolve(process.cwd()), runId);
      console.log(result.summary);
    });

  program
    .command("publish")
    .description(
      "Preview publication, or publish after exact run-ID confirmation.",
    )
    .argument("<run-id>", "run identifier from the record command")
    .option(
      "--confirm-publish <run-id>",
      "permit the external write only when this exactly matches the run ID",
    )
    .action(
      async (
        runId: string,
        options: { confirmPublish?: string },
      ): Promise<void> => {
        const result = await publishRun(
          resolve(process.cwd()),
          runId,
          options.confirmPublish,
        );
        console.log(result.summary);
      },
    );

  return program;
};

const main = async (): Promise<void> => {
  await createProgram().parseAsync(process.argv);
};

if (
  process.argv[1] !== undefined &&
  realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))
) {
  void main().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`pr-demo: ${message}`);
    process.exitCode = 1;
  });
}
