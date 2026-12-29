import { describe, expect, test } from "bun:test";
import { type ApiClient, ApiError } from "@agenteschat/client";
import { pressBack } from "../native";
import { asked, controls, field, ORG_ID, on, phone, press, type seedState, settle, show, type, words } from "../render";

const { WikiWriteScreen } = await import("../../src/features/wiki/WikiWrite");
const { WikiNewSheet } = await import("../../src/features/wiki/WikiNew");

const TEXT = /^Text of /;
type Saved = [string, string, { body: string; baseVersion: number }][];
const saves = (state: ReturnType<typeof seedState>) => asked(state, "wiki.update") as Saved;

/** The writer, on a page the server lets me change behind its back. */
const deploy = (server?: (api: ApiClient) => void) =>
  show(<WikiWriteScreen slug="deploy" />, { ...(server ? { server } : {}) });

describe("writing a page there is", () => {
  test("its title isn't said again in its text, and goes back with what is saved", async () => {
    const { state } = await deploy();
    expect(field(TEXT).value).toBe("Só de segunda a quinta. Volta para [[Onboarding]].");
    expect(controls()).toContain("Save (off)");
    await type(TEXT, "Todos os dias.");
    await press("Save");
    expect(saves(state)).toEqual([[ORG_ID, "deploy", { body: "# Deploy\n\nTodos os dias.", baseVersion: 1 }]]);
    expect(phone.back).toBe(1);
  });

  test("changed by somebody meanwhile, with nothing typed yet: one goes on from what it says now", async () => {
    const { api, client } = await deploy();
    await api.wiki.update(ORG_ID, "deploy", { body: "# Deploy\n\nSó às sextas.", baseVersion: 1 });
    await client.invalidateQueries();
    await settle();
    expect(field(TEXT).value).toBe("Só às sextas.");
    expect(controls()).toContain("Save (off)");
  });

  /** Mine typed, theirs saved first, and Save pressed: the two are there to choose from. */
  async function both() {
    const drawn = await deploy();
    await type(TEXT, "Todos os dias.");
    await drawn.api.wiki.update(ORG_ID, "deploy", { body: "# Deploy\n\nSó às sextas.", baseVersion: 1 });
    await press("Save");
    expect(words()).toContain("Someone edited while you were writing");
    expect(words()).toContain("Só às sextas.");
    return drawn;
  }

  test("changed meanwhile, mine is kept over it", async () => {
    const { state } = await both();
    await press("Keep mine");
    expect(saves(state).at(-1)?.[2]).toEqual({ body: "# Deploy\n\nTodos os dias.", baseVersion: 2 });
    expect(phone.back).toBe(1);
  });

  test("changed again while one chooses: what it says by then is shown, and nothing is lost", async () => {
    const { state, api } = await both();
    await api.wiki.update(ORG_ID, "deploy", { body: "# Deploy\n\nSó aos sábados.", baseVersion: 2 });
    await press("Keep mine");
    expect(phone.back).toBe(0);
    expect(words()).toContain("Só aos sábados.");
    await press("Keep mine");
    expect(saves(state).at(-1)?.[2].baseVersion).toBe(3);
    expect(phone.back).toBe(1);
  });

  test("changed meanwhile, the saved one is kept: mine is dropped, with nothing asked again", async () => {
    const { state } = await both();
    const before = saves(state).length;
    await press("Keep the saved one");
    expect(saves(state)).toHaveLength(before);
    expect(on().queryByRole("alertdialog")).toBeNull();
    expect(phone.back).toBe(1);
  });

  test("how it will read is a look at it: back returns to the writing, with the words still there", async () => {
    await deploy();
    await type(TEXT, "**Todos** os dias.");
    await press("View");
    expect(words()).toContain("not saved yet");
    expect(words()).toContain("Todos os dias.");
    pressBack();
    await settle();
    expect(phone.back).toBe(0);
    expect(field(TEXT).value).toBe("**Todos** os dias.");
  });
});

describe("a new page", () => {
  test("a name the server refuses is asked for again there, with nothing written lost", async () => {
    const { state } = await show(<WikiWriteScreen title="Folgas" folder="Processos" />, {
      server: (api) => {
        const { create } = api.wiki;
        api.wiki.create = async (orgId, input) => {
          if (input.title === "Folgas") throw new ApiError(409, "slug_taken", "");
          return create(orgId, input);
        };
      },
    });
    await type(TEXT, "Avise com um mês.");
    await press("Save");
    await type("Title", "Folgas do time");
    await press("Save");
    expect(asked(state, "wiki.create").at(-1)?.[1]).toMatchObject({
      title: "Folgas do time",
      folder: "Processos",
      body: "Avise com um mês.",
    });
    expect(JSON.stringify(phone.opened.at(-1))).toContain("/wiki/folgas-do-time");
  });

  test("its sheet leads to a page that has that title already, and lets no broken title go on", async () => {
    await show(<WikiNewSheet />);
    expect(controls()).toContain("Create and write (off)");
    await type("Title", "Folgas #1");
    expect(words()).toContain("A title can't have");
    expect(controls()).toContain("Create and write (off)");
    await type("Title", "glossário");
    await press("Open the page");
    expect(phone.opened.at(-1)).toBe("/wiki/glossario");
  });

  test("what its sheet was told goes on to the writing: its folder and who will see it", async () => {
    const { state } = await show(<WikiNewSheet />);
    await type("Title", "Folgas");
    await press(/^The page's folder/);
    await press("Processos");
    await press(/^Who sees it/);
    await press("Only me");
    await press("Back");
    await press("Create and write");
    expect(phone.opened.at(-1)).toEqual({
      pathname: "/wiki-write",
      params: { title: "Folgas", folder: "Processos", who: state.me?.user.id },
    });
    expect(asked(state, "wiki.create")).toEqual([]);
  });
});
