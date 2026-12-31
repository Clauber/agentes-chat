/** The wiki's access (ADR 0023): one button on the page and on the folder, one dialog behind it. */
import { afterEach, describe, expect, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import type { ApiClient } from "@agenteschat/client";
import { act, cleanup, fireEvent, within } from "@testing-library/react";
import {
  ADA_ID,
  ADMIN_ROLE_ID,
  ATLAS_ID,
  createFakeApi,
  type FakeState,
  meWithRole,
  ORG_ID,
  seedState,
} from "./fake-api";
import { renderApp, screen, settle } from "./render";

afterEach(() => cleanup());

const PEOPLE = "O que Todas as pessoas pode fazer";
const AGENTS = "O que Todos os agentes pode fazer";
const OPEN = { audience: null, agentIds: null, editors: null, agentEditorIds: null };
/** Only João, who edits, and Ada, who reads. */
const LIMITED = {
  audience: { roleIds: [], userIds: ["u-joao"] },
  agentIds: [ADA_ID],
  editors: null,
  agentEditorIds: [],
};

const click = (el: Element) => act(async () => fireEvent.click(el));

const go = async (path: string, { state = seedState(), before }: { state?: FakeState; before?: Before } = {}) => {
  const api = createFakeApi(state, { seed: true });
  await before?.(api);
  state.calls.length = 0;
  await renderApp(`/org/${ORG_ID}/${path}`, { api });
  await settle(8);
  const sent = (method: string) => state.calls.find((c) => c.method === method)?.args.slice(1);
  return { state, api, sent };
};
type Before = (api: ApiClient) => Promise<unknown>;

/** The button on what is open: what it says, and the dialog behind it. */
const button = () => screen().getByRole("button", { name: /^Acesso:/ });
const access = async () => {
  await click(button());
  await settle(4);
  return screen().getByRole("dialog");
};
/** The access of its own, not the one of what is over it. */
const ownAccess = async (label = "Definido nesta página") => {
  const dialog = await access();
  await click(within(dialog).getByRole("radio", { name: label }));
  return dialog;
};
const levels = (d: HTMLElement, who: string) => within(within(d).getByRole("radiogroup", { name: who }));
const choose = (d: HTMLElement, who: string, level: string) =>
  click(levels(d, who).getByRole("radio", { name: level }));
const chosen = (d: HTMLElement, who: string) => levels(d, who).getByRole("radio", { checked: true }).textContent;
const save = async (d: HTMLElement) => {
  await click(within(d).getByRole("button", { name: "Salvar" }));
  await settle(6);
};

/** Picks a row of a list with a search (its rows mount a moment after the key). */
const pick = async (d: HTMLElement, search: string, name: string) => {
  // The dialog hands focus back first: a list opened before that closes on it.
  await act(() => new Promise((r) => setTimeout(r, 30)));
  const trigger = within(d).getByRole("combobox", { name: search });
  trigger.focus();
  await act(async () => fireEvent.keyDown(trigger, { key: "Enter" }));
  for (let i = 0; i < 50; i++) {
    const row = [...document.querySelectorAll('[role="option"]')].find((o) => o.textContent?.startsWith(name));
    if (row) return click(row);
    await act(() => new Promise((r) => setTimeout(r, 10)));
  }
  throw new Error(`no ${name}`);
};
const SEARCH = "Dar acesso a um cargo, pessoa ou agente";
const give = (d: HTMLElement, name: string) => pick(d, SEARCH, name);

describe("a page's access", () => {
  test("only a role: everyone else out, and the button says how many open it", async () => {
    const { sent } = await go("wiki/deploy");
    expect(button().textContent).toBe("Todos editam");
    const dialog = await ownAccess();
    await choose(dialog, PEOPLE, "Sem acesso");
    await give(dialog, "Admin");
    await save(dialog);
    expect(sent("wiki.audience")).toEqual(["deploy", { ...OPEN, audience: { roleIds: [ADMIN_ROLE_ID], userIds: [] } }]);
    // Walter, the owner, João, the role's, and the two agents.
    expect(button().textContent).toBe("Restrita a 4");
  });

  test("everyone reads, one role edits, and no agent opens it", async () => {
    const { sent } = await go("wiki/deploy");
    const dialog = await ownAccess();
    await choose(dialog, PEOPLE, "Ver");
    await give(dialog, "Admin");
    // Everyone reads it already: a row that only reads would say nothing.
    expect(levels(dialog, "O que Admin pode fazer").getByRole("radio", { name: "Ver" })).toHaveProperty(
      "disabled",
      true,
    );
    await choose(dialog, AGENTS, "Sem acesso");
    await save(dialog);
    expect(sent("wiki.audience")).toEqual([
      "deploy",
      { ...OPEN, agentIds: [], editors: { roleIds: [ADMIN_ROLE_ID], userIds: [] } },
    ]);
  });

  test("everyone edits: there is nobody to add", async () => {
    await go("wiki/deploy");
    const dialog = await ownAccess();
    expect(within(dialog).queryByRole("combobox", { name: SEARCH })).toBeNull();
    await choose(dialog, PEOPLE, "Ver");
    expect(within(dialog).getByRole("combobox", { name: SEARCH })).toBeTruthy();
  });

  test("whoever lowers everyone keeps editing it", async () => {
    const state = seedState();
    meWithRole(state, ["edit_wiki", "manage_roles"]);
    const { sent } = await go("wiki/deploy", { state });
    const dialog = await ownAccess();
    await choose(dialog, PEOPLE, "Sem acesso");
    expect(chosen(dialog, "O que Walter pode fazer")).toBe("Editar");
    await save(dialog);
    expect(sent("wiki.audience")?.[1]).toMatchObject({ audience: { roleIds: [], userIds: ["u-walter"] } });
  });

  const limited: Before = (api) => api.wiki.setFolderAudience(ORG_ID, "Processos", LIMITED);

  test("like its folder: shown as it is, and changed in the folder", async () => {
    await go("wiki/deploy", { before: limited });
    const dialog = await access();
    expect(within(dialog).getByRole("radio", { name: "Igual à pasta Processos", checked: true })).toBeTruthy();
    expect(within(dialog).queryByRole("radiogroup", { name: PEOPLE })).toBeNull();
    expect(within(dialog).queryByRole("button", { name: "Salvar" })).toBeNull();
    await click(within(dialog).getByRole("button", { name: "Mudar na pasta Processos" }));
    await settle(4);
    const folder = screen().getByRole("dialog", { name: "Acesso à pasta Processos" });
    expect(chosen(folder, PEOPLE)).toBe("Sem acesso");
  });

  test("its own inside a limited folder: past the folder's is off, with the reason", async () => {
    await go("wiki/deploy", { before: limited });
    const dialog = await ownAccess();
    const edit = levels(dialog, PEOPLE).getByRole("radio", { name: "Editar" });
    expect(edit).toHaveProperty("disabled", true);
    expect(edit.closest("[title]")?.getAttribute("title")).toContain("Processos");
    // Ada only reads the folder: she can't edit a page of it.
    expect(levels(dialog, "O que Ada pode fazer").getByRole("radio", { name: "Editar" })).toHaveProperty(
      "disabled",
      true,
    );
  });

  test("back to its folder's access", async () => {
    const { sent } = await go("wiki/deploy", {
      before: async (api) => {
        await limited(api);
        await api.wiki.audience(ORG_ID, "deploy", { ...LIMITED, agentIds: [] });
      },
    });
    const dialog = await access();
    await click(within(dialog).getByRole("radio", { name: "Igual à pasta Processos" }));
    await save(dialog);
    expect(sent("wiki.audience")).toEqual(["deploy", { follow: true }]);
  });

  test("who only reads the wiki sees who opens it, and nothing to change", async () => {
    const state = seedState();
    const org = state.me?.organizations[0];
    if (org) Object.assign(org, { role: "member", permissions: [] });
    await go("wiki/deploy", { state, before: limited });
    const dialog = await access();
    expect(dialog.textContent).toContain("Igual à pasta Processos");
    expect(dialog.textContent).toContain("João");
    expect(within(dialog).queryAllByRole("radio")).toEqual([]);
    expect(within(dialog).queryByRole("button", { name: "Salvar" })).toBeNull();
  });

  test("who edits pages and manages no roles chooses only who sees it", async () => {
    const state = seedState();
    meWithRole(state, ["edit_wiki"]);
    await go("wiki/deploy", { state });
    await click(button());
    await settle(4);
    expect(screen().getByRole("dialog", { name: "Quem vê esta página" })).toBeTruthy();
  });
});

describe("a folder's access", () => {
  const folder = "wiki?folder=Processos";
  const own = "Definido nesta pasta";

  test("its writer keeps editing when all agents are lowered, until taken out", async () => {
    const { sent } = await go(folder);
    const dialog = await ownAccess(own);
    const ada = "O que Ada pode fazer";
    expect(within(dialog).queryByRole("radiogroup", { name: ada })).toBeNull();
    await choose(dialog, AGENTS, "Ver");
    expect(chosen(dialog, ada)).toBe("Editar");
    expect(dialog.textContent).toContain("Escreveu a maioria destas páginas");
    await click(within(dialog).getByRole("button", { name: "Remover Ada" }));
    await choose(dialog, AGENTS, "Editar");
    await choose(dialog, AGENTS, "Ver");
    expect(within(dialog).queryByRole("radiogroup", { name: ada })).toBeNull();
    await save(dialog);
    expect(sent("wiki.setFolderAudience")).toEqual(["Processos", { ...OPEN, agentEditorIds: [] }]);
  });

  test("another agent given access keeps its writer too", async () => {
    const { sent } = await go(folder);
    const dialog = await ownAccess(own);
    await choose(dialog, AGENTS, "Sem acesso");
    await give(dialog, "Atlas");
    await save(dialog);
    const [, given] = sent("wiki.setFolderAudience") as [string, typeof LIMITED];
    expect(new Set(given.agentIds)).toEqual(new Set([ADA_ID, ATLAS_ID]));
  });

  test("a writer you don't see listed is not added", async () => {
    const { sent } = await go(folder, {
      before: async (api) => {
        const writerAgentId = "00000000-0000-4000-8000-00000000dead";
        api.wiki.folderAudience = async () => ({ own: null, above: null, writerAgentId });
      },
    });
    const dialog = await ownAccess(own);
    await choose(dialog, AGENTS, "Ver");
    await save(dialog);
    expect(sent("wiki.setFolderAudience")?.[1]).toEqual({ ...OPEN, agentEditorIds: [] });
  });
});

/** The access of the two pages of Processos, picked in its list. */
const bothPages = async () => {
  for (const box of screen().getAllByRole("checkbox", { name: /^Selecionar/ })) await click(box);
  await click(screen().getByRole("button", { name: "Acesso" }));
  await settle(4);
  return screen().getByRole("dialog", { name: "Acesso a 2 páginas" });
};

test("the pages picked in a folder get one access", async () => {
  const { sent, api } = await go("wiki?folder=Processos");
  const dialog = await bothPages();
  await choose(dialog, AGENTS, "Sem acesso");
  await save(dialog);
  const ids = (await api.wiki.tree(ORG_ID)).filter((p) => p.folder === "Processos").map((p) => p.id);
  const [picked, given] = sent("wiki.setAudienceMany") ?? [];
  expect(new Set(picked as string[])).toEqual(new Set(ids));
  expect(given).toEqual({ ...OPEN, agentIds: [] });
});

test("pages with different accesses start with none chosen, so saving never opens a limited one", async () => {
  const { sent } = await go("wiki?folder=Processos", {
    before: (api) => api.wiki.audience(ORG_ID, "deploy", LIMITED),
  });
  const dialog = await bothPages();
  const saves = () => within(dialog).getByRole("button", { name: "Salvar" }) as HTMLButtonElement;
  expect(within(dialog).queryByRole("radio", { checked: true })).toBeNull();
  expect(saves().disabled).toBe(true);
  await click(within(dialog).getByRole("radio", { name: /^O mesmo para todas/ }));
  expect(saves().disabled).toBe(false);
  await choose(dialog, PEOPLE, "Ver");
  await save(dialog);
  expect(sent("wiki.setAudienceMany")?.[1]).toMatchObject({ audience: null, editors: expect.anything() });
});

test("moving a page says who opens it there, when that changes", async () => {
  await go("wiki/glossario", { before: (api) => api.wiki.setFolderAudience(ORG_ID, "Processos", LIMITED) });
  const more = screen().getByRole("button", { name: "Mais ações" });
  more.focus();
  await act(async () => fireEvent.keyDown(more, { key: "Enter" }));
  await act(() => new Promise((r) => setTimeout(r, 0)));
  await click(screen().getByRole("menuitem", { name: "Renomear ou mover" }));
  const dialog = screen().getByRole("dialog");
  expect(dialog.textContent).not.toContain("O acesso também muda");
  await pick(dialog, "Local", "Processos");
  // Walter, the owner, João and Ada.
  expect(dialog.textContent).toContain("O acesso também muda: Restrita a 3");
});
