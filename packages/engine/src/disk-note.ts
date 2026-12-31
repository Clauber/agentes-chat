import { and, type Database, eq, inArray, isNull, ne, schema, sql } from "@agenteschat/db";
import { listsAgentSql } from "./audience";
import { personalComputer } from "./devices";
import type { MachineRow } from "./machines";
import { DISK_WARN_USE } from "./notification-producers";
import { can, getMembership } from "./organizations";
import { fresh } from "./telemetry";
import { quotedName } from "./untrusted";

/** What agents are told of their computer's disk (ADR 0115, addendum of 2026-12-29). */

/** The computer's row, as far as its disk goes. */
type DiskMachine = Pick<
  MachineRow,
  "id" | "name" | "kind" | "pairedByUserId" | "belongsToWorkspace" | "executors" | "load"
>;

type DiskLoad = Partial<NonNullable<MachineRow["load"]>>;

/** The share of the disk an agent's home holds from which a clean-up of it helps: who holds less isn't named or asked. */
const HOLDER_SHARE = 0.05;

/**
 * The one standing sentence, in the cached prompt. `asks`: every command waits for a person's approval, so tidying up
 * would only pile up cards.
 */
export const diskHabit = (asks: boolean) =>
  asks
    ? "Check the free space before putting more than 1 GB there."
    : "Check the free space before putting more than 1 GB there, and when a task is over delete the copies, builds and downloads you made only to do it, never anything unsaved, unpushed, in use, not yours, or that a person put there or asked to keep: look inside before a folder goes. A repository's copy goes only if git fetch --all --prune works in it, git log --all --reflog --not --remotes then shows no commit whose change isn't merged there, and git ls-files -o -x node_modules shows no file that can't be built again (.env, data).";

const VOLUMES = "never touch a container's volume or a database, and never open one to look: looking can delete it.";

/** What whoever clears after a person's yes follows; the right hand passes it on. */
const YES = `Clear only what the person agreed to, and only what is yours, never what is in use or what a person put there or asked to keep. A repository's copy goes only after you looked, one by one: it has no change, git fetch --all --prune works in it, git log --all --reflog --not --remotes (it shows stashes and commits on no branch too) then shows no commit whose change isn't merged there, and git ls-files -o -x node_modules shows no file that can't be built again (.env, data); in doubt it stays. And ${VOLUMES} At the end say what you freed and what stayed.`;

const NOT_NOW = "Don't bring the disk up with people unless they ask.";

/** The one suggestion's words: what to look at first, what it says, and who acts on a yes. */
const thisOnce = (look: string, says: string, onYes: string) =>
  `This once, you may raise it.${look} After your answer, add one or two short sentences in this person's language: how full the computer's disk is, ${says}, as a question. Leave it out if your answer already asks them something or something urgent is going on. ${onYes} If they say no or don't answer, don't raise it again.`;

/** `asks`: each command waits for a person's approval, so it suggests from the figures alone. */
const suggestClearing = (asks: boolean) =>
  thisOnce(
    asks
      ? ""
      : " Before you answer, look at the sizes of your own folders there, for a minute at most, never into a volume or a database.",
    "what of yours takes the most, and what you suggest clearing",
    "Clear nothing before they say yes.",
  );

/** The right hand's: `named` when it was told who keeps the most. */
const suggestAsking = (named: boolean) =>
  thisOnce(
    "",
    named
      ? "which agent keeps the most, and an offer to ask it to tidy up"
      : "and an offer to ask the agents that work there what of theirs could go",
    "Ask the agents only after they say yes.",
  );

const gb = (n: number) => `${n >= 10 ? Math.round(n) : Math.round(n * 10) / 10} GB`;

const title = (name: string) => `# Disk of "${name}"`;

/** Opens a line; nothing while no measure is of the last day. */
const figures = (load: DiskLoad) =>
  load.diskUse === undefined
    ? ""
    : `It is ${Math.round(load.diskUse * 100)}% full${load.diskFreeGb === undefined ? "" : `, ${gb(load.diskFreeGb)} free`}. `;

/**
 * Its disk, from the line its admins hear of, and for as long as the one suggestion stands (`diskAsked`): a yes may come
 * once the clean-up itself, or a day without a measure, took the disk off that line. Figures only of the last day.
 * Null on one person's own computer, which is theirs to tidy.
 */
const diskToTell = (machine: DiskMachine): DiskLoad | null => {
  if (personalComputer(machine)) return null;
  const load: DiskLoad = fresh(machine.load, new Date()) ?? { diskAsked: machine.load?.diskAsked };
  return load.diskAsked || (load.diskUse ?? 0) >= DISK_WARN_USE ? load : null;
};

/**
 * Takes the one suggestion there is for this crossing (`load.diskAsked`): of runs that ask at once, one gets it. A run
 * that then fails or says nothing has spent it, since hearing it twice is worse than not at all.
 */
async function takeSuggestion(db: Database, orgId: string, machineId: string): Promise<boolean> {
  const { machines } = schema;
  const taken = await db
    .update(machines)
    .set({ load: sql`jsonb_set(${machines.load}, '{diskAsked}', to_jsonb(${new Date().toISOString()}::text))` })
    .where(
      and(
        eq(machines.orgId, orgId),
        eq(machines.id, machineId),
        sql`${machines.load}->'diskAsked' is null`,
        sql`(${machines.load}->>'diskUse')::float8 >= ${DISK_WARN_USE}`,
      ),
    )
    .returning({ id: machines.id });
  return taken.length > 0;
}

/**
 * What an agent reads of that disk, once a run, out of the cached prompt. While it answers `person`, who just wrote to
 * it in their own DM and may decide (its owner, or who configures the workspace), it is told what a yes means, and the
 * one whose home holds the most reads the figures and may suggest a clean-up once a crossing. The rules don't wait for
 * holding the most: a clean-up under way changes who does. For anyone else, who may ask it to free up space all the
 * same, it reads one sentence.
 */
export async function agentDiskNote(
  db: Database,
  input: {
    orgId: string;
    agent: { id: string; ownerUserId: string | null };
    machine: DiskMachine;
    asks: boolean;
    person: string | null;
  },
): Promise<string | null> {
  const { orgId, agent, machine, person } = input;
  const load = diskToTell(machine);
  if (!load) return null;
  const decides =
    person !== null && (agent.ownerUserId === person || can(await getMembership(db, person, orgId), "configure"));
  const rules = `If asked to free up space on ${quotedName(machine.name)}, or told yes to it: ${decides ? YES : VOLUMES}`;
  const home = load.diskAgents?.[agent.id] ?? 0;
  const holdsMost =
    home >= Math.max(...Object.values(load.diskAgents ?? {}), (load.diskGb ?? Number.POSITIVE_INFINITY) * HOLDER_SHARE);
  if (!decides || !holdsMost) return rules;
  const suggests = !load.diskAsked && (await takeSuggestion(db, orgId, machine.id));
  return [
    title(machine.name),
    `${figures(load)}Your home there held ${gb(home)} when it was last measured (every 6 hours).`,
    suggests ? suggestClearing(input.asks) : NOT_NOW,
    rules,
  ].join("\n");
}

/**
 * What the right hand reads of it, in its own DM with someone the apps show that computer's disk to (`machineView`):
 * who keeps the most, so a clean-up they ask for goes to those agents. With nobody to name (every agent one user there,
 * or something else fills it) the agents are only asked what could go. `wrote`: that person just wrote there, so it may
 * take the one suggestion.
 */
export async function rightHandDiskNote(
  db: Database,
  input: { orgId: string; agentId: string; machine: DiskMachine; person: string; wrote: boolean },
): Promise<string | null> {
  const { orgId, machine, person } = input;
  const { agents } = schema;
  const load = diskToTell(machine);
  if (!load) return null;
  const membership = await getMembership(db, person, orgId);
  if (!membership || !(can(membership, "configure") || machine.pairedByUserId === person)) return null;
  const least = (load.diskGb ?? Number.POSITIVE_INFINITY) * HOLDER_SHARE;
  const holds = new Map(Object.entries(load.diskAgents ?? {}).filter(([, n]) => n >= least));
  const holders = holds.size
    ? await db
        .select({ id: agents.id, handle: agents.handle })
        .from(agents)
        .where(
          and(
            eq(agents.orgId, orgId),
            eq(agents.machineId, machine.id),
            inArray(agents.id, [...holds.keys()]),
            ne(agents.id, input.agentId),
            isNull(agents.archivedAt),
            listsAgentSql("agents", sql`${person}::text`, membership),
          ),
        )
    : [];
  const most = holders
    .map((a) => ({ handle: a.handle, holds: holds.get(a.id) ?? 0 }))
    .sort((a, b) => b.holds - a.holds)
    .slice(0, 3);
  const suggests = input.wrote && !load.diskAsked && (await takeSuggestion(db, orgId, machine.id));
  return [
    title(machine.name),
    most.length > 0
      ? `${figures(load)}The agents keeping the most: ${most.map((a) => `@${a.handle} ${gb(a.holds)}`).join(", ")}. Each agent can clear only its own files there, and you only yours. When this person asks to free up space, hand it to those agents with tell_agent: clear what is left of their finished tasks, or only what this person named. Then tell this person what was freed and what stayed.`
      : `${figures(load)}When this person asks to free up space, ask the agents that work there with tell_agent to list what of theirs could go, with sizes, deleting nothing and without opening a volume or a database. Then tell this person what needs their yes.`,
    suggests ? suggestAsking(most.length > 0) : NOT_NOW,
    `Write each agent a note of its own, opening with its handle. Whoever clears follows this; pass it on word for word: ${YES}`,
  ].join("\n");
}
