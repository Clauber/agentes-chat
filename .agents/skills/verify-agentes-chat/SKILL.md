---
name: verify-agentes-chat
description: Verify agentes.chat CLI workflows using isolated Git refs and capture evidence for the upstream commit identity gate.
---

# Verify agentes.chat

## Launch

Start in the candidate checkout. The identity command needs Git and Bun. Live receipt checks also need GitHub CLI access. It starts on demand and uses no app server or database.

```sh
bun scripts/upstream-commit-identity.ts --help
```

The usage lists `install-hook`, `validate`, `verify-fork-ci`, and `publish-pr`.

## Doctor

Record `git status --short`, `git rev-parse HEAD`, `git --version`, and `bun --version`. Use Bun 1.4.4 or newer. For live verification, check the authenticated GitHub account and the fork's workflow availability.

```sh
gh auth status --hostname github.com
gh workflow view upstream-commit-identity.yml --repo Clauber/agentes-chat
```

Use a full clone. Confirm the intended fork and upstream with `git remote -v` after removing any credentials from captured output. Check `git config --show-origin --get core.hooksPath` in the scratch clone. A custom location must be reconciled before using the installer.

## Drive

From the candidate checkout, run the gate suite and its TypeScript check.

```sh
bun test scripts/upstream-commit-identity/
bunx tsc -p scripts/upstream-commit-identity/tsconfig.json
```

Use the live path when authorized to publish isolated fork refs. Collect publication evidence from a manual dispatch on the fork's default branch. [Feature procedures](features/README.md)

## Evidence

Save the command, exit status, output, and before-and-after ref SHAs outside Git. For live runs, retain the run URL, artifact JSON, `verify-fork-ci` JSON, both publication dry-run results, and the tested upstream base and fork head SHAs. Keep a refused run's reason and offending commit and role. Do not capture tokens. Mark offline and live evidence separately.

## Cleanup

The offline suite removes the temporary repositories it creates. For live runs, remove the exact disposable branches and scratch clone you created. Retain the evidence folder.
