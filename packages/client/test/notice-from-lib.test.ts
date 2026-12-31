import { expect, test } from "bun:test";
import { NOTICE_FROM_NOBODY, noticeFromGroups, noticeFromPeople } from "../src/lib/notice-from";

/** The list of whose notifications one wants, the same on the web and the phone (ADR 0071 §8). */

const person = (userId: string, name: string) => ({ userId, name, email: `${userId}@example.com` });
const people = noticeFromPeople([person("ana", "Ana"), person("bia", "Bia"), person("ana2", "ana ")]);
const rows = [
  { key: "agents" as const, name: "All agents" },
  { key: "a:nina" as const, name: "Nina", detail: "Sales" },
  { key: "r:support" as const, name: "Support" },
  { key: "people" as const, name: "All people" },
  ...people,
];
const keys = (groups: ReturnType<typeof noticeFromGroups>) => groups.map((g) => [g.kind, g.rows.map((r) => r.key)]);

test("everyone leads each kind, then who was picked as the list opened", () => {
  const was = { ...NOTICE_FROM_NOBODY, userIds: ["bia"] };
  expect(keys(noticeFromGroups(rows, { was }))).toEqual([
    ["people", ["people", "u:bia", "u:ana", "u:ana2"]],
    ["roles", ["r:support"]],
    ["agents", ["agents", "a:nina"]],
  ]);
});

test("an email finds its person, and shows only beside two people of one name", () => {
  const found = (typed: string) => keys(noticeFromGroups(rows, { was: NOTICE_FROM_NOBODY, typed }));
  expect(found("bia@")).toEqual([["people", ["u:bia"]]]);
  expect(found("sales")).toEqual([["agents", ["a:nina"]]]);
  expect(people.map((p) => p.detail)).toEqual(["ana@example.com", undefined, "ana2@example.com"]);
});
