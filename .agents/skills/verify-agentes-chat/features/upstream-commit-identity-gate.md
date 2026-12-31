# Upstream commit identity gate

## Sub-features

| Criterion | Evidence |
| --- | --- |
| AC1 | An eligible first push and update succeed. An unlinked commit already in the base is outside the checked range. |
| AC2 | The hook refuses an ineligible merge before the bare ref changes. Both roles and the full offending SHA appear in the output. Fork CI rejects bots, unsigned accounts, and missing mappings. Literal fork maintainer entries pass. |
| AC3 | The publication command refuses missing, failed, or pending evidence, a stale head or base, and an altered run ID, including after an unhooked push or `--no-verify`. Candidate branch and push runs cannot authorize publication. Both dry runs pass with an exact default-branch dispatch receipt and leave refs and pull requests untouched. |
| AC4 | Fork-only branches and first-party repositories can accept out-of-scope commits. Normal fork branches and any fork branch with an open upstream pull request stay guarded. |
| AC5 | The operator guide describes the supported route and the GitHub web UI, direct CLI and API, unhooked push, and ruleset limits. |
| First publication clarification | A push with an all-zero remote OID checks every introduced commit against upstream. |
| Older merge clarification | An eligible tip does not hide an ineligible older merge. The remote ref and local history stay as they were. |

## How to get to it (user POV)

Run the repository hook installer from a checkout that contains the validator. Push to the fork, read the fork workflow, and publish through `publish-pr`. [Operator reference](../../../../docs/upstream-commit-identity-gate.md)

## Driving it with Git and Bun

### Offline with isolated refs

Run the doctor checks that need no GitHub access. From the candidate checkout, run the suite with temporary Git repositories and bare remotes. The suite uses the installed hook, bare remotes named by owner and repository, and simulated GitHub API and artifact responses.

```bash
set -o pipefail
evidence_dir=$(mktemp -d "${TMPDIR:-/tmp}/agentes-identity-evidence.XXXXXX")
git rev-parse HEAD > "$evidence_dir/candidate.txt"
bun test scripts/upstream-commit-identity/ 2>&1 | tee "$evidence_dir/offline.log"
bun run lint
bun run check:boundaries
bunx tsc -p scripts/upstream-commit-identity/tsconfig.json
```

Review the named clarification tests and the exit status. Confirm the offline log still exists after Git fixture cleanup.

### Live on isolated fork refs

1. Run the full doctor. Use a disposable clone with the fork as `origin` and `agentes-chat/agentes-chat` as `upstream`. Fetch `upstream/main`. Confirm the workflow is on the fork's default branch.
2. Set `gate_branch` to an unused `verify/identity-<suffix>` branch. Set `gate_base` to the fetched upstream base SHA and `gate_head` to the eligible candidate SHA. Install the hook from the trusted checkout and push that SHA to the disposable branch.
3. Dispatch the workflow on the fork's default branch with the candidate SHA and selected upstream base. The command below assumes the default branch is `main`.

```sh
gh workflow run upstream-commit-identity.yml --repo Clauber/agentes-chat \
  --ref main -f head_ref="$gate_head" -f base_ref=main
```

4. Check the run conclusion and save the run URL. Download the `upstream-commit-identity-result` artifact into the evidence folder. Confirm that the run event is `workflow_dispatch` and its branch is the fork's default branch. Confirm that the artifact's run ID, head SHA, and base SHA match the run and refs.
5. Run the publication checks below. Record `git ls-remote origin "refs/heads/$gate_branch"` before and after the dry runs. Confirm the branch still has the verified head and GitHub has no pull request for the disposable branch.

```sh
bun scripts/upstream-commit-identity.ts verify-fork-ci \
  --head "$gate_head" --base-ref main --base-sha "$gate_base" \
  --json-out "$evidence_dir/verified.json"

bun scripts/upstream-commit-identity.ts publish-pr --action open --dry-run \
  --head "$gate_head" --base main --pr-branch "$gate_branch"

bun scripts/upstream-commit-identity.ts publish-pr --action update --dry-run \
  --head "$gate_head" --base main --pr-branch "$gate_branch"
```

6. For a live refusal, use an isolated local SHA with no passing run in a publication dry run. Save the refusal and confirm that the disposable fork ref is unchanged. Exercise identity failures, untrusted receipts, and leased updates offline. Delete only the disposable branch you created, remove its scratch clone, and retain the receipts.

## Gotchas

Run the offline suite when GitHub auth, dispatch, or use of a fork ref is unavailable. Record the live check as unverified. If upstream moves, fetch the new base and collect a new live receipt. Do not use an existing PR branch for a verification push.
