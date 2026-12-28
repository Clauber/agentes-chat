import { expect, test } from "bun:test";
import { resources } from "@agenteschat/i18n";
import i18next from "i18next";
import { agentCopyLeft, agentCopyName } from "../src/lib/agent-copy";

const i18n = i18next.createInstance();
void i18n.init({ lng: "en", resources, initAsync: false, interpolation: { escapeValue: false } });

test("a copy is called after its agent, and a long name gives up its end, never the mark or the room a name has", () => {
  expect(agentCopyName(i18n.t, "Ada")).toBe("Ada (copy)");
  const long = agentCopyName(i18n.t, "Customer support ".repeat(6));
  expect(long).toEndWith(" (copy)");
  expect(long.length).toBeLessThanOrEqual(80);
});

test("what the copy goes without is said together, and nothing is when it took everything", () => {
  expect(agentCopyLeft(i18n.t, [])).toBeNull();
  const said = agentCopyLeft(i18n.t, ["mailbox", "database", "computer"]);
  for (const part of ["mail.routine.mailbox", "database.name", "agentPage.fields.machine"] as const)
    expect(said).toContain(i18n.t(part));
});
