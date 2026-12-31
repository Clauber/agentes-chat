import { afterEach, expect, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import { ApiError, type WikiGitConflictDetail, type WikiGitSync } from "@agenteschat/client";
import { act, cleanup, fireEvent, waitFor, within } from "@testing-library/react";
import { ATLAS_ID, createFakeApi, type FakeState, meWithRole, ORG_ID, seedState } from "./fake-api";
import { renderApp, screen, settle } from "./render";

afterEach(() => cleanup());
const click = async (element: Element) => {
  await act(async () => fireEvent.click(element));
  await settle(4);
};
const enter = async (element: HTMLElement) => {
  element.focus();
  await act(async () => {
    fireEvent.keyDown(element, { key: "Enter" });
    fireEvent.keyUp(element, { key: "Enter" });
  });
  await settle(4);
};
const type = (element: Element, value: string) => act(async () => fireEvent.change(element, { target: { value } }));
const dialog = () => within(screen().getByRole("dialog"));
const page = () => within(screen().getByRole("main"));
const button = (name: string | RegExp) => dialog().getByRole("button", { name });
const off = (element: HTMLElement) => element.hasAttribute("disabled");
const menuItem = (name: string) => within(screen().getByRole("menu")).getByRole("menuitem", { name });
const foot = () => within(screen().getByRole("complementary", { name: "Navegação da wiki" }));
/** The setup, from the row at the foot of the wiki's list. */
const open = async () => {
  await click(foot().getByRole("button", { name: "Conectar ao Git" }));
  await settle(5);
};
const seeChanges = async () => {
  await click(button("Ver prévia"));
  await settle(4);
};
const account = {
  login: "acme",
  host: "github",
  type: "Organization",
  repositories: ["handbook", "engineering"].map((name) => ({
    name,
    owner: "acme",
    fullName: `acme/${name}`,
    private: true,
    updatedAt: null,
  })),
};
const configured: WikiGitSync = {
  id: "sync",
  folder: "",
  limited: false,
  sharesLimited: false,
  connectionId: "conn-gh",
  host: "github",
  repoPath: "acme/handbook",
  url: "https://github.com/acme/handbook",
  branch: "main",
  directory: "wiki",
  intervalMinutes: 5,
  enabled: true,
  running: false,
  lastError: null,
  failingSince: null,
  lastCommit: "abcdef123",
  lastSyncedAt: "2026-10-14T13:41:00Z",
  nextSyncAt: null,
  pendingCount: 0,
  pending: [],
  conflicts: [],
};
const processes: WikiGitSync = { ...configured, id: "processes", folder: "Processos", repoPath: "acme/engineering" };
const conflict: WikiGitConflictDetail = {
  id: "conflict",
  pageId: "guide",
  path: "guide.md",
  title: "Guia",
  kind: "content",
  at: "2026-10-14T13:43:00Z",
  wikiBy: { type: "agent", id: ATLAS_ID, at: "2026-10-14T12:43:00Z" },
  gitBy: { name: "Rita Prado", at: "2026-10-14T13:03:00Z" },
  revision: "b".repeat(64),
  wikiBody: "From the wiki",
  gitBody: "Written in Git",
  baseBody: "Base",
};
async function setup({
  syncs,
  editor,
  gitServer,
  appAlone,
  ...seed
}: Partial<FakeState> & {
  syncs?: WikiGitSync[];
  /** Edits the wiki and doesn't manage connectors. */
  editor?: boolean;
  gitServer?: boolean;
  appAlone?: boolean;
} = {}) {
  const state = seedState({
    gitSyncs: syncs,
    gitConflict: conflict,
    githubRepos: { connected: true, truncated: false, accounts: [account] },
    ...seed,
  });
  const github = state.connections.find((c) => c.connector === "github");
  if (appAlone && github) github.authType = "github_app";
  if (gitServer) {
    state.connections.push({
      id: "conn-git",
      connector: "git",
      label: "Git",
      accountLabel: "acme",
      serverUrl: "https://git.example.com",
      authType: "api_key",
      revokedAt: null,
      createdAt: "2026-10-01T00:00:00Z",
      tokenExpiresAt: null,
    });
  }
  if (editor) meWithRole(state, ["edit_wiki"]);
  const api = createFakeApi(state);
  await renderApp(`/org/${ORG_ID}/wiki${syncs && !editor ? "?view=git" : ""}`, { api });
  await settle(6);
  return { state, api, calls: (method: string) => state.calls.filter((row) => row.method === `wiki.${method}`) };
}
const pick = async (field: string, name: string | RegExp) => {
  await click(dialog().getByRole("combobox", { name: field }));
  await click(screen().getByRole("option", { name }));
  await settle(4);
};
const optionsOf = async (field: string, search: string, typed?: string) => {
  await click(dialog().getByRole("combobox", { name: field }));
  if (typed !== undefined) await type(screen().getByRole("combobox", { name: search }), typed);
  return screen()
    .getAllByRole("option")
    .map((option) => option.textContent);
};
const FOLDER = "Pasta no repositório";
const SEARCH_BRANCH = "Buscar ou criar branch";

test("nothing goes to the repository before the person saw what would, and then said to connect", async () => {
  const some = (count: number, path: string) => ({ count, some: [{ path, title: path }] });
  const { calls } = await setup({
    gitPreview: {
      sent: some(36, "processos/deploy.md"),
      received: some(11, "guias/primeiro-dia.md"),
      differ: { count: 0, some: [] },
      kept: { count: 0, some: [] },
      leaves: null,
      limited: false,
    },
  });
  await open();
  expect(off(button("Ver prévia"))).toBe(true);
  await pick("Repositório", "acme/handbook");
  await seeChanges();
  expect(dialog().getByText("Enviar ao repositório")).toBeTruthy();
  expect(dialog().getByText("36 páginas")).toBeTruthy();
  expect(dialog().getByText("11 arquivos")).toBeTruthy();
  expect(calls("configureGitSync")).toHaveLength(0);
  await click(button("Conectar"));
  await settle(5);
  expect(calls("configureGitSync").map(({ args }) => args)).toEqual([
    [
      ORG_ID,
      {
        connectionId: "conn-gh",
        repoPath: "acme/handbook",
        branch: "main",
        directory: "wiki",
        folder: "",
        intervalMinutes: 5,
        enabled: true,
      },
    ],
  ]);
  expect(calls("runGitSync")).toHaveLength(1);
  expect(screen().queryByRole("dialog")).toBeNull();
  expect(page().getByRole("button", { name: "Sincronizar agora" })).toBeTruthy();
}, 20_000);

test("the branch and the folder are picked from what the repository has, and the folders follow the branch", async () => {
  const { calls } = await setup({
    gitBranches: {
      trunk: [{ path: ".", notes: 0 }],
      old: [{ path: ".", notes: 0 }],
      "docs/next": [
        { path: ".", notes: 2 },
        { path: "assets", notes: 0 },
        { path: "docs", notes: 1 },
      ],
    },
  });
  await open();
  await pick("Repositório", "acme/handbook");
  expect(calls("gitBranches")).toHaveLength(1);
  expect(await optionsOf("Branch", SEARCH_BRANCH)).toEqual(["trunk", "docs/next", "old"]);
  await click(screen().getByRole("option", { name: "docs/next" }));
  await settle(4);
  expect(await optionsOf(FOLDER, "Buscar ou criar pasta")).toEqual([
    "Raiz do repositório2 arquivos Markdown",
    "assetsSem arquivos Markdown",
    "docs1 arquivo Markdown",
    "wikiNova, criada na primeira sincronização",
  ]);
  await click(screen().getByRole("option", { name: /^docs/ }));
  await seeChanges();
  const target = calls("previewGitSync")[0]?.args[1] as object;
  expect(target).toMatchObject({ branch: "docs/next", directory: "docs" });
  await click(button("Conectar"));
  const input = calls("configureGitSync")[0]?.args[1] as object;
  expect(input).toMatchObject({ branch: "docs/next", directory: "docs" });
  expect(input).not.toHaveProperty("createBranch");
}, 20_000);

test("a branch the repository doesn't have is created only by choosing to, and says where it starts", async () => {
  const { calls } = await setup();
  await open();
  await pick("Repositório", "acme/handbook");
  expect(await optionsOf("Branch", SEARCH_BRANCH, "MAIN")).toEqual(["main"]);
  await click(screen().getByRole("option", { name: "main" }));
  expect(await optionsOf("Branch", SEARCH_BRANCH, "wiki")).toEqual(["Criar a branch wiki"]);
  await click(screen().getByRole("option", { name: "Criar a branch wiki" }));
  expect(dialog().getByText(/ainda não tem a branch wiki\. Ela será criada a partir de main/)).toBeTruthy();
  await seeChanges();
  await click(button("Conectar"));
  expect(calls("configureGitSync")[0]?.args[1]).toMatchObject({ branch: "wiki", createBranch: true });
}, 20_000);

test("a repository that doesn't open says so in its field and goes no further", async () => {
  const { api } = await setup();
  api.wiki.gitBranches = async () => {
    throw new ApiError(400, "wiki.git_repository_unavailable", "Out of reach");
  };
  await open();
  await pick("Repositório", "acme/handbook");
  expect(dialog().getByText(/Não foi possível abrir este repositório/)).toBeTruthy();
  expect(off(button("Ver prévia"))).toBe(true);
}, 20_000);

test("GitHub through the app alone: the setup says why a repository is missing, for GitHub's account only", async () => {
  await setup({ gitServer: true, appAlone: true });
  await open();
  const connect = () => dialog().queryByRole("button", { name: "Conectar uma conta do GitHub" });
  const selectAccount = async (name: string) => {
    await enter(dialog().getByRole("combobox", { name: "Conta Git" }));
    await click(screen().getByRole("option", { name }));
  };
  await selectAccount("GitHub · acme");
  expect(connect()).toBeTruthy();
  await selectAccount("Git · acme");
  expect(connect()).toBeNull();
}, 20_000);

test("another Git account forgets the repository picked, and a typed path waits for the repository to answer", async () => {
  const { calls } = await setup({ gitServer: true });
  await open();
  const next = () => button("Ver prévia");
  const selectAccount = async (name: string) => {
    await enter(dialog().getByRole("combobox", { name: "Conta Git" }));
    await click(screen().getByRole("option", { name }));
  };
  expect(off(dialog().getByRole("textbox", { name: "Repositório" }))).toBe(true);
  await selectAccount("GitHub · acme");
  await pick("Repositório", "acme/handbook");
  expect(off(next())).toBe(false);
  await selectAccount("Git · acme");
  expect(off(next())).toBe(true);
  const path = dialog().getByRole("textbox", { name: "Repositório" }) as HTMLInputElement;
  expect(path.value).toBe("");
  await type(path, "docs/team.git");
  expect(off(next())).toBe(true);
  await waitFor(() => expect(off(next())).toBe(false), { timeout: 3000 });
  await enter(dialog().getByRole("combobox", { name: "Frequência" }));
  await click(screen().getByRole("option", { name: "Somente manual" }));
  expect(calls("gitBranches").at(-1)?.args[1]).toEqual({ connectionId: "conn-git", repoPath: "docs/team.git" });
  await seeChanges();
  await click(button("Conectar"));
  expect(calls("configureGitSync")[0]?.args[1]).toMatchObject({
    connectionId: "conn-git",
    repoPath: "docs/team.git",
    enabled: false,
  });
}, 20_000);

test("a second folder goes to a repository of its own, and one that already goes can't be picked again", async () => {
  const { calls } = await setup({
    syncs: [configured],
    wikiFolders: [{ folder: "Marketing", made: true, access: null }],
  });
  await enter(page().getByRole("button", { name: "Mais ações da sincronização" }));
  await click(menuItem("Conectar outra pasta"));
  expect(await optionsOf("Pasta da wiki", "Buscar pasta")).toEqual([
    "Wiki inteiraConectada a acme/handbook",
    "Marketing",
    "Processos",
  ]);
  expect(
    screen()
      .getByRole("option", { name: /Wiki inteira/ })
      .getAttribute("aria-disabled"),
  ).toBe("true");
  await click(screen().getByRole("option", { name: "Marketing" }));
  await pick("Repositório", "acme/engineering");
  await seeChanges();
  await click(button("Conectar"));
  await settle(5);
  expect(calls("configureGitSync")[0]?.args[1]).toMatchObject({ folder: "Marketing", repoPath: "acme/engineering" });
  // Both are listed now, and each opens its own page.
  await click(page().getByRole("link", { name: /Wiki inteira/ }));
  await click(page().getByRole("button", { name: "Sincronizar agora" }));
  expect(calls("runGitSync").at(-1)?.args).toEqual([ORG_ID, "sync"]);
}, 20_000);

test("a folder only part of the team sees goes after a warning, and the server is told that the person agreed", async () => {
  const none = { count: 0, some: [] };
  const limited: WikiGitSync = { ...processes, limited: true };
  const { calls } = await setup({
    syncs: [limited],
    gitPreview: { sent: none, received: none, differ: none, kept: none, leaves: null, limited: true },
  });
  expect(page().getByText("O acesso a Processos agora é restrito.")).toBeTruthy();
  await click(page().getByRole("button", { name: "Ver prévia" }));
  await settle(4);
  expect(
    dialog().getByText(
      "Processos tem acesso restrito aqui. Quem tem acesso a acme/engineering vai poder ler estas páginas.",
    ),
  ).toBeTruthy();
  expect(calls("configureGitSync")).toHaveLength(0);
  await click(button("Enviar"));
  await settle(4);
  expect(calls("configureGitSync")[0]?.args[1]).toMatchObject({ folder: "Processos", shareLimited: true });
  expect(page().queryByText("O acesso a Processos agora é restrito.")).toBeNull();
}, 20_000);

test("another branch is a question first: closing it leaves the sync where it was", async () => {
  const { calls } = await setup({
    syncs: [configured],
    gitBranches: { main: [{ path: "wiki", notes: 1 }], next: [{ path: "wiki", notes: 1 }] },
  });
  const choose = async () => {
    await click(page().getByRole("combobox", { name: "Branch" }));
    await click(screen().getByRole("option", { name: "next" }));
    await settle(4);
  };
  await choose();
  await click(button("Cancelar"));
  expect(calls("configureGitSync")).toHaveLength(0);
  expect(page().getByRole("combobox", { name: "Branch" }).textContent).toContain("main");
  await choose();
  await click(button("Trocar"));
  await settle(4);
  expect(calls("configureGitSync")[0]?.args[1]).toMatchObject({ branch: "next", directory: "wiki", folder: "" });
}, 20_000);

test("the page explains a failure, the foot of the list says it stopped, and a run that works clears both", async () => {
  await setup({ syncs: [{ ...configured, lastError: "wiki.git_push_failed" }] });
  expect(page().getByText(/O Git recusou o envio/)).toBeTruthy();
  expect(foot().getByText(/Sincronização parada/)).toBeTruthy();
  await click(page().getByRole("button", { name: "Sincronizar agora" }));
  await settle(4);
  expect(page().queryByText(/O Git recusou o envio/)).toBeNull();
  expect(foot().queryByText(/Sincronização parada/)).toBeNull();
}, 20_000);

test("disconnecting asks first and leaves the other folders connected", async () => {
  const { calls } = await setup({ syncs: [configured, processes] });
  await click(page().getByRole("link", { name: /acme\/engineering/ }));
  const disconnect = async () => {
    await enter(page().getByRole("button", { name: "Mais ações da sincronização" }));
    await click(menuItem("Desconectar"));
  };
  await disconnect();
  await click(button("Cancelar"));
  expect(calls("removeGitSync")).toHaveLength(0);
  await disconnect();
  await click(button("Desconectar"));
  await settle(4);
  expect(calls("removeGitSync")[0]?.args).toEqual([ORG_ID, "processes"]);
  expect(page().getByText("acme/handbook")).toBeTruthy();
}, 20_000);

test("joining the two versions by hand keeps what was written until it is discarded, and sends the reviewed revision", async () => {
  const { calls } = await setup({ syncs: [{ ...configured, conflicts: [conflict] }] });
  await click(page().getByRole("button", { name: "Comparar Guia" }));
  await settle(4);
  expect(within(dialog().getByRole("region", { name: "Na wiki" })).getByText("From the wiki")).toBeTruthy();
  expect(within(dialog().getByRole("region", { name: "No GitHub" })).getByText("Written in Git")).toBeTruthy();
  await click(button("Combinar versões"));
  const edit = () => dialog().getByRole("textbox", { name: "Texto final em Markdown" }) as HTMLTextAreaElement;
  await type(edit(), "Combined Markdown");
  await click(button("Voltar"));
  await click(button("Continuar editando"));
  expect(edit().value).toBe("Combined Markdown");
  await click(button("Salvar"));
  await settle(4);
  expect(calls("resolveGitConflict")[0]?.args).toEqual([
    ORG_ID,
    "conflict",
    { choice: "merge", body: "Combined Markdown", revision: conflict.revision },
  ]);
  expect(calls("runGitSync")).toHaveLength(1);
  expect(page().queryByRole("button", { name: "Comparar Guia" })).toBeNull();
}, 20_000);

test("a deletion that came after never inherits the choice to keep the repository's version", async () => {
  const { api, calls } = await setup({ syncs: [{ ...configured, conflicts: [conflict] }] });
  await click(page().getByRole("button", { name: "Comparar Guia" }));
  await settle(4);
  api.wiki.gitConflict = async () => ({ ...conflict, kind: "deleted", gitBody: "", revision: "d".repeat(64) });
  api.wiki.resolveGitConflict = async () => {
    throw new ApiError(409, "wiki.git_conflict_changed", "Review the latest version");
  };
  await click(button("Manter a versão do repositório"));
  await settle(5);
  expect(dialog().getByText("Este arquivo foi excluído do repositório.")).toBeTruthy();
  expect(button("Mover página para a lixeira")).toBeTruthy();
  expect(dialog().queryByRole("button", { name: "Manter a versão do repositório" })).toBeNull();
  expect(calls("runGitSync")).toHaveLength(0);
}, 20_000);

test("who edits the wiki and doesn't manage connectors sees no Git and asks the server for none", async () => {
  const { calls } = await setup({ syncs: [configured], editor: true });
  expect(foot().queryByText(/Conectar ao Git|acme\/handbook/)).toBeNull();
  await enter(screen().getByRole("button", { name: "Mais ações: Wiki" }));
  expect(menuItem("Importar")).toBeTruthy();
  expect(calls("gitSyncs")).toHaveLength(0);
}, 20_000);
