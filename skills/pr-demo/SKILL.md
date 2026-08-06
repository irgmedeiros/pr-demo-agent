---
name: pr-demo
description:
  Creates and inspects short, reproducible pull-request demo receipts with
  pr-demo-agent. Use when an implementation needs visual acceptance evidence, a
  PR demo, a VHS terminal recording, or a locally previewed proof of behavior.
---

# PR Demo

Use `pr-demo` to produce supporting review evidence. A demo does not replace
tests, static checks, or diff review.

## Workflow

1. Read the issue, PR description, diff, and repository instructions. Choose one
   narrow acceptance scenario that demonstrates the changed behavior.
2. Run the relevant tests and checks first. Do not record a knowingly broken
   build.
3. Run `pr-demo doctor`. Resolve failures needed by the scenario; a missing
   current PR may be irrelevant for a local-only receipt.
4. Run `pr-demo init` only when `.pr-demo/config.yaml` or the scenario directory
   is absent. Do not use `--force` unless the user approves replacing files.
5. Write or update a deterministic `.pr-demo/scenarios/<name>.tape`. Keep it
   short, start from a clean state, and avoid credentials, tokens, PII, private
   URLs, and unrelated screen content.
6. Run `pr-demo record <name>`. If validation fails, fix the scenario or output;
   do not bypass duration, size, format, or secret checks without explaining the
   trade-off.
7. Run `pr-demo preview <run-id>`. Inspect the media, transcript, and
   `manifest.json`, then present the receipt and exact run ID to the user.

## Publishing boundary

- Local recording and preview do not authorize an external write.
- If the installed CLI offers publishing, prepare its dry run first.
- Never run `pr-demo publish <run-id> --confirm-publish <run-id>` without the
  user's explicit prior approval for that exact previewed run.
- The confirmation flag is an auditable policy gate, not proof that a human
  supplied approval. If publishing is unavailable, stop after the local receipt.

## Report

Return the scenario, checks run, run ID, validation result, artifact paths, and
anything the reviewer should verify manually. State clearly whether anything was
published.
