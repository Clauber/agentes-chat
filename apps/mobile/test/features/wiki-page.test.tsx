import { afterEach, describe, expect, test } from "bun:test";
import { type ApiClient, ApiError, type WikiPage } from "@agenteschat/client";
import {
  ADA_ID,
  asked,
  controls,
  ENG_ID,
  meWithRole,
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

const { WikiPageScreen } = await import("../../src/features/wiki/WikiPageScreen");
const { WikiHistoryScreen } = await import("../../src/features/wiki/WikiHistory");
const { drafts } = await import("../../src/lib/drafts");

const asks: string[] = [];
afterEach(() => {
  for (const key of asks.splice(0)) drafts.set(key, "");
});

/** Me as a member who only reads the wiki. */
function reader() {
  const state = seedState();
  meWithRole(state, []);
  for (const role of state.roles ?? []) role.permissions = role.permissions.filter((key) => key !== "edit_wiki");
  return state;
}

/** The page as the server has it, changed. */
const having = (over: Partial<WikiPage>) => (api: ApiClient) => {
  const { get } = api.wiki;
  api.wiki.get = async (orgId, slug) => ({ ...(await get(orgId, slug)), ...over });
};

type Saved = [string, string, { body: string; baseVersion: number }][];

describe("a task of a page, ticked where it is read", () => {
  test("two in a row are saved one over the other, and none is lost", async () => {
    let answer = () => {};
    const { state } = await show(<WikiPageScreen slug="visao-geral" />, {
      server: (api) => {
        const { update } = api.wiki;
        const held = new Promise<void>((done) => {
          answer = done;
        });
        api.wiki.update = async (...args) => {
          await held;
          return update(...args);
        };
      },
    });
    await press("Produto");
    await press("Suporte");
    expect(pressable("Produto")?.getAttribute("aria-checked")).toBe("false");
    expect(pressable("Suporte")?.getAttribute("aria-checked")).toBe("true");
    answer();
    await settle();
    const saves = asked(state, "wiki.update") as Saved;
    expect(saves.map(([, , { baseVersion }]) => baseVersion)).toEqual([1, 2]);
    expect(saves.at(-1)?.[2].body).toContain("- [ ] Produto\n- [x] Suporte");
    expect(pressable("Suporte")?.getAttribute("aria-checked")).toBe("true");
  });

  test("one over a page somebody changed meanwhile isn't saved: what they wrote is shown, and why", async () => {
    const { api } = await show(<WikiPageScreen slug="visao-geral" />);
    await api.wiki.update(ORG_ID, "visao-geral", { body: "- [ ] Suporte\n- [ ] Vendas", baseVersion: 1 });
    await press("Suporte");
    expect(words()).toContain("The page changed and is up to date now.");
    expect(words()).toContain("Vendas");
    expect(pressable("Suporte")?.getAttribute("aria-checked")).toBe("false");
  });
});

test("who only reads a page changes nothing in it, and asks its agent about it", async () => {
  const { state } = await show(<WikiPageScreen slug="visao-geral" />, {
    state: reader(),
    server: having({ canEdit: false, updatedBy: { type: "agent", id: ADA_ID } }),
  });
  expect(words()).toContain("Read only");
  expect(controls()).not.toContain("Edit");
  expect(pressable("Suporte")).toBeNull();
  await press("Ask about this page");
  await type("Ask about this page", "Who looks after support?");
  await press("Send");
  const [post] = asked(state, "chat.post").slice(-1) as [string, string, { body: string }][];
  expect(JSON.stringify(post)).toContain("Visão geral");
  expect(JSON.stringify(post)).toContain("Who looks after support?");
});

test("where a page is mentioned leads there, and a link to a page nobody wrote offers to write it", async () => {
  await show(<WikiPageScreen slug="onboarding" />);
  await press(/^Atualizar o Onboarding/);
  expect(phone.opened.at(-1)).toBe("/issues/131");
  await press(/^#eng/);
  expect(JSON.stringify(phone.opened.at(-1))).toContain(ENG_ID);
  await press("Plano de férias");
  expect(phone.opened.at(-1)).toEqual({ pathname: "/wiki-new", params: { title: "Plano de férias" } });
});

test("a page that isn't there is made by who writes in the wiki, and only said to who reads it", async () => {
  await show(<WikiPageScreen slug="plano-de-ferias" />);
  await press("Create page");
  expect(phone.opened.at(-1)).toEqual({ pathname: "/wiki-new", params: { title: "Plano de ferias" } });
  await show(<WikiPageScreen slug="plano-de-ferias" />, { state: reader() });
  expect(words()).toContain("This page doesn't exist yet");
  expect(controls()).toEqual([]);
});

test("a page I may not see says so, with none of its words", async () => {
  await show(<WikiPageScreen slug="deploy" />, {
    server: (api) => {
      api.wiki.get = async () => {
        throw new ApiError(403, "wiki.no_access", "");
      };
    },
  });
  expect(words()).toContain("You don't have access to this page");
  expect(controls()).toEqual([]);
});

test("who sees a page is changed from its menu, and saved once", async () => {
  const { state } = await show(<WikiPageScreen slug="deploy" />);
  await press("More actions");
  await press("Who sees it");
  await press("Only me");
  await press("Save");
  const [[orgId, slug, access] = []] = asked(state, "wiki.audience") as [
    string,
    string,
    { audience: { userIds: string[] } },
  ][];
  expect([orgId, slug, access?.audience.userIds]).toEqual([ORG_ID, "deploy", [state.me?.user.id ?? ""]]);
  expect(asked(state, "wiki.audience")).toHaveLength(1);
  expect(controls().filter((name) => name.startsWith("Only me, "))).toHaveLength(1);
});

test("a version opens on what it changed", async () => {
  await show(<WikiHistoryScreen slug="deploy" />, {
    server: (api) => {
      const { history } = api.wiki;
      let made: Promise<unknown> | null = null;
      api.wiki.history = async (orgId, slug) => {
        made ??= api.wiki.update(orgId, "deploy", { body: "# Deploy\n\nTodos os dias.", baseVersion: 1 });
        await made;
        return history(orgId, slug);
      };
    },
  });
  await press(controls().find((name) => name.includes("Edited")) ?? "");
  expect(words()).toContain("Todos os dias.");
  expect(words()).toContain("Só de segunda a quinta.");
});

describe("a page another one replaced", () => {
  const body = "> [!replaced] Prazo de entrega\n> [[Deploy]] · 2026-10-12 · Ana Lima\n\nEntregamos em cinco dias.";

  test("sends to the one that holds, and who edits it may use it again", async () => {
    const { state } = await show(<WikiPageScreen slug="visao-geral" />, { server: having({ body }) });
    expect(words()).toContain("For Prazo de entrega, go by Deploy");
    expect(words()).toContain("Ana Lima confirmed it on");
    await press("Deploy");
    expect(phone.opened.at(-1)).toBe("/wiki/deploy");
    await press("Use it again");
    expect(asked(state, "wiki.replaced")).toEqual([[ORG_ID, "visao-geral", { by: null, part: "Prazo de entrega" }]]);
  });

  test("who only reads it is only sent to the other", async () => {
    await show(<WikiPageScreen slug="visao-geral" />, { state: reader(), server: having({ canEdit: false, body }) });
    expect(words()).toContain("go by Deploy");
    expect(pressable("Use it again")).toBeNull();
  });

  test("is marked from its menu, whole or in a part named by hand", async () => {
    const { state } = await show(<WikiPageScreen slug="visao-geral" />);
    await press("More actions");
    await press("Replace with another page");
    expect(pressable("Replace")).toBeNull();
    await press(/^Page that replaces it/);
    await press(/^Deploy/);
    await press(/^What it replaces/);
    await press("Name another part");
    await type("Name another part", "Prazo de entrega");
    await press("Continue");
    await press("Replace");
    expect(asked(state, "wiki.replaced")).toEqual([
      [ORG_ID, "visao-geral", { by: "deploy", part: "Prazo de entrega" }],
    ]);
  });
});
