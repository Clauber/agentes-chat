import { type Database, eq, schema } from "@agenteschat/db";
import { recordAudit } from "../audit";
import { caches } from "../cache";
import { NotFoundError, ValidationError } from "../errors";
import { type ConnectorConnection, type ConnectorDeps, connectionSecret } from "./connections";
import { nativeFailure } from "./native";
import { NATIVE_SERVICES } from "./native/services";
import { auditLabel, connectionFor } from "./personal";

const { connectorConnections } = schema;

/** What a person narrows a connection to: a kind that is null, all of it; one left out, as it was. */
export type ResourceChoice = { adAccounts?: string[] | null; pages?: string[] | null };

const chosenOf = (c: Pick<ConnectorConnection, "resources">) => ({
  adAccounts: c.resources?.adAccounts ?? null,
  pages: c.resources?.pages ?? null,
});

const resourcesFor = (c: ConnectorConnection) => {
  const read = NATIVE_SERVICES[c.connector]?.resources;
  if (!read) throw new NotFoundError("This connection has nothing to choose");
  return read;
};

/** The ad accounts and Pages a connection's sign-in shared, and which its agents use. Whoever sees the connection. */
export async function connectionResources(deps: ConnectorDeps, actorId: string, orgId: string, id: string) {
  const c = await connectionFor(deps.db, actorId, orgId, id, "read");
  const read = resourcesFor(c);
  const secret = await connectionSecret(deps, c);
  const shared = secret
    ? await read(secret, deps.http ?? fetch).catch(async (error: unknown) => {
        // The sign-in ended: the connection says so from now on, as after a call of an agent's.
        await nativeFailure(deps, c, error);
        return null;
      })
    : null;
  const chosen = chosenOf(c);
  return {
    adAccounts: { items: shared?.adAccounts ?? null, chosen: chosen.adAccounts },
    pages: { items: shared?.pages ?? null, chosen: chosen.pages },
  };
}

/** Saves which of them agents use, from their next call on. Who may change the connection. */
export async function setConnectionResources(
  db: Database,
  actorId: string,
  orgId: string,
  id: string,
  choice: ResourceChoice,
) {
  resourcesFor(await connectionFor(db, actorId, orgId, id, "change"));
  if (choice.adAccounts === undefined && choice.pages === undefined) throw new ValidationError("Nothing to change");
  const row = await db.transaction(async (tx) => {
    const [c] = await tx.select().from(connectorConnections).where(eq(connectorConnections.id, id)).for("update");
    if (!c || c.revokedAt) throw new NotFoundError("Connection not found");
    const { adAccounts, pages } = { ...chosenOf(c), ...choice };
    const [row] = await tx
      .update(connectorConnections)
      .set({
        resources: adAccounts || pages ? { ...(adAccounts && { adAccounts }), ...(pages && { pages }) } : null,
        updatedAt: new Date(),
      })
      .where(eq(connectorConnections.id, id))
      .returning();
    if (!row) throw new Error("connection update returned nothing");
    await recordAudit(tx, {
      orgId,
      actor: { type: "person", id: actorId },
      action: "connector.changed",
      target: { type: "connector_connection", id },
      details: {
        label: auditLabel(row),
        adAccounts: adAccounts?.length ?? "all",
        pages: pages?.length ?? "all",
        ...(row.ownerUserId ? { personalOf: row.ownerUserId } : {}),
      },
    });
    return row;
  });
  caches.connections.delete(`${orgId}:active`);
  return chosenOf(row);
}
