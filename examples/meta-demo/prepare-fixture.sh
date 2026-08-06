#!/usr/bin/env bash

set -euo pipefail

if [[ $# -ne 2 ]]; then
  printf '%s\n' "Usage: prepare-fixture.sh <fixture> <repository>" >&2
  exit 1
fi

fixture_root=$1
repository_root=$2
bin_directory="$fixture_root/bin"

mkdir -p "$bin_directory"

cat >"$bin_directory/pr-demo" <<EOF
#!/bin/sh
exec node "$repository_root/dist/cli.js" "\$@"
EOF

cat >"$bin_directory/git" <<'EOF'
#!/bin/sh
if [ "${1:-}" = "--version" ]; then
  printf '%s\n' "git version 2.45.0 (fixture)"
else
  printf '%s\n' "0123456789abcdef0123456789abcdef01234567"
fi
EOF

cat >"$bin_directory/gh" <<'EOF'
#!/bin/sh
if [ "${1:-}" = "auth" ]; then
  printf '%s\n' "authenticated as demo-user (fixture)"
else
  printf '%s\n' "#42 https://example.invalid/pull/42 (fixture)"
fi
EOF

cat >"$bin_directory/vhs" <<'EOF'
#!/usr/bin/env node
import { readFile, writeFile } from "node:fs/promises";

if (process.argv[2] === "--version") {
  console.log("vhs version 0.9.0 (fixture)");
  process.exit(0);
}

const tapePath = process.argv[2];
if (tapePath === undefined) {
  throw new Error("Expected a rendered tape path.");
}

const tape = await readFile(tapePath, "utf8");
const outputs = tape
  .split(/\r?\n/u)
  .filter((line) => line.startsWith("Output "))
  .map((line) => JSON.parse(line.slice("Output ".length)));
const gif = Buffer.from(
  "R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==",
  "base64",
);

for (const output of outputs) {
  if (output.endsWith(".txt")) {
    await writeFile(output, "pr-demo is ready\n", "utf8");
  } else {
    await writeFile(output, gif);
  }
}

console.log("fixture recorder rendered demo.gif");
EOF

cat >"$bin_directory/ffmpeg" <<'EOF'
#!/bin/sh
printf '%s\n' "ffmpeg version 7.1 (fixture)"
EOF

cat >"$bin_directory/ffprobe" <<'EOF'
#!/bin/sh
if [ "${1:-}" = "-version" ]; then
  printf '%s\n' "ffprobe version 7.1 (fixture)"
else
  printf '%s\n' '{"format":{"duration":"1.25","format_name":"gif"}}'
fi
EOF

cat >"$bin_directory/pr-media" <<'EOF'
#!/bin/sh
printf '%s\n' "pr-media version 0.1.0 (fixture)"
EOF

cat >"$bin_directory/open" <<'EOF'
#!/bin/sh
exit 0
EOF

chmod +x "$bin_directory"/*

cat >"$fixture_root/fixed-clock.mjs" <<'EOF'
const RealDate = Date;
const fixedTime = RealDate.parse("2026-08-07T12:00:00.000Z");

class FixedDate extends RealDate {
  constructor(...arguments_) {
    super(...(arguments_.length === 0 ? [fixedTime] : arguments_));
  }

  static now() {
    return fixedTime;
  }
}

globalThis.Date = FixedDate;
EOF
