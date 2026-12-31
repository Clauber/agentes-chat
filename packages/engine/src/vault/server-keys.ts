/**
 * An agent's own key for a person's server (ADR 0144, addendum on server keys): an ed25519 SSH pair made here. The
 * private half is sealed at once and leaves only as a certificate's file does, for one command (`releaseVaultKeys`).
 * The public half is what people paste on a server, so it is shown.
 */
import { type CertificateValue, isReservedSecretName } from "@agenteschat/adapters";
import { and, asc, type Executor, eq, isNull, schema } from "@agenteschat/db";
import { serverText } from "@agenteschat/i18n";
import { isFeminineName } from "@agenteschat/i18n/format";
import { publishVaultChanged } from "../events";
import { type NotificationDeps, notify } from "../notifications";
import { personLocale } from "../requester";
import { type ItemRow, sharedWithAgent, vaultPersonOfRun } from "./access";
import { auditByAgent } from "./agents";
import { assertKeyNameFree, assertRoom } from "./items";
import { refuse } from "./refusals";
import { sealItemValue } from "./seal";
import { VAULT_LIMITS, type VaultDeps, type VaultRun } from "./service";
import { makeSshKeyPair, serverKeyEnding, serverKeyLine } from "./ssh-key";
import { recordAgentChange } from "./uses";
import { hasValue } from "./views";

const { agents, vaultItems } = schema;

export interface ServerKeyMade {
  id: string;
  keyName: string;
  line: string;
  created: boolean;
}

/**
 * The agent's key for the servers of the person behind the run: theirs alone (a personal item, shared with this agent
 * only), so only their runs and their routines use it. One per agent and person: asked again, it is the same one.
 */
export async function makeServerKey(deps: VaultDeps, run: VaultRun): Promise<ServerKeyMade> {
  const person = await vaultPersonOfRun(deps.db, run);
  const ownerUserId = person.personId;
  if (!ownerUserId) throw refuse.noPerson(person.awayFrom !== undefined);
  const { orgId, agentId } = run;
  const locale = await personLocale(deps.db, ownerUserId);
  const made = await deps.db.transaction(async (tx) => {
    // Held: two calls at once make one key, and none is left behind by the agent's deletion.
    const [agent] = await tx
      .select({ name: agents.name, handle: agents.handle })
      .from(agents)
      .where(and(eq(agents.orgId, orgId), eq(agents.id, agentId), isNull(agents.deletedAt)))
      .for("update");
    if (!agent) throw refuse.notAllowed("You were deleted, so no key was made.");
    const saved = await tx
      .select()
      .from(vaultItems)
      .where(
        and(
          eq(vaultItems.orgId, orgId),
          eq(vaultItems.kind, "server_key"),
          eq(vaultItems.createdByAgentId, agentId),
          eq(vaultItems.ownerUserId, ownerUserId),
        ),
      )
      .orderBy(asc(vaultItems.createdAt));
    const existing = saved.find((item) => sharedWithAgent(item, agentId) && hasValue(item) && item.keyHint);
    if (existing) return { item: existing, created: false };
    await assertRoom(tx, orgId);
    const id = Bun.randomUUIDv7();
    let keyName = `SERVER_KEY_${agent.handle.toUpperCase().replace(/[^A-Z0-9]+/g, "_")}`;
    // An agent called "proxy" would have a name no command may take.
    const free =
      !isReservedSecretName(keyName) &&
      (await assertKeyNameFree(tx, { orgId, ownerUserId, kind: "server_key", keyName }).then(
        () => true,
        () => false,
      ));
    if (!free) keyName = `${keyName}_${id.slice(-6).toUpperCase()}`;
    const pair = makeSshKeyPair(`${agent.handle}-agentes`);
    const value: CertificateValue = { file: Buffer.from(pair.privateKey).toString("base64"), password: "" };
    const sealed = await sealItemValue(deps, { orgId, id, ownerUserId }, 1, JSON.stringify(value));
    const context = isFeminineName(agent.name) ? "female" : undefined;
    const [item] = await tx
      .insert(vaultItems)
      .values({
        id,
        orgId,
        kind: "server_key",
        ownerUserId,
        title: serverText(locale, "vault.serverKey.title", { name: agent.name }, context).slice(0, VAULT_LIMITS.title),
        keyName,
        keyHint: pair.publicKey,
        ...sealed,
        allAgents: false,
        agentIds: [agentId],
        createdByUserId: ownerUserId,
        createdByAgentId: agentId,
      })
      .returning();
    if (!item) throw new Error("vault item insert returned nothing");
    await recordAgentChange(tx, run, person, id, "create");
    await auditByAgent(tx, run, person, "vault.item_created", item, { made: true });
    return { item, created: true };
  });
  if (made.created) await publishVaultChanged(deps.pubsub, orgId);
  const { id, keyName, keyHint } = made.item;
  return { id, keyName: keyName ?? "", line: serverKeyLine(keyHint ?? ""), created: made.created };
}

/** A deleted agent's keys go with it, whoever holds each now. Answers what went, to tell those people. */
export const deleteServerKeysOf = (tx: Executor, orgId: string, agentId: string): Promise<ItemRow[]> =>
  tx
    .delete(vaultItems)
    .where(
      and(eq(vaultItems.orgId, orgId), eq(vaultItems.kind, "server_key"), eq(vaultItems.createdByAgentId, agentId)),
    )
    .returning();

/**
 * The people a deleted agent's keys were for (whoever deleted it too: the key no longer shows anywhere) read in their
 * inbox which line to take off their servers.
 */
export async function tellServerKeysGone(
  deps: NotificationDeps,
  agent: { orgId: string; agentId: string; name: string },
  gone: ItemRow[],
): Promise<void> {
  for (const item of gone) {
    const userId = item.ownerUserId ?? item.createdByUserId;
    if (!userId || !item.keyHint) continue;
    const locale = await personLocale(deps.db, userId);
    const context = isFeminineName(agent.name) ? "female" : undefined;
    const text = serverText(locale, "common.joinSentences", {
      a: serverText(locale, "vault.serverKey.gone", { name: agent.name }, context),
      b: serverText(locale, "vault.serverKey.removeLine", { ending: serverKeyEnding(item.keyHint) }),
    });
    await notify(deps, {
      orgId: agent.orgId,
      userIds: [userId],
      kind: "server_key_gone",
      groupKey: `server_key_gone:${item.id}`,
      actor: { type: "agent", id: agent.agentId },
      source: { label: agent.name },
      latest: { text },
      quiet: true,
    });
  }
}
