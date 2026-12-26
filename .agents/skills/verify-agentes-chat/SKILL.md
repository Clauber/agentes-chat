---
name: verify-agentes-chat
description: Verify workspace search, quick navigation and routine history on a disposable local installation.
---
# Verify agentes.chat

Record the candidate with `git rev-parse HEAD`. Run the affected [journeys](features/README.md) on that exact commit. Keep all screenshots, recordings and individual check results outside Git. A different commit needs fresh verification.

## Local setup

Run `bun install --frozen-lockfile` in the checkout. Use a fresh PostgreSQL database with pgvector. Set DATABASE_URL and a new AGENTES_SECRET in the server environment. Use the ports in CONTRIBUTING.md with `bun run dev` on a free host. On a shared host use an isolated server port and a Vite proxy to that port. Include the browser origin in EXTRA_TRUSTED_ORIGINS.

Confirm the listening processes belong to your checkout. Check that the base URL shows sign-in and that the API accepts a new local account. Use an example.com address. Set up a private workspace. For routine history only, use an agent with an authorized key. For search, skip every provider and external connection. Add that agent to the test channel. Keep credentials out of the recording.

Record a fresh sign-in and follow the feature map. Save screenshots and, for history, the matching API and usage rows outside Git. Stop only your processes. Retire the disposable database after verification. Confirm the receipts remain readable.

## Before opening or updating an upstream PR

1. Record the full candidate SHA. Fetch the latest upstream main. Compare the candidate's `.github/workflows/ci.yml` with upstream main and report any mismatch. Push a dedicated preflight branch at the exact SHA to `Clauber/agentes-chat`. Confirm the remote SHA with `git ls-remote`. Never push main or a tag.
2. Run `gh workflow run CI --repo Clauber/agentes-chat --ref <branch> -f scope=all`. Verify the run's head SHA and wait for **CI result**. Save the run URL and each job's result. Treat a failed job as a failure.
3. If the fork cannot dispatch, record the error and run `flock /tmp/agentes-ci-preflight.lock bun run ci:local` in a clean checkout of the exact SHA. Use the same lock for each heavy run. Compare the script with the current workflow. Run every missing job, including catalog and story geometry, the new-event test alone, phone and desktop tests, Rust, browser checks, secret scan, boundaries, isolation and Compose boot. Save per-job logs and name any omissions, failures or differences from hosted CI.
4. In either case, test a disposable local merge with latest upstream main as the first parent and the candidate as the second. Verify both parent SHAs. Run `bun scripts/geometry/baseline-shrinks.ts upstream/main HEAD` and `bun scripts/ui-counters.ts --base HEAD^1` there. Never publish the merge.
5. Repeat for any changed candidate before pushing it to the PR branch. Report the head, both base checks, job results, evidence and independent reviewer verdict. Local and fork results are preflight evidence only. Mark the handoff **done** only when upstream **CI result** succeeds on the exact PR head. Report `action_required` as **awaiting maintainer**.
