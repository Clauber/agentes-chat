import { afterEach, describe, expect, test } from "bun:test";
import { useSkills } from "@agenteschat/client";
import { withRightHand } from "../../../web/test/fake-api";
import {
  asked,
  controls,
  field,
  ORG_ID,
  phone,
  press,
  pressable,
  seedState,
  settle,
  show,
  type,
  words,
} from "../render";

const { SkillScreen } = await import("../../src/features/skills/SkillScreen");
const { writings } = await import("../../src/features/skills/writings");
const { drafts } = await import("../../src/lib/drafts");

const WAS = "# Relatório semanal\n\nDecisões, entregas e pendências.";
const TEXT = "How to do it";
const ASK = "Ask Lodi for a change";
/** Shaped like a key, and nobody's. */
const KEY = `sk-ant-api03-${"aB3dE5fG7h".repeat(9)}-QwErTyAA`;

let id = "";
afterEach(() => {
  writings.drop(`ask-skill:${id}`);
  drafts.set(`ask-skill:${id}`, "");
});

/** The page of a skill written by hand; `elsewhere` saves its text from another place meanwhile. */
async function page() {
  const state = withRightHand(seedState());
  const Report = () => {
    id = useSkills(ORG_ID).data?.find((s) => s.source === "manual")?.id ?? "";
    return id ? <SkillScreen id={id} /> : null;
  };
  const { api } = await show(<Report />, { state });
  await settle(3);
  const now = () => api.skills.get(ORG_ID, id);
  const elsewhere = async (body: string) => {
    const { description, version } = await now();
    await api.skills.saveText?.(ORG_ID, id, { description, body, version });
  };
  const lastSave = () => asked(state, "skills.saveText").at(-1)?.[2];
  return { api, elsewhere, lastSave, saved: async () => (await now()).body };
}

describe("a skill's text changed by someone else while it was edited here", () => {
  test("what was typed stays, under what changed since editing began, and saves on the new version", async () => {
    const { elsewhere, saved } = await page();
    await press("Edit");
    await type(TEXT, "Mine.");
    await elsewhere("Theirs.");
    await press("Save as v2");
    expect(field(TEXT).value).toBe("Mine.");
    expect(words()).toMatch(/Changes.*Decisões, entregas e pendências\..*Theirs\./s);
    expect(await saved()).toBe("Theirs.");
    await elsewhere("Theirs again.");
    await press("Save as v3");
    expect(field(TEXT).value).toBe("Mine.");
    expect(words()).toMatch(/Changes.*Theirs again\./s);
    await press("Save as v4");
    expect(await saved()).toBe("Mine.");
    expect(controls()).toContain("Edit");
  });
});

test("going back asks before it drops the new words, and says nothing where there are none", async () => {
  await page();
  await press("Edit");
  await press("Close");
  await press("Edit");
  await type(TEXT, "Mine, longer.");
  await press("Close");
  await press("Cancel");
  expect(field(TEXT).value).toBe("Mine, longer.");
  await press("Close");
  await press("Discard");
  await press("Edit");
  expect(field(TEXT).value).toBe(WAS);
});

test("what Lodi suggested, edited first, is the person's own text: saved without the words asked", async () => {
  const { lastSave } = await page();
  await press(ASK);
  await type(ASK, "Add the sales");
  await press("Send");
  await settle(4);
  await press("Edit first");
  expect(field(TEXT).value).toBe(`${WAS}\n\nAdd the sales`);
  await type(TEXT, "Mine.");
  await press("Save as v2");
  expect(lastSave()).toEqual({ description: "Monta o resumo da semana.", body: "Mine.", version: 1 });
  expect(controls()).toContain(ASK);
});

test("while a text is being saved it takes no typing, which the save would drop, and isn't closed", async () => {
  const { api } = await page();
  api.skills.saveText = () => new Promise(() => {});
  await press("Edit");
  await type(TEXT, "Mine.");
  await press("Save as v2");
  await expect(type(TEXT, "More.")).rejects.toThrow("is off");
  await press("Close");
  expect(words()).toContain("Edit the text");
});

test("a text with nothing in it, or longer than a skill holds, isn't saved", async () => {
  await page();
  await press("Edit");
  expect(pressable("Save as v2")).toBeNull();
  await type(TEXT, "");
  expect(pressable("Save as v2")).toBeNull();
  await type(TEXT, "x".repeat(200_001));
  expect(pressable("Save as v2")).toBeNull();
  await type(TEXT, "Mine.");
  expect(pressable("Save as v2")).not.toBeNull();
});

test("a key typed in it is asked about first, and goes to the Vault with the text left to go on with", async () => {
  const { lastSave } = await page();
  await press("Edit");
  await type(TEXT, `Mine. The key is ${KEY}`);
  await press("Save as v2");
  expect(lastSave()).toBeUndefined();
  await press(/Vault/);
  expect(phone.opened.at(-1)).toMatch(/vault/);
  await press("Edit");
  expect(field(TEXT).value).toStartWith("Mine.");
  expect(field(TEXT).value).not.toContain(KEY);
});
