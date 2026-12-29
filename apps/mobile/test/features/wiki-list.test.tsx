import { afterEach, describe, expect, test } from "bun:test";
import type { ApiClient, WikiPageSummary } from "@agenteschat/client";
import { withRightHand } from "../../../web/test/fake-api";
import {
  ADA_ID,
  asked,
  controls,
  meWithRole,
  ORG_ID,
  phone,
  press,
  pressable,
  seedState,
  show,
  type,
  words,
} from "../render";

const { WikiScreen } = await import("../../src/features/wiki/WikiScreen");
const { WikiTrashScreen } = await import("../../src/features/wiki/WikiTrash");
const { drafts } = await import("../../src/lib/drafts");

afterEach(() => {
  for (const folder of ["", "Processos"]) drafts.set(`ask:wiki:${ORG_ID}/${folder}`, "");
});

type State = ReturnType<typeof seedState>;

/** Me as a member who writes in the wiki, or only reads it. */
function member({ writes }: { writes: boolean }): State {
  const state = seedState();
  meWithRole(state, []);
  if (!writes)
    for (const role of state.roles ?? []) role.permissions = role.permissions.filter((key) => key !== "edit_wiki");
  return state;
}

/** The seeded pages, one of them changed. */
const having = (title: string, over: Partial<WikiPageSummary>) => (api: ApiClient) => {
  const { tree } = api.wiki;
  api.wiki.tree = async (orgId) =>
    (await tree(orgId)).map((page) => (page.title === title ? { ...page, ...over } : page));
};

const idOf = async (api: ApiClient, title: string) =>
  (await api.wiki.tree(ORG_ID)).find((page) => page.title === title)?.id ?? "";

describe("the wiki's list", () => {
  test("a page opens from its row, and a folder from its name", async () => {
    await show(<WikiScreen />);
    await press(/^Glossário/);
    expect(phone.opened.at(-1)).toBe("/wiki/glossario");
    await press("Processos, 2 pages");
    expect(phone.opened.at(-1)).toEqual({ pathname: "/wiki", params: { folder: "Processos" } });
  });

  test("a held row offers what I may do to that page, and nothing the server would refuse", async () => {
    const offered = async (state: State, over: Partial<WikiPageSummary> = {}) => {
      await show(<WikiScreen />, { state, server: having("Deploy", over) });
      await press(/^Deploy/, { hold: 600 });
      return controls();
    };
    const link = ["Copy link"];
    const stands = ["Pin to the top", "Who sees it"];
    expect(await offered(member({ writes: false }))).toEqual(link);
    const writer = () => member({ writes: true });
    const all = [...link, "Select", "Rename or move", ...stands, "Move to trash"];
    expect(await offered(writer())).toEqual(all);
    expect(await offered(writer(), { locked: true })).toEqual([...link, "Select", ...stands]);
    const others = { editors: { roleIds: [], userIds: ["u-joao"] } };
    expect(await offered(writer(), others)).toEqual([...link, "Select"]);
    // Whoever runs the workspace edits every page.
    expect(await offered(seedState(), { ...others, locked: true })).toEqual(all);
  });

  test("a page moved to the trash comes back from what is said", async () => {
    const { state, api } = await show(<WikiScreen />);
    const id = await idOf(api, "Deploy");
    await press(/^Deploy/, { hold: 600 });
    await press("Move to trash");
    await press("Move to trash");
    expect(asked(state, "wiki.remove")).toEqual([[ORG_ID, "deploy"]]);
    expect(pressable(/^Deploy/)).toBeNull();
    await press("Undo");
    expect(asked(state, "wiki.restoreMany")).toEqual([[ORG_ID, [id]]]);
    expect(pressable(/^Deploy/)).not.toBeNull();
  });

  test("the ones picked go to the trash together, once how many they are is said", async () => {
    const { state, api } = await show(<WikiScreen />, { state: member({ writes: true }) });
    const ids = [await idOf(api, "Glossário"), await idOf(api, "Onboarding")];
    await press(/^Glossário/, { hold: 600 });
    await press("Select");
    await press(/^Onboarding/);
    expect(words()).toContain("2 selected");
    await press("Delete");
    await press("Cancel");
    expect(asked(state, "wiki.removeMany")).toEqual([]);
    await press("Delete");
    await press("Move 2 pages to trash");
    const [[, target] = []] = asked(state, "wiki.removeMany") as [string, { ids: string[] }][];
    expect(target?.ids.toSorted()).toEqual(ids.toSorted());
    expect(words()).toContain("2 pages moved to the trash.");
    expect(controls()).not.toContain("Stop selecting");
  });

  test("which agents read the ones picked is chosen once for all, and what couldn't change stays picked", async () => {
    const { state } = await show(<WikiScreen />, {
      server: (api) => {
        const { setAgents } = api.wiki;
        api.wiki.setAgents = async (orgId, ids, agentIds) => {
          const page = (await api.wiki.tree(orgId)).find((p) => p.title === "Deploy");
          await setAgents(orgId, ids, agentIds);
          return {
            changed: 3,
            failed: page ? [{ id: page.id, title: page.title, code: "wiki.audience_wider_than_folder" }] : [],
          };
        };
      },
    });
    await press("More options");
    await press("Select");
    expect(controls()).toContain("Agents (off)");
    await press("Select all");
    expect(words()).toContain("4 selected");
    await press("Agents");
    await press("Specific agents");
    await press(/^Ada/);
    await press("Back");
    await press("Save");
    const [[, ids, agentIds] = []] = asked(state, "wiki.setAgents") as [string, string[], string[]][];
    expect(ids).toHaveLength(4);
    expect(agentIds).toEqual([ADA_ID]);
    expect(words()).toContain("3 pages updated.");
    expect(words()).toContain("This folder is limited");
    expect(words()).toContain("1 selected");
    expect(pressable(/^Deploy/)?.getAttribute("aria-checked")).toBe("true");
  });

  test("a folder goes to the trash whole from inside it, and that leads back out of it", async () => {
    const { state } = await show(<WikiScreen folder="Processos" />);
    await press("More options");
    await press("Delete the folder Processos");
    expect(words()).toContain("They go to the wiki's trash for 30 days");
    await press("Move 2 pages to trash");
    expect(asked(state, "wiki.removeMany")).toEqual([[ORG_ID, { folder: "Processos" }]]);
    expect(phone.back).toBe(1);
    expect(words()).not.toContain("This folder has no pages any more.");
  });

  test("deleting a folder counts every page in it, whatever its search shows", async () => {
    await show(<WikiScreen folder="Processos" />);
    await press("Search");
    for (const found of ["Deploy", "zzz"]) {
      await type("Search", found);
      await press("More options");
      await press("Delete the folder Processos");
      expect(words()).toContain("Move 2 pages to trash");
      await press("Cancel");
    }
  });

  test("the right hand is asked where the answer is: in the wiki, or in the folder one is in", async () => {
    const sent = async (folder: string) => {
      const { state } = await show(<WikiScreen folder={folder} />, { state: withRightHand(seedState()) });
      await press("Ask the wiki");
      await type("Ask the wiki", "How long do we have to swap a cup?");
      await press("Send");
      return (asked(state, "chat.post").at(-1)?.at(-1) as { body?: string } | undefined)?.body;
    };
    expect(await sent("")).toBe("Check the wiki: How long do we have to swap a cup?");
    expect(await sent("Processos")).toBe("Check the wiki, in Processos: How long do we have to swap a cup?");
  });

  test("the search looks at every page, and says when nothing has those words", async () => {
    await show(<WikiScreen />, { state: withRightHand(seedState()) });
    await press("Search the wiki");
    await type("Search the wiki", "depl");
    expect(controls().filter((name) => /Deploy|Onboarding|Glossário|Visão/.test(name))).toHaveLength(1);
    await press(/^Deploy/);
    expect(phone.opened.at(-1)).toBe("/wiki/deploy");
    await type("Search the wiki", "zzz");
    expect(words()).toContain("zzz");
    expect(pressable(/^Deploy/)).toBeNull();
  });
});

describe("the wiki's trash", () => {
  /** The trash with two pages of the seed in it. */
  async function trash(state = seedState(), server?: (api: ApiClient) => void) {
    const drawn = await show(<WikiTrashScreen />, {
      state,
      server: (api) => {
        server?.(api);
        const { trash: read } = api.wiki;
        let filled: Promise<void> | null = null;
        api.wiki.trash = async (orgId) => {
          filled ??= api.wiki.remove(orgId, "deploy").then(() => api.wiki.remove(orgId, "glossario"));
          await filled;
          return read(orgId);
        };
      },
    });
    const pages = await drawn.api.wiki.trash(ORG_ID);
    const id = (title: string) => pages.find((page) => page.title === title)?.id ?? "";
    return { ...drawn, id };
  }

  test("a page picked is brought back, and one whose name was taken meanwhile stays picked with why", async () => {
    let taken = "";
    const { state, id } = await trash(seedState(), (api) => {
      const { restoreMany } = api.wiki;
      api.wiki.restoreMany = async (orgId, ids) => {
        const done = await restoreMany(
          orgId,
          ids.filter((one) => one !== taken),
        );
        const failed = taken ? [{ id: taken, title: "Glossário", code: "wiki.restore_slug_taken" }] : [];
        return { ...done, failed };
      };
    });
    taken = id("Glossário");
    await press(/^Deploy/);
    await press("Select all");
    await press("Restore");
    expect(asked(state, "wiki.restoreMany")).toEqual([[ORG_ID, [id("Deploy")]]]);
    expect(words()).toContain("1 page restored.");
    expect(words()).toContain("Another page has this name now.");
    expect(pressable(/^Deploy/)).toBeNull();
    expect(words()).toContain("1 selected");
  });

  test("a page is taken out for good only once that is said, and so is all of it", async () => {
    const { state, id } = await trash();
    await press(/^Deploy/);
    await press("Delete forever");
    expect(words()).toContain("This can't be undone.");
    await press("Cancel");
    expect(asked(state, "wiki.purge")).toEqual([]);
    await press("Delete forever");
    await press("Delete forever");
    expect(asked(state, "wiki.purge")).toEqual([[ORG_ID, [id("Deploy")]]]);
    await press("More options");
    await press("Empty trash");
    await press("Empty trash");
    expect(asked(state, "wiki.purge").at(-1)).toEqual([ORG_ID, undefined]);
    expect(words()).toContain("The trash is empty.");
  });

  test("who only reads the wiki sees what is there and can touch none of it", async () => {
    await trash(member({ writes: false }));
    expect(words()).toContain("Deploy");
    expect(controls()).toEqual([]);
  });
});
