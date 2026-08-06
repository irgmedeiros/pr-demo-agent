# pr-demo-agent

Create short, reproducible demo receipts for pull-request review.

`pr-demo-agent` records a deterministic terminal scenario, validates its media,
and stores enough provenance to review what ran. A receipt stays local until a
separate, explicitly confirmed publishing step.

![pr-demo-agent recording and previewing its own demo](docs/assets/pr-demo-agent.gif)

> The clip runs the built CLI in a disposable `/tmp` fixture. It exercises
> `--help`, `init`, configuration, `doctor`, `record`, and `preview`. To avoid a
> fragile nested VHS session, the inner recorder and external tools are
> deterministic local stubs; no remote, PR, upload, or comment is touched. See
> [`examples/meta-demo/meta-demo.tape`](examples/meta-demo/meta-demo.tape).

## What a receipt provides

- A reviewable GIF, with optional MP4 output.
- A transcript and the exact rendered VHS tape.
- A manifest with the scenario hash, Git SHA, invocation, checksums, media
  metadata, validation results, preview state, and publication state.
- Local validation for media format, duration, size, and common secret patterns.
- A preview gate before a run can enter the publishing workflow.

A demo is supporting evidence. It does not replace tests, static checks, diff
review, or a security review.

## Requirements

For local recording:

- Node.js 20 or newer and pnpm
- [VHS](https://github.com/charmbracelet/vhs)
- `ffmpeg` and `ffprobe`
- Git

For current-PR checks and optional publication:

- [GitHub CLI](https://cli.github.com/) authenticated with `gh auth login`
- [`pr-media`](https://github.com/MatteoSchifano/gh-pr-media)

`doctor` reports every dependency, current-PR state, and configuration validity.
A missing PR or `pr-media` can be irrelevant when you only need a local receipt,
even though `doctor` reports that check as failed.

## Quick start

Build and install the CLI from this checkout:

```sh
pnpm install
pnpm build
npm install --global .
```

Then, in the repository whose behavior you want to demonstrate:

```sh
pr-demo init
pr-demo doctor

# Edit .pr-demo/scenarios/demo.tape, then record it.
pr-demo record demo

# Use the run ID printed by record.
pr-demo preview <run-id>
```

`init` creates:

```text
.pr-demo/
├── config.yaml
└── scenarios/
    └── demo.tape
```

It also adds `.pr-demo/runs/` to `.gitignore`. Existing configuration and the
starter scenario are left unchanged unless `--force` is passed.

`record` accepts a scenario name such as `demo`, or a project-relative path to a
`.tape` file. Every run is written to:

```text
.pr-demo/runs/<run-id>/
├── demo.gif
├── demo.mp4       # only when enabled
├── manifest.json
├── render.tape
└── terminal.txt
```

`preview` opens the preferred media, prints a Markdown receipt, and records the
preview time. A run becomes eligible for the publishing workflow only after
validation passes and preview succeeds.

## Configuration

Configuration is versioned and strict. Unknown keys and invalid values are
rejected.

```yaml
version: 1
recorder:
  kind: terminal
outputs:
  gif: true
  mp4: false
limits:
  maxDurationSeconds: 120
  maxGifBytes: 10000000
  maxMp4Bytes: 50000000
environment:
  passThrough: []
tools:
  vhs: vhs
  ffprobe: ffprobe
  ffmpeg: ffmpeg
  git: git
  gh: gh
  prMedia: pr-media
```

- GIF output is required. Enable MP4 with `outputs.mp4: true`.
- `maxDurationSeconds` must be positive and cannot exceed 600 seconds.
- The default 10 MB GIF limit matches GitHub's image limit.
- `environment.passThrough` is an allowlist of uppercase environment variable
  names. Names associated with tokens, secrets, passwords, credentials, cookies,
  or authentication are refused.
- Tool values may be executable names or absolute paths.
- `recorder.kind: browser` is reserved but not implemented.

## Publishing boundary

Recording and previewing are local operations. They do not publish media or
write to GitHub.

Publishing is deliberately two-step:

```sh
# Prepare and print the target, command, and Markdown without writing remotely.
pr-demo publish <run-id>

# Only after explicit approval for this exact previewed run:
pr-demo publish <run-id> --confirm-publish <run-id>
```

The dry run resolves the current GitHub PR and asks `pr-media` for a
`hidden-ref`/PR-comment plan. The confirmed command is the external-write
boundary. It reuses the reviewed plan and refuses a missing or mismatched run
ID, an unpreviewed or invalid receipt, changed artifacts, duplicate publication,
and retries after an uncertain outcome.

The confirmation flag is an auditable policy gate, not cryptographic proof that
a human supplied approval. Never run the confirmed command without explicit
prior approval for that exact run.

A hidden ref reduces normal branch clutter; it does not make media private.
Repository readers may be able to fetch it, and media linked from a public PR is
public.

## Security and visibility

- VHS tapes execute local commands. Review a tape as code before running it.
- The recorder inherits a small base environment plus explicitly allowed safe
  variables.
- Secret scanning is heuristic. It cannot prove that an artifact is safe.
- Media can expose paths, history, private repository names, customer data, or
  application state. Inspect the GIF, optional MP4, transcript, rendered tape,
  and manifest before sharing.
- `.pr-demo/runs/` is ignored by Git, but remains readable by local processes.

## Reproduce the meta demo

Build first, then run the committed tape from the repository root:

```sh
pnpm build
vhs examples/meta-demo/meta-demo.tape
```

The tape recreates `docs/assets/pr-demo-agent.gif`, uses a fixed clock and
fixture-only tool responses, and deletes its disposable workspace when finished.
It does not create an MP4 because the GIF is already compact and sufficient for
inline README playback.

## Agent workflow

The installable Cursor skill lives at
[`skills/pr-demo/SKILL.md`](skills/pr-demo/SKILL.md).

```sh
mkdir -p ~/.cursor/skills/pr-demo
cp skills/pr-demo/SKILL.md ~/.cursor/skills/pr-demo/SKILL.md
```

When a change needs visual acceptance evidence, an agent should:

1. Choose one narrow scenario from the issue, PR description, and diff.
2. Run relevant tests and checks before recording.
3. Run `pr-demo doctor`, then write a short, deterministic, sanitized tape.
4. Record and validate the scenario.
5. Preview the media and inspect the transcript and manifest.
6. Present the receipt and exact run ID.
7. Stop before confirmed publication unless the user explicitly approves that
   previewed run.

## Troubleshooting

**`doctor` reports no current pull request**

The branch may have no upstream PR, or `gh` may not be authenticated. Check
`gh auth status` and `gh pr view`. This does not prevent a strictly local
recording.

**Configuration is rejected**

Check `version: 1`, remove unknown keys, keep environment names uppercase, and
use positive byte and duration limits.

**Recording reports a possible secret**

Remove or replace the flagged value. Do not weaken scanning or pass sensitive
variables through the recorder.

**Media validation fails**

Inspect `manifest.json`, then shorten the scenario, reduce output dimensions or
pauses, or correct the configured limits.

**Preview does not open**

Open the artifact path from the printed receipt. The CLI uses `open` on macOS,
`xdg-open` on Linux and related systems, and `start` on Windows.

## Browser recorder roadmap

The reserved browser adapter will preserve the command and manifest contract
while adding deterministic Playwright scenarios, isolated browser state,
action/assertion transcripts, and browser-specific redaction checks.

## Open-source composition

This project composes, rather than copies:

- [VHS](https://github.com/charmbracelet/vhs), MIT licensed, for deterministic
  terminal capture.
- [`pr-media`](https://github.com/MatteoSchifano/gh-pr-media), MIT licensed, for
  repository-scoped PR media publishing.

`pr-demo-agent` is released under the [MIT License](LICENSE). Third-party
projects retain their own copyright and license notices.
