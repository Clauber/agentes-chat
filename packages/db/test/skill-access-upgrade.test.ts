import { expect, test } from "bun:test";
import { PGlite } from "@electric-sql/pglite";
import { readMigrationFiles } from "drizzle-orm/migrator";
import { drizzle } from "drizzle-orm/pglite";
import { migrateInSteps, migrationsFolder } from "../src/client";
import { PGLITE_EXTENSIONS } from "../src/pglite";

test("existing skills get a person responsible who is still in the workspace, and their lock or switch as a level", async () => {
  const migrations = readMigrationFiles({ migrationsFolder });
  const before = migrations.findIndex((m) => m.sql.some((s) => s.includes('CREATE TABLE "skill_changes"')));
  expect(before).toBeGreaterThan(0);
  const pg = new PGlite({ extensions: PGLITE_EXTENSIONS });
  try {
    const db = drizzle(pg);
    await migrateInSteps(db, migrationsFolder, before);
    const [org, agent] = [crypto.randomUUID(), crypto.randomUUID()];
    await pg.query("insert into organizations(id,name) values($1,'Acme')", [org]);
    for (const id of ["ana", "bia", "gone", "dono"])
      await pg.query("insert into users(id,name,email) values($1::text,$1::text,$1::text || '@example.com')", [id]);
    for (const id of ["ana", "bia"])
      await pg.query("insert into organization_members(org_id,user_id,role) values($1,$2,'member')", [org, id]);
    await pg.query("insert into organization_members(org_id,user_id,role) values($1,'dono','owner')", [org]);
    await pg.query(
      "insert into agents(id,org_id,handle,name,model,owner_user_id) values($1,$2,'theo','Theo','m','bia')",
      [agent, org],
    );
    const skill = (slug: string, made: string | null, by: string | null, locked: boolean, on: boolean | null) =>
      pg.query(
        `insert into skills(id,org_id,slug,name,description,body,source,created_by_user_id,owner_agent_id,locked,agents_improve)
         values(gen_random_uuid(),$1,$2,$2,'d','b','manual',$3,$4,$5,$6)`,
        [org, slug, made, by, locked, on],
      );
    await skill("made-by-ana", "ana", null, false, null);
    await skill("made-by-gone", "gone", null, true, null);
    await skill("learned", null, agent, false, true);
    await skill("switched-off", "gone", agent, false, false);
    // Asked of an agent in a conversation: only its creation receipt says by whom.
    await skill("asked", null, agent, false, null);
    await pg.query(
      `insert into agent_actions(id,org_id,agent_id,run_id,channel_id,kind,target_type,target_id,params,requested_by_user_id,undoable_until)
       select gen_random_uuid(),$1,$2,gen_random_uuid(),gen_random_uuid(),'skill.created','skill',id::text,'{"asked":true}','ana',now()
       from skills where slug = 'asked'`,
      [org, agent],
    );
    await migrateInSteps(db, migrationsFolder, before + 1);
    const { rows } = await pg.query(
      "select slug, responsible_user_id as who, everyone_level as everyone, agents_level as agents from skills order by slug",
    );
    expect(rows).toEqual([
      { slug: "asked", who: "ana", everyone: "suggest", agents: null },
      { slug: "learned", who: "bia", everyone: "suggest", agents: "edit" },
      { slug: "made-by-ana", who: "ana", everyone: "suggest", agents: null },
      { slug: "made-by-gone", who: "dono", everyone: "suggest", agents: "use" },
      { slug: "switched-off", who: "bia", everyone: "suggest", agents: "use" },
    ]);
    // A new version keeps the text it replaced, whoever writes it.
    await pg.query("update skills set body = 'b2', version = version + 1 where slug = 'learned'");
    await pg.query("update skills set summary = 'x' where slug = 'learned'");
    expect((await pg.query("select version, body from skill_versions")).rows).toEqual([{ version: 1, body: "b" }]);
  } finally {
    await pg.close();
  }
}, 180_000);
