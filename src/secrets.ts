export interface SecretFinding {
  pattern: string;
  line: number;
}

const secretPatterns: ReadonlyArray<{
  name: string;
  expression: RegExp;
}> = [
  { name: "AWS access key", expression: /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/ },
  {
    name: "GitHub token",
    expression:
      /\bgithub_pat_[A-Za-z0-9_]{20,}\b|\bgh[pousr]_[A-Za-z0-9]{20,}\b/,
  },
  { name: "private key", expression: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
  { name: "bearer token", expression: /\bBearer\s+[A-Za-z0-9._~+/=-]{16,}/i },
  {
    name: "credential assignment",
    expression:
      /\b(?:api[_-]?key|password|secret|token)\b\s*[:=]\s*["']?[^\s"']{8,}/i,
  },
];

const sensitiveEnvironmentName =
  /(?:TOKEN|SECRET|PASSWORD|PASSWD|PRIVATE|CREDENTIAL|API_KEY|AUTH|COOKIE)/i;

const baseEnvironmentNames = [
  "HOME",
  "LANG",
  "LC_ALL",
  "PATH",
  "SHELL",
  "TERM",
  "TMPDIR",
] as const;

export const scanForSecrets = (source: string): SecretFinding[] => {
  const findings: SecretFinding[] = [];

  for (const [index, line] of source.split(/\r?\n/u).entries()) {
    for (const pattern of secretPatterns) {
      if (pattern.expression.test(line)) {
        findings.push({ pattern: pattern.name, line: index + 1 });
      }
    }
  }

  return findings;
};

export const buildRecorderEnvironment = (
  inherited: NodeJS.ProcessEnv,
  passThrough: string[],
): NodeJS.ProcessEnv => {
  const environment: NodeJS.ProcessEnv = {};

  for (const name of baseEnvironmentNames) {
    const value = inherited[name];
    if (value !== undefined) {
      environment[name] = value;
    }
  }

  for (const name of passThrough) {
    if (sensitiveEnvironmentName.test(name)) {
      throw new Error(
        `Refusing to pass sensitive environment variable "${name}" to the recorder.`,
      );
    }

    const value = inherited[name];
    if (value !== undefined) {
      environment[name] = value;
    }
  }

  return environment;
};
