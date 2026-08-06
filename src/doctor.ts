import type { PrDemoConfig } from "./config.js";
import { loadConfig } from "./config.js";
import type { ProcessRunner } from "./process.js";
import { runProcess } from "./process.js";

export interface DoctorCheck {
  name: string;
  ok: boolean;
  detail: string;
}

const firstLine = (value: string): string =>
  value
    .split(/\r?\n/u)
    .find((line) => line.trim().length > 0)
    ?.trim() ?? "available";

export const runDoctor = async (
  projectRoot: string,
  config: PrDemoConfig | undefined,
  runner: ProcessRunner = runProcess,
): Promise<DoctorCheck[]> => {
  const tools = config?.tools ?? {
    git: "git",
    gh: "gh",
    vhs: "vhs",
    ffmpeg: "ffmpeg",
    ffprobe: "ffprobe",
    prMedia: "pr-media",
  };

  const processChecks = [
    ["Git", tools.git, ["--version"]],
    ["GitHub CLI authentication", tools.gh, ["auth", "status"]],
    ["VHS", tools.vhs, ["--version"]],
    ["ffmpeg", tools.ffmpeg, ["-version"]],
    ["ffprobe", tools.ffprobe, ["-version"]],
    ["pr-media", tools.prMedia, ["--version"]],
    [
      "Current pull request",
      tools.gh,
      ["pr", "view", "--json", "number,url", "--jq", '"#\\(.number) \\(.url)"'],
    ],
  ] as const;

  const checks: DoctorCheck[] = await Promise.all(
    processChecks.map(async ([name, executable, args]) => {
      const result = await runner(executable, [...args], { cwd: projectRoot });
      const output =
        result.exitCode === 0
          ? firstLine(result.stdout || result.stderr)
          : firstLine(result.error ?? result.stderr ?? result.stdout);

      return {
        name,
        ok: result.exitCode === 0,
        detail: output,
      };
    }),
  );

  try {
    await loadConfig(projectRoot);
    checks.push({
      name: "Configuration",
      ok: true,
      detail: ".pr-demo/config.yaml is valid",
    });
  } catch (error) {
    checks.push({
      name: "Configuration",
      ok: false,
      detail: error instanceof Error ? error.message : String(error),
    });
  }

  return checks;
};
