import { afterEach, describe, expect, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import type { GitHubRepositories, Run } from "@agenteschat/client";
import {
  ALL_REPOS,
  applyPick,
  covers,
  mergeChoices,
  repoChoiceOf,
  repoExists,
  repoListOf,
  sameRepoChoice,
  toggleRepo,
  undoRepos,
} from "@agenteschat/client/lib/repos";
import { act, cleanup, fireEvent, within } from "@testing-library/react";
import { setNavigateAway } from "@/lib/navigate";
import { openMenu } from "./catalog";
import { ADA_ID, createFakeApi, ENG_ID, meWithRole, ORG_ID, seedState } from "./fake-api";
import { addAgentApp, renderApp, screen, settle } from "./render";

afterEach(() => cleanup());

const repo = (fullName: string, priv = true) => {
  const [owner = "", name = ""] = fullName.split("/");
  return { fullName, owner, name, private: priv, updatedAt: null };
};
const LISTING: GitHubRepositories = {
  connected: true,
  truncated: false,
  accounts: [
    {
      login: "acme",
      type: "Organization",
      repositories: [repo("acme/app"), repo("acme/api"), repo("acme/infra", false)],
    },
    { login: "walt", type: "User", repositories: [repo("walt/notes")] },
  ],
};

describe("the repositories rules", () => {
  test("all or some, in order; the order counts as a change", () => {
    expect(repoChoiceOf([])).toEqual(ALL_REPOS);
    expect(repoChoiceOf(["a/b"])).toEqual({ mode: "some", list: ["a/b"] });
    expect(repoListOf({ mode: "all", list: ["a/b"] })).toEqual([]);
    expect(sameRepoChoice({ mode: "some", list: ["a/b", "c/d"] }, { mode: "some", list: ["c/d", "a/b"] })).toBe(false);
    expect(sameRepoChoice({ mode: "all", list: ["x/y"] }, ALL_REPOS)).toBe(true);
  });

  test("a whole account takes its repositories' place; covers is case-insensitive", () => {
    expect(toggleRepo(["acme/app", "walt/notes"], "acme/*", true)).toEqual(["walt/notes", "acme/*"]);
    expect(toggleRepo(["acme/app"], "acme/app", false)).toEqual([]);
    expect(covers(["Acme/*"], "acme/infra")).toBe(true);
    expect(covers(["acme/app"], "acme/infra")).toBe(false);
  });

  test("Usar estes keeps the first first, keeps what no longer exists, adds at the end", () => {
    const exists = (e: string) => repoExists(LISTING, e);
    expect(exists("acme/legacy")).toBe(false);
    expect(exists("walt/*")).toBe(true);
    expect(repoExists(undefined, "x/y")).toBe(true);
    expect(applyPick(["acme/api", "acme/legacy"], { mode: "some", list: ["walt/notes", "acme/api"] }, exists)).toEqual({
      mode: "some",
      list: ["acme/api", "acme/legacy", "walt/notes"],
    });
    expect(applyPick(["acme/api", "walt/notes"], { mode: "some", list: ["walt/notes", "acme/*"] }, exists)).toEqual({
      mode: "some",
      list: ["walt/notes", "acme/*"],
    });
    expect(applyPick(["acme/api"], { mode: "all", list: ["acme/api"] }, exists)).toEqual(ALL_REPOS);
  });

  test("Desfazer puts back only what its own change did, over whatever was changed since", () => {
    const took = { before: ["a/1", "a/2", "a/3"], after: ["a/1", "a/3"] };
    expect(undoRepos(["a/1", "a/3"], took)).toEqual(["a/1", "a/2", "a/3"]);
    // Someone else took one off and gave another.
    expect(undoRepos(["a/3", "b/1"], took)).toEqual(["a/3", "b/1", "a/2"]);
    expect(undoRepos(["a/1", "a/2", "b/1"], { before: ["a/1"], after: ["a/1", "a/2"] })).toEqual(["a/1", "b/1"]);
    expect(undoRepos(["a/2", "a/1"], { before: ["a/1", "a/2"], after: ["a/2", "a/1"] })).toEqual(["a/1", "a/2"]);
  });
});

const click = async (el: Element) => {
  await act(async () => fireEvent.click(el));
  await settle(3);
};
const go = async (query: string, state = seedState()) => {
  const r = await renderApp(`/org/${ORG_ID}/agents/${ADA_ID}${query}`, { api: createFakeApi(state) });
  await settle(8);
  return { ...r, state };
};
const withRepos = (list: string[]) => {
  const state = seedState();
  state.githubRepos = structuredClone(LISTING);
  state.agentRepos = { [ADA_ID]: list };
  return state;
};
const saveBar = () => screen().queryByRole("region", { name: "Alterações não salvas" });

describe('"Pode fazer merge sem perguntar"', () => {
  test("it picks among what GitHub reaches and the agent may use", () => {
    expect(mergeChoices(LISTING, [])).toHaveLength(4);
    expect(mergeChoices(LISTING, ["acme/*"])).toEqual(["acme/app", "acme/api", "acme/infra"]);
    expect(mergeChoices(LISTING, ["acme/api"])).toEqual(["acme/api"]);
    expect(mergeChoices(undefined, [])).toEqual([]);
  });

  test("under GitHub: nothing chosen says so; the picker saves at once, outside the save bar", async () => {
    const { state } = await go("?tab=access", withRepos(["acme/app", "acme/api"]));
    const row = await addAgentApp("GitHub");
    expect(row.textContent).toContain("Pode fazer merge sem perguntar");
    expect(row.querySelectorAll(".agp-repos")[1]?.textContent).toContain("Nenhum repositórioEscolher");
    await click(within(row).getByRole("button", { name: "Escolher" }));
    const dialog = screen().getByRole("dialog", { name: "Onde Ada faz merge sem perguntar" });
    // Only what the agent uses.
    expect(within(dialog).queryByRole("checkbox", { name: /acme\/infra/ })).toBeNull();
    await click(within(dialog).getByRole("checkbox", { name: /acme\/api/ }));
    await click(within(dialog).getByRole("button", { name: "Salvar" }));
    expect(state.calls.filter((c) => c.method === "repositories.setMerge").map((c) => c.args[2])).toEqual([
      ["acme/api"],
    ]);
    expect(screen().queryByRole("dialog", { name: "Onde Ada faz merge sem perguntar" })).toBeNull();
    expect(row.textContent).toContain("acme/api");
    expect(row.textContent).toContain("entra na auditoria e deixa um recibo na conversa");
  });
});

describe("agent page: GitHub repositories", () => {
  test("GitHub through the app alone: the picker says why others are missing, and connects an account", async () => {
    const note = /^Do GitHub, só aparecem aqui os repositórios onde o app agentes\.chat está instalado/;
    const pick = async (authType: string, permissions?: string[]) => {
      cleanup();
      const state = withRepos(["acme/app"]);
      const [connection] = state.connections;
      if (!connection) throw new Error("no GitHub");
      connection.authType = authType as typeof connection.authType;
      if (permissions) meWithRole(state, permissions);
      await go("?tab=access", state);
      await click(within(await addAgentApp("GitHub")).getByRole("button", { name: "Mudar" }));
      return { state, dialog: screen().getByRole("dialog", { name: "Repositórios da Ada" }) };
    };
    expect(within((await pick("oauth")).dialog).queryByText(note)).toBeNull();
    const member = within((await pick("github_app", ["manage_agents"])).dialog);
    expect(member.getByText(note).textContent).toContain("peça a quem gerencia os apps");
    expect(member.queryByRole("button", { name: "Conectar uma conta do GitHub" })).toBeNull();
    const left: string[] = [];
    setNavigateAway((url) => left.push(url));
    const { state, dialog } = await pick("github_app");
    expect(within(dialog).getByText(note)).toBeTruthy();
    await click(within(dialog).getByRole("button", { name: "Conectar uma conta do GitHub" }));
    await settle(4);
    expect(state.calls.find((c) => c.method === "connectors.startOAuth")?.args.slice(0, 2)).toEqual([ORG_ID, "github"]);
    expect(left[0]).toStartWith("https://github.com/login/oauth/authorize");
  });

  test("under GitHub: the chips, Mudar opens the picker, Usar estes saves the list at once, Desfazer puts it back", async () => {
    const { state } = await go("?tab=access", withRepos(["acme/app"]));
    const row = await addAgentApp("GitHub");
    expect(row.textContent).toContain("Em quais repositórios");
    expect(row.textContent).toContain("acme/app");

    await click(within(row).getByRole("button", { name: "Mudar" }));
    const dialog = screen().getByRole("dialog", { name: "Repositórios da Ada" });
    expect(
      within(dialog)
        .getByRole("checkbox", { name: /acme\/app/ })
        .getAttribute("aria-checked"),
    ).toBe("true");
    await click(within(dialog).getByRole("checkbox", { name: /acme\/api/ }));
    await click(within(dialog).getByRole("button", { name: /^Usar \d+ repositórios?$/ }));
    expect(screen().queryByRole("dialog", { name: "Repositórios da Ada" })).toBeNull();
    // Where it starts is the pinned chip's tip, never a line of its own under the chips.
    expect(row.textContent).not.toContain("quando ninguém diz qual");
    expect(row.querySelector('[title="Começa por acme/app quando ninguém diz qual."]')?.textContent).toContain(
      "acme/app",
    );
    const sent = () => state.calls.filter((c) => c.method === "repositories.set").map((c) => c.args[2]);
    await settle(6);
    expect(sent()).toEqual([["acme/app", "acme/api"]]);
    await click(within(row).getByRole("button", { name: "Pronto" }));
    expect(saveBar()).toBeNull();
    // After the toast of the app just given, this one's.
    await click(screen().getAllByRole("button", { name: "Desfazer" }).at(-1) as HTMLElement);
    await settle(6);
    expect(sent().at(-1)).toEqual(["acme/app"]);
  });

  test("a chip's menu saves at once, and the last repository can't be removed there: none left would mean every one", async () => {
    const { state } = await go("?tab=access", withRepos(["acme/app", "acme/api"]));
    const row = await addAgentApp("GitHub");
    const chip = (name: string) => within(row).queryByRole("button", { name: new RegExp(`^${name}`) });
    const menu = await openMenu(chip("acme/app") as HTMLElement);
    await click(within(menu).getByRole("menuitem", { name: /^Remover|^Tirar/ }));
    await settle(6);
    expect(state.calls.filter((c) => c.method === "repositories.set").map((c) => c.args[2])).toEqual([["acme/api"]]);
    expect(row.textContent).toContain("acme/api");
    expect(chip("acme/api")).toBeNull();
  });

  test("the two lists' toasts each keep their Desfazer, which takes back its own change and nobody else's", async () => {
    const { state } = await go("?tab=access", withRepos(["acme/app", "acme/api", "walt/notes"]));
    const row = await addAgentApp("GitHub");
    const chip = within(row).getByRole("button", { name: /^walt\/notes/ });
    await click(within(await openMenu(chip)).getByRole("menuitem", { name: /^Tirar/ }));
    await settle(6);
    await click(within(row).getByRole("button", { name: "Escolher" }));
    const dialog = screen().getByRole("dialog", { name: "Onde Ada faz merge sem perguntar" });
    await click(within(dialog).getByRole("checkbox", { name: /acme\/api/ }));
    await click(within(dialog).getByRole("button", { name: "Salvar" }));
    await settle(6);
    const toastOf = (list: string) => screen().getByText(list).closest('[role="status"]') as HTMLElement;
    const undo = async (list: string) => {
      await click(within(toastOf(list)).getByRole("button", { name: "Desfazer" }));
      await settle(6);
    };
    // Another person changed both lists since.
    state.agentRepos = { [ADA_ID]: ["acme/api", "acme/infra"] };
    state.agentMergeRepos = { [ADA_ID]: ["acme/api", "acme/infra"] };
    await undo("Em quais repositórios: acme/app e acme/api");
    expect(state.agentRepos[ADA_ID]).toEqual(["acme/api", "acme/infra", "walt/notes"]);
    await undo("Pode fazer merge sem perguntar: acme/api");
    expect(state.agentMergeRepos[ADA_ID]).toEqual(["acme/infra"]);
  });

  test("a Desfazer whose list became every repository since says so and leaves it", async () => {
    const { state } = await go("?tab=access", withRepos(["acme/app", "acme/api"]));
    const row = await addAgentApp("GitHub");
    const chip = within(row).getByRole("button", { name: /^acme\/api/ });
    await click(within(await openMenu(chip)).getByRole("menuitem", { name: /^Tirar/ }));
    await settle(6);
    state.agentRepos = { [ADA_ID]: [] };
    const toast = screen().getByText("Em quais repositórios: acme/app").closest('[role="status"]') as HTMLElement;
    await click(within(toast).getByRole("button", { name: "Desfazer" }));
    await settle(6);
    expect(screen().getByRole("alert").textContent).toContain("mudou");
    expect(row.textContent).toContain("Todos os repositórios");
    expect(state.agentRepos[ADA_ID]).toEqual([]);
  });

  test("Só alguns with nothing chosen can't be saved; a repository that no longer exists says so", async () => {
    await go("?tab=access", withRepos(["acme/app", "acme/legacy"]));
    const row = await addAgentApp("GitHub");
    expect(row.textContent).toContain("acme/legacy não existe mais");
    await click(within(row).getByRole("button", { name: "Mudar" }));
    const dialog = screen().getByRole("dialog", { name: "Repositórios da Ada" });
    await click(within(dialog).getByRole("checkbox", { name: /acme\/app/ }));
    // Nothing that still exists is chosen: the dialog's button says so and can't be used.
    expect(within(dialog).getByRole("button", { name: "Escolha pelo menos um" }).hasAttribute("disabled")).toBe(true);
    await click(within(dialog).getByRole("button", { name: "Cancelar" }));
    // The one that no longer exists stays until someone removes it, and its menu says what may have happened to it.
    const gone = within(row).getByRole("button", { name: /^acme\/legacy não existe mais/ });
    expect((await openMenu(gone)).textContent).toContain("saiu do GitHub conectado");
  });

  test("a refused repository in Atividade: Liberar opens the picker with it checked", async () => {
    const state = withRepos(["acme/app"]);
    const run: Run = {
      id: "run-d",
      agentId: ADA_ID,
      channelId: ENG_ID,
      threadId: "m-1",
      trigger: "mention",
      status: "done",
      error: null,
      what: "atualiza as dependências do infra",
      turns: 1,
      inputTokens: 10,
      outputTokens: 1,
      createdAt: new Date().toISOString(),
      finishedAt: null,
      repo: "acme/app",
      deniedRepo: "acme/infra",
    };
    state.runs.push(run);
    await go("?tab=activity", state);
    const runs = screen().getByRole("region", { name: "Execuções" });
    expect(runs.textContent).toContain("acme/infra não está entre os repositórios da Ada.");
    await click(within(runs).getByRole("button", { name: "Liberar acme/infra" }));
    const dialog = screen().getByRole("dialog", { name: "Repositórios da Ada" });
    expect(
      within(dialog)
        .getByRole("checkbox", { name: /acme\/infra/ })
        .getAttribute("aria-checked"),
    ).toBe("true");
  });
});
