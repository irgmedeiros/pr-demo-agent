import type { CommandInvocation } from "../process.js";

export type RecorderKind = "terminal" | "browser";
export type MediaKind = "gif" | "mp4";

export interface RecordRequest {
  projectRoot: string;
  tapePath: string;
  runDirectory: string;
  outputs: {
    gif: true;
    mp4: boolean;
  };
  environment: NodeJS.ProcessEnv;
}

export interface RecordedMedia {
  kind: MediaKind;
  path: string;
}

export interface RecordResult {
  media: RecordedMedia[];
  transcriptPath: string;
  command: CommandInvocation & {
    exitCode: number;
  };
}

export interface Recorder {
  readonly kind: RecorderKind;
  record(request: RecordRequest): Promise<RecordResult>;
}
