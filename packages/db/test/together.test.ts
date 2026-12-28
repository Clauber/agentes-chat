import { expect, test } from "bun:test";
import { desc, eq, inArray, readTogether, schema, sql } from "../src";
import { createTestDatabase, issuedBy } from "./pglite";

const { organizationMembers, organizations, users } = schema;

test("reads sent together come back as each one awaited, in one statement", async () => {
  const { db, close } = await createTestDatabase();
  try {
    const [org] = await db.insert(organizations).values({ name: "Acme" }).returning();
    await db.insert(users).values([
      { id: "ana", name: "Ana", email: "ana@example.com" },
      { id: "bia", name: 'Bia "B"\n', email: "bia@example.com", blockedAt: new Date("2026-01-02T03:04:05.678Z") },
    ]);
    await db.insert(organizationMembers).values({ orgId: org?.id as string, userId: "ana", role: "owner" });
    const everyone = () =>
      db
        .select({ user: users, member: organizationMembers, upper: sql<string>`upper(${users.name})` })
        .from(users)
        .leftJoin(organizationMembers, eq(organizationMembers.userId, users.id))
        .orderBy(desc(users.id));
    const whole = () => db.select().from(organizations);

    let together: unknown;
    const issued = await issuedBy(async () => {
      together = await readTogether(db, {
        everyone: everyone(),
        whole: whole(),
        none: db
          .select()
          .from(users)
          .where(inArray(users.id, ["nobody"])),
        raw: sql<{ n: number; list: string[] }>`select 2 as n, array['a', 'b'] as list`,
      });
    });
    expect(issued).toHaveLength(1);
    expect(together).toEqual({
      everyone: await everyone(),
      whole: await whole(),
      none: [],
      raw: [{ n: 2, list: ["a", "b"] }],
    });
  } finally {
    await close();
  }
});
