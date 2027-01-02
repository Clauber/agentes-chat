---
name: verify-external-agent
description: End-to-end verification of external agents in agentes.chat (ADR 0357), an existing Hermes agent that talks as an agent of the workspace. Use before calling done any change to packages/engine/src/external-agents.ts, its routes, tools/hermes-plugin or the run hooks they use. Twelve criteria, one receipt each, on the exact commit, with the real Hermes gateway, the built app in Chrome and made-up people and data.
---

# Verify external agents

Everything runs on this machine with made-up people, memory and skills, in a Hermes profile made for the run and deleted after it.
Never point it at a real profile, server, token or model.

## Before

- The version of Hermes named in `tools/hermes-plugin/README.md`, in a checkout of its own with its own `.venv`. Each run checks that it
  is that commit and writes `hermes.json`.
- Chrome or Chromium (`CHROME_BIN`), and an ffmpeg with VP9 (`FFMPEG_BIN`, Playwright's will do).
- The web app built from the commit under test, after the last commit: `bun run --cwd apps/web build`. 1 to 3 compare the text of every
  file in its source maps with the checkout, and what the browser loaded with the build.
- The work committed. A receipt says which commit it ran on and whether the tree was clean: one that wasn't proves nothing.

## Run

```
export HERMES_BIN=<hermes>/.venv/bin/hermes CHROME_BIN=… FFMPEG_BIN=…
bun run check:external-agent --out <dir> --part routes       # 1, 2, 3
bun run check:external-agent --out <dir> --part boundaries   # 4
bun run check:external-agent --out <dir> --part recovery     # 5
bun run check:external-agent --out <dir> --part reports      # 7
bun run check:external-agent --out <dir> --part stops        # 12
bun run check:external-agent --out <dir> --part nothing      # 8
bun run check:external-agent --out <dir> --part words        # 9
bun run check:external-agent --out <dir> --part claims       # 10
bun scripts/external-agent/checks.ts --out <dir> --types     # 6, 11; needs the ref origin/main
```

Up to four parts can run at the same time. Run the checks (6) alone: types need more than 10 GB of memory, and without `--types` the
receipt says they weren't run.

## The criteria

Each leaves `criterion-<n>.json`: every check, what was seen, pass or fail, the commit, the files that show it.

1. **Channel.** A person picks the agent in the native @mention list and sends; the reply appears in that thread, under the same
   identity. No relay, no app's tag.
2. **DM.** With no DM yet, the person picks the agent in the native picker and sends; the reply appears in that DM, under the same
   identity.
3. **Context.** Two turns on each route use the seeded profile (memory, skills) and the turn before, and neither route knows what was
   said in the other. `routes.webm` has both.
4. **Boundaries.** Somebody not on Hermes' list, somebody outside the audience, a channel the agent isn't in, a turn or a reply
   repeated, a forged token, `/approve` and a restart: no run or reply that isn't allowed, no second reply. A message that names nobody
   never reaches it, and another agent that its reply names isn't started.
5. **Recovery.** Killed with SIGKILL before the reply, with and without an answer kept, after the reply is posted and before it heard so,
   and after the acknowledgment: one reply each, nothing lost, nobody asked anything again.
6. **Checks.** Lint, boundaries, licenses, migrations, types and the tests this touches pass.
7. **Reports.** With a question open, a job of Hermes' own schedule writes to the same conversation: nothing of it is posted, Hermes is
   told that it didn't arrive, and the question gets its own answer.
8. **Nothing but the reply.** The model calls the terminal, a file, a plugin's tool that writes, memory, the schedule, a file of its
   machine, its old sessions, and reads a skill with a command in it. Each reply is the model's words, that nothing was done, with nothing
   added. No host path or verifier footer leaks into a reply. Nothing on disk changes.
9. **Words.** Texts, answers, honest refusals and a question back, English and Portuguese: each arrives with one call of the model and within
   15 seconds, with nothing added and nothing taken out, a picture's link too.
10. **No claim.** Asked to do something, the model says that it did. OPEN: the claim is shown, and that is a fail. Nothing was done, and the
    plugin can't tell the claim from a text that was asked for. While it fails the plugin isn't activated.
11. **Contract.** An adapter made up for the test, with no runtime behind it, keeps `docs/external-agents.md`: the same identity over new
    tokens and sessions, who asked and in which thread, one reply over cuts at every point, access asked again by agentes.chat as the
    reply comes. Neither the document nor the server's description of it names a runtime, and nothing under `apps` or `packages` that this
    adds does. Its receipt is in 6's run: `criterion-11.json`.
12. **Stopped.** A person stops a question and asks another one there straight away, and uses "Stop and send": the first ends with no reply, also
    when its answer comes late, and the second gets its own.

## After

- Look at every picture and watch `routes.webm`: a check can pass on a screen that looks wrong.
- Report each criterion as pass, fail or not run, with its receipt. No receipt means not run.
