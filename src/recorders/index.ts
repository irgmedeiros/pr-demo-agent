import type { RecorderConfig } from "../config.js";
import type { ProcessRunner } from "../process.js";
import { VhsRecorder } from "./vhs.js";
import type { Recorder } from "./types.js";

export class UnsupportedRecorderError extends Error {}

const assertNever = (value: never): never => {
  throw new Error(`Unhandled recorder configuration: ${JSON.stringify(value)}`);
};

export const createRecorder = (
  config: RecorderConfig,
  vhsBinary: string,
  runner?: ProcessRunner,
): Recorder => {
  switch (config.kind) {
    case "terminal":
      return new VhsRecorder(vhsBinary, runner);
    case "browser":
      throw new UnsupportedRecorderError(
        "The browser recorder is reserved for a future adapter and is not implemented.",
      );
    default:
      return assertNever(config);
  }
};
