# Upstream commit identity gate

Use this gate when opening or updating a pull request from `Clauber/agentes-chat` to `agentes-chat/agentes-chat`. The hook, Fork CI, and publication command share [the validator](../scripts/upstream-commit-identity.ts).

The validator checks the author and committer of every introduced commit, including merges. It reads the CLA workflow from the selected upstream base and follows the workflow's signature registry. A linked account must have a signed numeric ID or appear in the workflow's literal fork allowlist. The validator excludes conditional allowlist entries and rejects bots.

The validator refuses GitHub Web UI commits with the `web-flow` committer as unsigned. If you intend to contribute such a change, recreate the commit locally with eligible author and committer identities.

## Repository hook

Install the hook once from a checkout that contains the validator. Git and Bun 1.4.4 are required. Authenticate with `GITHUB_TOKEN`, `GH_TOKEN`, or `gh auth login` for github.com.

```sh
bun scripts/upstream-commit-identity.ts install-hook
```

The installer writes `pre-push` and a self-contained `upstream-commit-identity.js` bundle into the common Git hooks directory. All linked worktrees run that bundle. Reinstall from a trusted checkout to update it. Integrate an existing pre-push hook before installing.

Guarded pushes check `upstream-base..head` on first publication and on updates. Add a remote for `agentes-chat/agentes-chat` and fetch it before pushing. The hook resolves `refs/remotes/<remote>/main` using the configured remote URL. Set `branch.<name>.upstreamBase` to the upstream tracking ref for a different base. Use `UPSTREAM_IDENTITY_BASE_REF` to override the base for one command.

Ref deletions, fork tag pushes, and pushes to other repositories skip validation. Fork pushes to `internal/*` or `gsd/*`, or from a branch marked with `branch.<name>.upstreamGuard=internal-only`, skip validation when the destination has no open upstream pull request. The upstream pull request lookup can use GitHub's public API without a token.

Each violation identifies the commit and identity role. Git history stays as it was. Exit 1 means a check refused the operation. Exit 2 means the script could not complete the check.

## Fork CI and pull request publication

The fork runs **Upstream Commit Identity** tests on pushes, pull requests, and manual dispatches. The identity job validates ordinary feature branch pushes for feedback. For publication, dispatch the workflow on the fork's default branch. That run uses the workflow commit's validator and fetches the candidate as Git objects. It uploads `upstream-commit-identity-result` for the exact head and fetched upstream base.

1. Push the candidate to the fork. For an update, push it to a separate candidate branch without an open upstream pull request.
2. Dispatch the workflow on the fork's default branch. Pass the exact candidate SHA as `head_ref` and the target upstream branch as `base_ref`. Wait for the run to succeed.
3. Open the initial pull request from the verified fork branch, or update the existing pull request branch with the verified SHA.

The dispatch command assumes the fork's default branch is `main`.

```sh
gh workflow run upstream-commit-identity.yml --repo Clauber/agentes-chat \
  --ref main -f head_ref="$head_sha" -f base_ref=main

bun scripts/upstream-commit-identity.ts verify-fork-ci --head "$head_sha" --base-ref main

bun scripts/upstream-commit-identity.ts publish-pr --action open \
  --head "$head_sha" --base main --pr-branch "$pr_branch" \
  --title "$pr_title" --body-file "$pr_body"

bun scripts/upstream-commit-identity.ts publish-pr --action update \
  --head "$head_sha" --base main --pr-branch "$pr_branch"
```

Add `--dry-run` to either publication command to print the result without changing refs or pull requests. Publication accepts only a successful dispatch of the named workflow from the fork's default branch. The receipt must match the head SHA, base SHA, repositories, and run ID. Push runs and pull request runs provide feedback only. Use `verify-fork-ci --trusted-workflow-branch <branch>` to inspect an explicitly selected dispatch branch before it lands.

The publication command also validates local identities when both commits are available in the checkout. If the head or base moves, get a fresh receipt. For an update to an existing fork branch, the command reads its current SHA from GitHub and passes it to `git push --force-with-lease`. Git rejects the update if the remote branch changes before the push. Install `gh` and use a token with Actions read access to retrieve the receipt. Live publication also requires Git or GitHub write access.

## Routes this gate cannot enforce

- GitHub's web UI can open a pull request, change its base, or update its branch outside the publication command.
- Direct `gh` and GitHub API calls bypass `publish-pr`.
- A direct Git push has no publication receipt check. `git push --no-verify` and unhooked clones can also bypass the local identity check when pushing to an already-open pull request branch.
- The fork's rulesets apply to refs and permissions that GitHub exposes for the fork. They cannot enforce the supported publication command on upstream pull requests. Upstream maintainers own upstream admission rules and the CLA workflow.

Operators with write access to the fork's default branch are part of the trust boundary. GitHub does not offer an atomic check of both repository tips during pull request creation, so keep the verified fork branch stable while publishing.
