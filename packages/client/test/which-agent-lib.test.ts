import { expect, test } from "bun:test";
import type { Agent } from "../src/api/types";
import { databaseProviderOf, readAllGrantSql } from "../src/lib/databases";
import { checkedAtFirst, likeliestFirst, othersUseThrough } from "../src/lib/which-agent";

test("the agent something was connected for, then who has another, mine, the rest, the right hand last", () => {
  const agent = (id: string, extra: object = {}) => ({ id, builtin: null, ownerUserId: null, ...extra });
  const agents = [
    agent("lodi", { builtin: "right_hand", ownerUserId: "me" }),
    agent("team"),
    agent("mine", { ownerUserId: "me" }),
    agent("has"),
    agent("asked"),
  ];
  const order = (o: object) =>
    likeliestFirst(agents as Parameters<typeof likeliestFirst>[0][number][], {
      has: new Set(["has"]),
      me: "me",
      ...o,
    }).map((a) => a.id);
  expect(order({ forAgent: "asked" })).toEqual(["asked", "has", "mine", "team", "lodi"]);
  expect(order({ has: new Set() })).toEqual(["mine", "team", "has", "asked", "lodi"]);
});

test("checked at first: the likeliest, of my own mailbox only an agent of mine or one that has another of mine", () => {
  const mine = { id: "mine", ownerUserId: "me" };
  const theirs = { id: "theirs", ownerUserId: "ana" };
  const nobodys = { id: "nobodys", ownerUserId: null };
  const checked = (list: { id: string; ownerUserId: string | null }[], personal: boolean, has: string[] = []) =>
    checkedAtFirst(list, { personal, has: new Set(has), me: "me" })?.id;
  expect(checked([mine, theirs], true)).toBe("mine");
  expect(checked([theirs, nobodys], true, ["theirs"])).toBe("theirs");
  for (const list of [[theirs], [nobodys, theirs], []]) expect(checked(list, true)).toBeUndefined();
  expect(checked([theirs], false)).toBe("theirs");
});

test("who else uses my mailbox through an agent: whoever it answers, never through the right hand", () => {
  const agent = (extra: object) => ({ id: "a", builtin: null, ownerUserId: "me", ...extra }) as Agent;
  const audience = (mode: string, userIds: string[] = []) => ({ audience: { mode, userIds, roleIds: [] } });
  expect(othersUseThrough(agent(audience("owner")), "me")).toBe(false);
  expect(othersUseThrough(agent(audience("people", ["me"])), "me")).toBe(false);
  expect(othersUseThrough(agent(audience("people", ["ana"])), "me")).toBe(true);
  expect(othersUseThrough(agent(audience("everyone")), "me")).toBe(true);
  expect(othersUseThrough(agent({ ownerUserId: "ana", ...audience("people", ["me"]) }), "me")).toBe(true);
  expect(othersUseThrough(agent({ builtin: "right_hand", ...audience("everyone") }), "me")).toBe(false);
});

test("where a database is, from its address or its server's name", () => {
  expect(databaseProviderOf("postgres://postgres.abc:pw@aws-0-us-east-1.pooler.supabase.com:6543/postgres")).toBe(
    "supabase",
  );
  expect(databaseProviderOf("postgresql://u:p@ep-cool-1.us-east-2.aws.neon.tech/neondb?sslmode=require")).toBe("neon");
  expect(databaseProviderOf("postgres://u:p@w@rd/x@shop.abc.us-east-1.rds.amazonaws.com/app")).toBe("rds");
  expect(databaseProviderOf("autorack.proxy.rlwy.net")).toBe("railway");
  expect(databaseProviderOf("dpg-1.oregon-postgres.render.com")).toBe("render");
  expect(databaseProviderOf("postgres://u:p@db.example.com/app")).toBe("other");
  expect(databaseProviderOf("postgres://u:p@supabase.co.example.com/app")).toBe("other");
  for (const none of ["", "postgres://", "my database"]) expect(databaseProviderOf(none)).toBeNull();
});

test("the grant names the user as Postgres reads it", () => {
  expect(readAllGrantSql("reader")).toBe("grant pg_read_all_data to reader;");
  expect(readAllGrantSql("postgres.abc")).toBe('grant pg_read_all_data to "postgres.abc";');
});
