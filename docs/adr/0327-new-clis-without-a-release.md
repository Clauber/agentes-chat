# 0327. New coding CLIs without a release: the server follows the vendors

- Status: Accepted
- Date: 2026-12-21 (amended 2026-12-22: no canary or soak; a confirmed release goes to every computer, and every
  failure on its way is an error report; amended 2026-12-28: §5, on system-mode computers a CLI moves for the agents
  only once a person sends a release of it, or by itself on a server with no operator API)
- Amends: ADR 0228 §6 (the pins and how they keep up)
- Code: providers `packages/providers/src/cli-releases.ts` (`readCliRelease`, `CLI_VENDOR_URLS`, `HASHED_HERE`,
  `hashesHold`, `atVendorAddress`), `cli-pins.ts` (`isNewerVersion`), `scripts/cli-pins.ts` (now reads through it);
  engine `packages/engine/src/cli-releases.ts` (`checkCliReleases`, `effectivePins`, `watchedReleases`,
  `failureRise`, `reportCliFailure`, `cliReleaseRows`), `machine-hub.ts` (`sendPins`, `cli.fetch`), `jobs.ts` (`clis.releases`), `outbox.ts`; server
  `apps/server/src/workers.ts`, `engine.ts`, `run-reports.ts`; adapters `machine-protocol.ts` (`clis.pins` `released`,
  `CLI_RELEASES_PROTOCOL`); runner `apps/server/runner/cli-copies.ts` (`pinJitterMs`, `systemCopy`, `setPins`,
  `copiesToRemove`), `daemon.ts`, `connection.ts`; config `CLI_RELEASES`, `CLI_CHANNEL`; db `cli_releases`
  (migration 0495)

## Context

A computer runs each coding CLI at the version the server's code pins (ADR 0228 §6). A vendor's new release reached
computers only through a pull request to the pins, its review, a merge and a deploy, and on a server's own computers
whose image installs the CLIs, through a new image as well. When a model provider ships a new model, the CLI that
names it by its short alias usually needs its newest version, so every new model waited for that chain, for hours to
days, and self-hosted servers waited for a tagged release.

## Decision

### 1. The server reads the vendors' releases itself

An hourly job (`clis.releases`, one per hour across processes by its outbox key) reads each coding CLI's newest release
the way `scripts/cli-pins.ts` does, from the same module (`readCliRelease`):

- **Only the vendor's addresses.** Every build of a release has to sit under its CLI's prefixes (`CLI_VENDOR_URLS`),
  compared on the parsed address (`atVendorAddress`), so a `../` in a vendor's manifest can't step out of the path,
  pass the runner's own checks (`parseCliPins`: https, a well-formed hash, safe paths), and have a hash. Anything else
  refuses the whole release.
- **The vendor's hash** where it publishes one (Claude Code, Codex, OpenCode, the Antigravity CLI, the Devin CLI). For
  Cursor and Grok Build, which publish none, the server downloads and hashes every build, and downloads them again at
  least 30 minutes later (`HASHED_HERE`): the release is sent to no computer until both match. A mismatch holds it at
  once, for good, with one alert: the same address served other bytes, which a person looks at.
- **Channel.** `CLI_CHANNEL` picks Claude Code's `stable` (default) or `latest`; the other CLIs have one. `stable`
  lags `latest` by days, so a model that needs Claude Code's newest version reaches computers when `stable` does.
- Git for Windows stays on the code's pin: it thinks for no agent, so no turn could prove a release of it.

A release newer than every pin known, with a build for every system the code's pin has, is kept in `cli_releases`
(state `canary` until its hashes are confirmed: the name is the table's, kept with no canary stage); one still missing
a system is read again the next hour. A system the vendor publishes no build for at all
(the Antigravity CLI's per-system manifest answering 404, which names no version, unlike a release part-way out) is
left out instead, and a runner on that system keeps the pin it has (§3). A release the code's pin caught up with goes
to no computer (`replaced`) and raises no alert. Each failed read is a warning report; a CLI whose release can't be
read for 48 hours raises one error, and another each 48 hours it stays so (when each CLI was last read:
`server_tasks`, `clis.read:<cli>`).

### 2. Confirmed, then every computer

- **Every computer** (`fleet`) is sent a release as soon as its hashes are confirmed: within the hour for a vendor's
  own hash, after the second download for Cursor and Grok Build. There is no canary stage and no soak: a stable
  release reaches every computer the hour it is read, and runners download it each at its own moment (§4). Of the
  releases above what every computer has, the newest confirmed one not held goes; the ones below it, confirmed or not,
  are `replaced`. If a hold later leaves a replaced one above what every computer is sent, it goes as any other would,
  its hash confirmed first.
- **Every failure is an error report** (`reportCliFailure`, ADR 0104), grouped by stage, CLI and level (so an error
  never joins its own warnings), and by version too for the stages told once per release (`withdrawn`, `turn`), tagged
  `cli`, `cli_version` and `cli_stage`, never a secret: `read` (a vendor's release not read: a warning each hour, an
  error after 48 hours), `withdrawn` (the vendor's channel went back below the release every computer is sent: one
  warning each time it does, since only a person's hold stops that release; not when the server itself moved to
  another `CLI_CHANNEL`), `confirm` (the second download couldn't be made: a warning, tried again next hour),
  `checksum` (a second download that didn't match: held for good; or still unconfirmed after two days), `download`,
  `checksum` and `install` from a computer's runner (`cli.fetch` failed: `offline` and `no_build` as warnings; the
  computer's id is in the message, as the reporter drops a report identical to the last and ten computers would show
  as one), and `turn` (below). Every failed brain turn's own report carries its run's `cli` and `cli_version` too
  (`agent_runs.cli`), so a new version's failures can be told apart in the error server.
- **Watched after.** For 7 days after it went to every computer, the newest `fleet` release of each CLI is checked
  against the same CLI's other versions in the 7 days before it did (`failureRise`, at least 20 turns: half again more
  and 5 points, or past one turn in four when too few ran before it). Not against their turns since: every computer
  moves at once, so too few are left on them. A rise raises one error report (`cli_stage` `turn`), which says what a
  person can do on that server and what it does: a hold, or `CLI_RELEASES=off` where there is no operator API (§5).
- **Held** by a person (`PUT …/state`, below), or by a checksum mismatch: it reaches no computer that doesn't have it,
  and the newest confirmed release below it, if any is above what every computer has, goes instead.

### 3. What a computer is sent, and what it keeps

`effectivePins` gives every computer the higher of the code's pin and the newest `fleet` release. Never older than the
code's pins. Every replica's hub sends its computers
their pins again when a release changes state (`machines:control`, `clis.releases`). `CLI_RELEASES=off` sends the
code's pins alone.

What a computer is sent can go down: a release held after it went out, or `CLI_RELEASES=off`. What it runs never does, and the runner is where that holds (`CLI_RELEASES_PROTOCOL`):

- **A lower pin is ignored** for a CLI whose copy at the current pin is on the disk, or below the pin whose copy last
  ran while a newer one still downloads; it is taken where no copy ran above it (sent, then held before the computer's
  moment to download it), so a hold stops a release from spreading and takes nothing back. A download that lands after
  its pin was taken back isn't used, unless a turn waited for it (a first download): that turn runs it, and it is
  then this CLI's pin, recorded as the one that ran. There is no rollback, as a rollback is a downgrade.
- **A pin with no build for this system** (a vendor that stopped publishing one) never replaces one that has it, and a
  kept one with it stays over a built-in one without across a restart.
- **`released` is kept for good.** Once a CLI was named released, a system-mode runner keeps reading its image's copy
  by its real version, so a code pin that catches up with a release (and so names it no longer) doesn't send turns
  back to the image's older copy.
- **All three are on disk** (`cli-pins.json`, `cli-released.json`, and the pin that last ran in `cli-ran.json`), so a
  restart runs on them before the server's list comes, and a turn right after one runs the copy that last ran while
  the new pin's copy downloads, unless the person's own copy is newer than it (theirs ran since). The pins kept there
  and the runner's built-in ones meet at the newer of each.
- **An older runner** would take any pin it is sent: below `CLI_RELEASES_PROTOCOL` it gets the code's pins alone, as
  before.
- **Earlier copies stay** while a turn may still start them by their path (`copiesToRemove`, ADR 0228 §6), so a pin
  moving under a running turn cuts nothing.

### 4. The runner

- **Jitter.** After a new pin, a runner's background fetches wait for its own moment within 30 minutes (a hash of the
  computer's id), so a host's computers don't download at once after a deploy's reconnects. The moment counts from
  when the computer is sent the pin. One that was asleep as it passed downloads when it next connects, also when a
  still newer pin comes then; one whose moment hasn't come waits, and looks every 10 minutes. A copy already on disk is
  used at once, and a turn or a sign-in asking for the CLI never waits for the jitter. In system mode it never waits
  for the download either: the runner's copy that last ran, else the agents' own, runs that turn while the release
  downloads in the background.
- **System mode.** The image's copy (`/usr/local/bin`, installed by the computer's setup) was always read as the pin,
  so those computers never fetched one. The frame now names the CLIs whose pin is a release the server moved to
  (`clis.pins` `released`); for those alone the runner reads the image's copy by its real `--version` and, where it is
  older, fetches the release into `/opt/agentes-runner/clis` (root's, closed to every other user's writes) and runs it
  for the agents; an image copy that is newer stays. Nothing changes on those computers until a release is moved.
  The image's links on the PATH are left as they are: the runner links only where nothing else is. That copy is root's
  own (sign-in checks, usage, model lists) until the CLI moves for the agents (§5).

### 5. System mode: the agents move one CLI at a time, once it is named

An agent's turns, tasks, routes and shells run in processes of its own user, started by its worker, which looked for
each CLI on a PATH that leads to the image's copy. What the runner's root process picked for itself (§4) never reached
them, while the computer's list, and so `agent_runs.cli`, told root's version.

- **One folder ahead on the PATH.** `/opt/agentes-clis` (`AGENT_CLIS`) comes first on the PATH an agent's
  launcher sets. It holds a link to the runner's copy for each CLI the agents have moved to (back to the image's after a
  hold), and nothing for the others.
  A worker, everything it starts and an agent's shell look a command up as each starts, so a link made, changed or
  taken away counts from the next start, with no word to a running worker and no restart. A login shell sets its PATH
  anew, so `/etc/profile.d/agentes-clis.sh` puts the folder ahead there, for the agents' users alone.
- **Who says which.** `clis.pins` carries `agentClis`: the CLIs the agents run past the image, each with its pin's
  version. A CLI is in it once a person sent a release of it to every computer (`fleet`, again for one the job sent
  already: `cli_releases.agents_at`). That is asked once per CLI: every later stable release then reaches the agents by
  itself, the way it reaches the computers (§2), also after a hold. Where a person can name one, the job alone moves no
  agent of a CLI nobody ever sent. An older server names none, and its computers' agents run the image's copies, as
  before.
- **With no operator API, by itself.** Naming a CLI takes `PUT …/state`, which needs `OPERATOR_API_TOKEN`, and most
  self-hosted servers don't set it. There the hourly job names each CLI by its newest `fleet` release
  (`CliReleaseSettings.agentsFollow`), also one sent before, so nobody has a step to take. A token set later takes no
  agent back. What a person can still do there is `CLI_RELEASES=off`: the agents run the image's copies,
  where there are any (else as after a hold, below).
- **Not a version the code isn't ready for.** `CLI_NOT_READY`, beside the pins, says from which version on a CLI needs a
  change of ours first (OpenCode 2). `effectivePins` names such a version for no agents, whoever sent it. The change
  that makes the code ready takes its line out, and the agents follow by themselves. Only moving the agents is held:
  the computers are sent the version as before, and one with no older copy of its own runs it.
- **No copy of the computer's that runs turns.** Where it has none (`/usr/local/bin/<cli>` is the runner's own link), or
  one the server holds every turn back on (`CLI_FLOORS`), the agents run the runner's copy with no CLI named: with the
  version now told as theirs, their turns would otherwise wait for a person to update it.
- **A Claude Code sign-in several agents share** is run by root: on the agents' link where there is one, else on root's
  own copy, as before, so these turns follow Claude Code's releases until a person first sends one.
- **Back at once.** `held` takes the agents off a release a person sent: to the one before it, where they ran that too
  and it is still on the computer, else to the image's copy. The runner never links a copy newer than the version named,
  though root keeps its own (§3). Unlike root's, this move goes down. Where there is no image's copy to go back to, the
  one before is there for about a day (`KEEP_COPY_MS`); after that the agents stay on the one held. A hold is of that
  release alone: the CLI's next one goes to the agents as any other.
- **A failing release isn't held by itself.** A rise in failed turns is an error report (§2); a person holds it.
- **Never a copy that doesn't start.** Root runs a new copy's `--version` as an agent's user before it links it, and one
  that doesn't answer is not linked. A link whose copy is gone is passed over on the PATH, to the image's.
- **What ran is what is told.** The computer's list takes each CLI's version from that same look as an agent's user, and
  `agent_runs.cli` starts from it. A look that can't tell keeps the last version read as an agent, never root's, and is
  repeated soon. A Claude Code turn ends with the version its own process said (`BrainTurnTimings.cli`), which replaces
  the list's in `agent_runs.cli`.
- **A process kept between turns** is replaced, its session resumed, at the next turn once the CLI leads elsewhere:
  Codex's app-server and Claude Code's process alike. A Claude Code process that holds the agent's work (a dev server)
  goes on until that ends.

## Consequences

- A new CLI version on the channel reaches every computer within the hour (two for Cursor and Grok Build), with no
  deploy, on the Cloud and on every self-hosted server alike. A server's computers' model lists follow at once: a
  runner that switches to a new copy reads its CLIs and their models again and tells the server
  (`executors.changed`).
- A bad release reaches every computer before anyone sees it fail. What stands in for a canary: the vendor's own
  `stable` channel for Claude Code, the error reports at every stage, the rise watch, and a person's hold, which stops
  it reaching more computers and takes the agents of system-mode computers back (§5; one that installs its own CLIs
  keeps it).
- Every server reads the vendors hourly while `CLI_RELEASES` is on (SELF_HOSTING.md, Optional services).
- Cursor and Grok Build cost the server two downloads of every build per new version.
- Before: a CLI's turns ran the pins of the deployed code. Now the runs' CLI versions can move between deploys;
  `agent_runs.cli` records which one each run used.
- The desktop app keeps the list bundled in it (ADR 0265 §3): moving it too needs signed pin lists.
- An operator reads the releases at `GET /api/operator/v1/clis/releases` (the release each CLI's computers were last sent, with its turns while it is watched) and holds
  one or sends it to every computer at `PUT /api/operator/v1/clis/releases/{cli}/{version}/state` (`held`, `fleet`).
  Every hub hears it at once. Holding one that already went to every computer stops it reaching more: root's copy and
  a computer that installs its own CLIs keep it (§3), and the agents of system-mode computers leave it at once (§5).
  A release whose hash never held can't go to every computer (409 `unconfirmed`), so holding one before its hash is
  confirmed is final: the job stops checking its hash. The hourly job changes a release only from the state it read, so
  a person's hold or promotion made while it runs stands.
- `GET /api/machines/cli-pins`, public and rate limited, gives the pins every computer is sent, from the
  hub's cached rows: what a machine image installs before its runner connects, so a new computer starts on them.
- Not built: a canary or gradual ramp across the fleet (`CLI_CANARY_ORGS` and `CLI_SOAK_HOURS` were removed; a server
  that still sets them ignores them), and rolling a release back on a computer that installs its own CLIs.
