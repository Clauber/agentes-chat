import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import { ApiError, type SkillAccess } from "@agenteschat/client";
import { activityText, toolActivity } from "@agenteschat/client/lib/activity";
import { act, cleanup, fireEvent, within } from "@testing-library/react";
import { createI18n } from "@/i18n";
import { setNavigateAway } from "@/lib/navigate";
import { connectorDialog, finishWho, toastAction, toasts } from "./catalog";
import {
  ADA_ID,
  ATLAS_ID,
  createFakeApi,
  fakeSkillChangesOf,
  LODI_ID,
  ORG_ID,
  seedState,
  withRightHand,
} from "./fake-api";
import { notification } from "./fakes/notifications";
import { type FakeSkillChanges, teamAccess } from "./fakes/skill-changes";
import { SEVERAL_SKILLS } from "./fakes/skills";
import { proceed, startAs } from "./new-agent-flow";
import { renderApp, screen, settle } from "./render";

afterEach(() => cleanup());

const click = (el: Element) => act(async () => fireEvent.click(el));
const type = (el: Element, value: string) => act(async () => fireEvent.change(el, { target: { value } }));
const key = async (el: Element, k: string) => {
  await act(async () => {
    fireEvent.keyDown(el, { key: k });
    fireEvent.keyUp(el, { key: k });
  });
  await act(() => new Promise((r) => setTimeout(r, 0)));
};
const pickTab = async (tab: HTMLElement) => {
  tab.focus();
  await key(tab, "Enter");
  await act(async () => fireEvent.mouseDown(tab));
};
/** Opens a menu (Radix: keyboard) from its trigger and gives the menu. */
const openMenu = async (trigger: HTMLElement) => {
  trigger.focus();
  await key(trigger, "Enter");
  await settle(2);
  return screen().getByRole("menu");
};
/** Picks `item` from the "…" (More actions) inside `where`. */
const fromMenu = async (where: HTMLElement, item: string) => {
  const menu = await openMenu(within(where).getAllByRole("button", { name: "Mais ações" })[0] as HTMLElement);
  await click(within(menu).getByRole("menuitem", { name: item }));
  await settle(6);
};
/** João, the other person here. */
const JOAO = "u-joao";
const calls = (state: ReturnType<typeof seedState>, method: string) =>
  state.calls.filter((c) => c.method === method).map((c) => c.args.slice(1));

/** Skills, the page of its own (`path`: its search, or a skill's id after a slash). */
const page = async (path = "", state = seedState(), api = createFakeApi(state)) => {
  const { router } = await renderApp(`/org/${ORG_ID}/skills${path}`, { api });
  await settle(8);
  return { state, api, router };
};
const skillsPage = () => document.querySelector(".sk-page") as HTMLElement;
const list = () => within(skillsPage()).getByRole("list", { name: "Skills" });
/** The list's lines, by the name each shows (a skill's, or its repository's). */
const shown = () =>
  [...list().querySelectorAll(":scope > .sk-row:not([data-in-group])")].map(
    (r) => r.querySelector(".sk-row__name > :first-child")?.textContent,
  );
const row = (name: string) => within(list()).getByRole("link", { name }).closest(".sk-row") as HTMLElement;
const views = () => within(skillsPage()).getByRole("radiogroup", { name: "Filtrar skills" });
const pickView = (name: RegExp) => click(within(views()).getByRole("radio", { name }));
/** A skill's page. */
const one = () => document.querySelector(".sk-one") as HTMLElement;
/** One of the lists beside its text, by its heading. */
const beside = (name: string) => within(one()).getByRole("region", { name });
const rowsOf = (name: string) =>
  within(beside(name))
    .getAllByRole("listitem")
    .map((li) => [".sk-side__name", ".sk-side__end"].map((x) => li.querySelector(x)?.textContent).join(" · "));
const text = () => one().querySelector(".sk-one__body") as HTMLElement;
const back = () => click(one().querySelector(".sk-one__top a") as HTMLElement);
const seeded = async () => {
  const state = seedState();
  const api = createFakeApi(state);
  const [review, weekly, care] = await api.skills.list(ORG_ID);
  if (!review || !weekly || !care) throw new Error("no skills");
  return { state, api, review, weekly, care };
};

describe("Skills, a page of its own", () => {
  test("the list: each skill with its line, the faces of who knows it and its uses this week, the most used first", async () => {
    const { router } = await page();
    expect(skillsPage().textContent).toContain("O que o time da Acme sabe fazer.");
    expect(shown()).toEqual(["Revisão de PR", "Atendimento", "Relatório semanal"]);
    const review = row("Revisão de PR");
    expect(review.textContent).toContain("Use quando pedirem para revisar um pull request.");
    expect(within(review).getByRole("img", { name: "Ada" })).toBeTruthy();
    expect(review.querySelector(".sk-num")?.textContent).toBe("12");
    expect(row("Atendimento").querySelector(".sk-num")?.textContent).toBe("3");
    // Nobody knows it and nobody used it: no faces, a dash.
    expect(within(row("Relatório semanal")).queryByRole("img")).toBeNull();
    expect(row("Relatório semanal").querySelector(".sk-num")?.textContent).toBe("—");
    // Two people in the workspace: their own skills get a view; none learned by an agent yet, so none for those.
    expect(
      within(views())
        .getAllByRole("radio")
        .map((tab) => tab.textContent),
    ).toEqual(["Todas3", "Minhas3"]);

    await click(within(list()).getByRole("link", { name: "Revisão de PR" }));
    await settle(6);
    expect(router.state.location.pathname).toMatch(new RegExp(`^/org/${ORG_ID}/skills/.+`));
    expect(one().querySelector("h1")?.textContent).toBe("Revisão de PR");
  });

  test("a repository's skills share a line that opens to them; Aprendidas and Minhas; the search folds accents", async () => {
    const { state, api, weekly } = await seeded();
    await api.skills.importPicked(ORG_ID, "https://github.com/acme/skills", ["skills/deploy", "skills/triage"]);
    await api.skills.update(ORG_ID, weekly.id, { origin: "agent", ownerAgentId: ADA_ID } as never);
    await api.skills.create(ORG_ID, {
      name: "meu-tom",
      description: "Ao escrever e-mails.",
      body: "# Tom",
      personal: true,
    });
    await page("", state, api);
    // Revisão de PR came from the same repository: the three in one line, where the most used of them stands.
    expect(shown()).toEqual(["acme/skills", "Atendimento", "meu-tom", "Relatório semanal"]);
    const repo = within(list()).getByRole("button", { name: "acme/skills" });
    const line = repo.closest(".sk-row") as HTMLElement;
    expect(line.textContent).toContain("3 skills");
    expect(line.textContent).toContain("Revisão de PR, deploy, triage");
    expect(within(line).getByRole("img", { name: "Ada" })).toBeTruthy();
    expect(repo.getAttribute("aria-expanded")).toBe("false");
    await click(repo);
    expect(repo.getAttribute("aria-expanded")).toBe("true");
    expect([...list().querySelectorAll(".sk-row[data-in-group] .sk-row__link")].map((a) => a.textContent)).toEqual([
      "Revisão de PR",
      "deploy",
      "triage",
    ]);

    await pickView(/^Aprendidas pelos agentes/);
    expect(shown()).toEqual(["Relatório semanal"]);
    expect(row("Relatório semanal").textContent).toContain("aprendida pela Ada");
    // Mine: the ones I answer for, and my own that nobody else sees.
    await api.skills.setAccess?.(ORG_ID, weekly.id, { responsibleUserId: JOAO });
    await pickView(/^Minhas/);
    await settle(4);
    expect(row("meu-tom").textContent).toContain("só sua");
    expect(row("Atendimento")).toBeTruthy();

    await pickView(/^Todas/);
    const search = within(skillsPage()).getByRole("searchbox", { name: "Buscar skill" });
    await type(search, "relatorio");
    expect(shown()).toEqual(["Relatório semanal"]);
    // While searching, a repository's skill stands on its own.
    await type(search, "triage");
    expect(shown()).toEqual(["triage"]);
    await type(search, "nada assim");
    expect(skillsPage().textContent).toContain("Nada encontrado com “nada assim”.");
  });

  test("who manages agents sees others' personal skills by name and person, with Remover only, gone with no toast", async () => {
    const { state, api } = await seeded();
    const joao = state.members.find((m) => m.userId !== state.me?.user.id);
    const theirs = await api.skills.create(ORG_ID, { name: "propostas", description: "De outra pessoa.", body: "# x" });
    // Someone else's personal skill, as the server lists it to an admin.
    await api.skills.update(ORG_ID, theirs.id, { ownerUserId: joao?.userId } as never);
    await page("", state, api);
    const theirsRow = within(list()).getByText("propostas").closest(".sk-row") as HTMLElement;
    expect(theirsRow.textContent).toContain(`Pessoal de ${joao?.name}`);
    // No page to open and nothing of what it says.
    expect(within(theirsRow).queryByRole("link")).toBeNull();
    expect(theirsRow.textContent).not.toContain("De outra pessoa.");
    const menu = await openMenu(within(theirsRow).getByRole("button", { name: "Mais ações" }));
    expect(
      within(menu)
        .getAllByRole("menuitem")
        .map((i) => i.textContent),
    ).toEqual(["Remover"]);
    await click(within(menu).getByRole("menuitem", { name: "Remover" }));
    const confirm = screen().getByRole("dialog", { name: "Remover propostas?" });
    // Only its person brings a personal skill back.
    expect(confirm.textContent).toContain("não dá para desfazer");
    await click(within(confirm).getByRole("button", { name: "Remover" }));
    await settle(4);
    expect(calls(state, "skills.remove")).toEqual([[theirs.id]]);
    // The row leaving is the answer: no toast repeats it.
    expect(within(list()).queryByText("propostas")).toBeNull();
    expect(screen().queryByText("propostas removida.")).toBeNull();
  });

  test("Agentes melhoram as skills sozinhos: the workspace's switch in the page's menu", async () => {
    const { state } = await page();
    const menu = await openMenu(within(skillsPage()).getByRole("button", { name: "Mais ações" }));
    const all = within(menu).getByRole("menuitemcheckbox", { name: /^Agentes melhoram as skills sozinhos/ });
    expect(all.getAttribute("aria-checked")).toBe("true");
    await click(all);
    await settle(4);
    expect(calls(state, "skills.saveSettings")).toEqual([[{ agentsImprove: false }]]);
  });

  test("Ensinar algo novo: in words, the right hand writes it, Ajustar changes it, then it is saved for who will know it", async () => {
    const seed = withRightHand(seedState());
    const api = createFakeApi(seed);
    const drafts = api.skills.draft as NonNullable<typeof api.skills.draft>;
    let writes = () => {};
    const written = new Promise<void>((done) => {
      writes = done;
    });
    api.skills.draft = async (...args) => {
      await written;
      return drafts(...args);
    };
    const { state, router } = await page("", seed, api);
    await click(within(skillsPage()).getByRole("button", { name: "Ensinar algo novo" }));
    const dialog = () => screen().getByRole("dialog", { name: "Ensinar algo novo" });
    const words = "Toda segunda, responder os pedidos de reembolso.";
    await type(within(dialog()).getByRole("textbox", { name: "O que o time precisa saber fazer?" }), words);
    const who = await openMenu(dialog().querySelector(".sk-who button") as HTMLElement);
    await click(within(who).getByRole("menuitemcheckbox", { name: "Ada" }));
    await key(who, "Escape");
    await settle(2);
    expect(dialog().querySelector(".sk-who")?.textContent).toContain("Ada");

    await click(within(dialog()).getByRole("button", { name: "Escrever a skill" }));
    await settle(2);
    // Whoever writes it, at work: their face right before their name.
    const writing = [...dialog().querySelectorAll('[role="status"]')].find((s) =>
      s.textContent?.includes("escrevendo"),
    );
    expect(writing?.querySelector(".ac-who > .ac-avatar")).toBeTruthy();
    writes();
    await settle(6);
    expect(calls(state, "skills.draft")).toEqual([[{ words, agentIds: [ADA_ID] }]]);
    // What it wrote, to read before saving, and the app it uses that Ada doesn't yet.
    expect(dialog().textContent).toContain("Escrevi assim. Confira antes de salvar.");
    expect(dialog().querySelector(".sk-teach__head h3")?.textContent).toBe("Reembolsos");
    expect(dialog().textContent).toContain("Confira se o pedido está dentro de 7 dias.");
    expect(dialog().textContent).toContain("Ada ainda não usa E-mail.");
    expect(within(dialog()).getByRole("link", { name: "Dar acesso" }).getAttribute("href")).toBe(
      `/org/${ORG_ID}/agents/${ADA_ID}?tab=access`,
    );

    await type(within(dialog()).getByRole("textbox", { name: "Ajustar" }), "Avise o financeiro no fim");
    await click(within(dialog()).getByRole("button", { name: "Ajustar" }));
    await settle(6);
    expect(calls(state, "skills.draft").at(-1)?.[0]).toMatchObject({
      words,
      draft: { name: "reembolsos" },
      change: "Avise o financeiro no fim",
    });
    expect(dialog().textContent).toContain("Avise o financeiro no fim");

    await click(within(dialog()).getByRole("button", { name: "Salvar e ensinar" }));
    await settle(8);
    expect(calls(state, "skills.saveDraft")[0]?.[0]).toMatchObject({
      name: "reembolsos",
      title: "Reembolsos",
      agentIds: [ADA_ID],
    });
    expect(screen().getByText("Reembolsos está pronta. Ada já sabe.")).toBeTruthy();
    // Its page opens: Ada knows it.
    expect(router.state.location.pathname).toMatch(new RegExp(`^/org/${ORG_ID}/skills/.+`));
    expect(one().querySelector("h1")?.textContent).toBe("Reembolsos");
    expect(rowsOf("Agentes")).toEqual(["Ada · Ainda não usou"]);
  });

  test("Ensinar algo novo with a password told in Ajustar: saving the draft asks first, named in it or not", async () => {
    const state = seedState();
    const api = createFakeApi(state);
    const draft = api.skills.draft;
    if (!draft) throw new Error("no draft");
    api.skills.draft = async (orgId, input) => {
      const made = await draft(orgId, input);
      return input.change ? { ...made, body: "# Reembolsos\n\n1. A senha da loja é pipa-azul-42." } : made;
    };
    await page("", state, api);
    await click(within(skillsPage()).getByRole("button", { name: "Ensinar algo novo" }));
    const dialog = () => screen().getByRole("dialog", { name: "Ensinar algo novo" });
    await type(
      within(dialog()).getByRole("textbox", { name: "O que o time precisa saber fazer?" }),
      "Responder reembolsos.",
    );
    await click(within(dialog()).getByRole("button", { name: "Escrever a skill" }));
    await settle(6);
    await type(within(dialog()).getByRole("textbox", { name: "Ajustar" }), "**Senha:** pipa-azul-42");
    await click(within(dialog()).getByRole("button", { name: "Ajustar" }));
    await settle(6);
    await click(within(dialog()).getByRole("button", { name: "Salvar" }));
    await settle(8);
    const guard = screen().getByRole("dialog", { name: "Isso parece uma chave ou senha" });
    expect(calls(state, "skills.saveDraft")).toEqual([]);
    await click(within(guard).getByRole("button", { name: "Tirar do texto" }));
    await settle(4);
    await click(within(dialog()).getByRole("button", { name: "Salvar" }));
    await settle(8);
    expect(calls(state, "skills.saveDraft")[0]?.[0]).toMatchObject({ body: "# Reembolsos\n\n1. A senha da loja é ." });
  });

  test("Ensinar algo novo with no AI in the workspace: says so, and Conectar uma IA opens Conectar uma IA", async () => {
    const state = seedState();
    const api = createFakeApi(state);
    api.skills.draft = async () => {
      throw new ApiError(
        400,
        "skill.draft_no_ai",
        "The workspace has no AI to write it: connect a plan or an API key.",
      );
    };
    await page("", state, api);
    await click(within(skillsPage()).getByRole("button", { name: "Ensinar algo novo" }));
    const dialog = () => screen().getByRole("dialog", { name: "Ensinar algo novo" });
    await type(
      within(dialog()).getByRole("textbox", { name: "O que o time precisa saber fazer?" }),
      "Responder reembolsos.",
    );
    await click(within(dialog()).getByRole("button", { name: "Escrever a skill" }));
    await settle(6);
    expect(within(dialog()).getByRole("alert").textContent).toContain(
      "O workspace ainda não tem uma IA para escrever a skill. Conecte um plano ou uma chave de API.",
    );
    await click(within(dialog()).getByRole("button", { name: "Conectar uma IA" }));
    await settle(8);
    expect(screen().getByRole("dialog", { name: "Conectar uma IA" })).toBeTruthy();
  });

  test("a member: their own skills, written for them; one of the team's they only suggest on", async () => {
    const state = seedState();
    if (state.me?.organizations[0]) state.me.organizations[0].role = "member";
    const api = createFakeApi(state);
    const [review] = await api.skills.list(ORG_ID);
    await page("", state, api);
    // The page's menu has the other ways in, and not the workspace's switch.
    const menu = await openMenu(within(skillsPage()).getByRole("button", { name: "Mais ações" }));
    expect(within(menu).queryByRole("menuitemcheckbox")).toBeNull();
    await key(menu, "Escape");
    await settle(2);
    await click(within(skillsPage()).getByRole("button", { name: "Ensinar algo novo" }));
    const dialog = () => screen().getByRole("dialog", { name: "Ensinar algo novo" });
    // Theirs alone: no "For whom".
    expect(within(dialog()).queryByRole("radiogroup", { name: "Para quem" })).toBeNull();
    await type(within(dialog()).getByRole("textbox", { name: "O que seus agentes precisam saber fazer?" }), "Meu tom.");
    await click(within(dialog()).getByRole("button", { name: "Escrever a skill" }));
    await settle(6);
    expect(calls(state, "skills.draft")[0]?.[0]).toMatchObject({ personal: true });
    await click(within(dialog()).getByRole("button", { name: "Salvar" }));
    await settle(8);
    expect(calls(state, "skills.saveDraft")[0]?.[0]).toMatchObject({ personal: true, agentIds: [] });
    expect(screen().getByText("Reembolsos está pronta. Ensine a um agente na página dela.")).toBeTruthy();
    // Theirs to change, and nobody else's to see.
    expect(within(one()).getByRole("button", { name: "Editar" })).toBeTruthy();
    expect(rowsOf("Acessos")).toEqual(["Você · Visível somente para você"]);
    expect(within(beside("Acessos")).queryByRole("button", { name: "Acessos" })).toBeNull();
    cleanup();

    await api.skills.update(ORG_ID, review?.id ?? "", { responsibleUserId: JOAO } as never);
    await page(`/${review?.id}`, state, api);
    expect(one().querySelector("h1")?.textContent).toBe("Revisão de PR");
    const its = await openMenu(within(one()).getByRole("button", { name: "Mais ações" }));
    expect(
      within(its)
        .getAllByRole("menuitem")
        .map((i) => i.textContent),
    ).toEqual(["Baixar .zip"]);
  });

  test("Skills' old address in Settings opens the page, at the skill, or with the link it was reading", async () => {
    const { state, api, review } = await seeded();
    const { router } = await renderApp(`/org/${ORG_ID}/settings/skills?skill=${review.id}`, { api });
    await settle(8);
    expect(router.state.location.pathname).toBe(`/org/${ORG_ID}/skills/${review.id}`);
    expect(one().querySelector("h1")?.textContent).toBe("Revisão de PR");
    cleanup();

    const folder = "https://github.com/acme/skills/tree/main/deploy";
    const back = await renderApp(`/org/${ORG_ID}/settings/skills?install=${encodeURIComponent(folder)}`, {
      api: createFakeApi(state),
    });
    await settle(8);
    expect(back.router.state.location.pathname).toBe(`/org/${ORG_ID}/skills`);
    const dialog = screen().getByRole("dialog", { name: "Trazer de um link do GitHub" });
    expect((within(dialog).getByRole("textbox", { name: "Link do GitHub" }) as HTMLInputElement).value).toBe(folder);
  });
});

/** Me as a member with no role, on a skill João answers for. */
const asMember = async (access: Partial<SkillAccess> = {}) => {
  const got = await seeded();
  if (got.state.me?.organizations[0]) got.state.me.organizations[0].role = "member";
  got.state.agents = got.state.agents.map((a) => ({ ...a }));
  await got.api.skills.update(ORG_ID, got.care.id, {
    responsibleUserId: JOAO,
    access: { ...teamAccess(), ...access },
  } as never);
  const changes = fakeSkillChangesOf.get(got.api);
  if (!changes) throw new Error("no changes fake");
  return { ...got, changes };
};
const joao = { type: "person", id: JOAO } as const;
/** The card over the text: a change, a version or an update from the link. */
const card = () => one().querySelector(".sk-card") as HTMLElement;
const editor = () => within(one()).getByRole("textbox", { name: "Texto" }) as HTMLTextAreaElement;
/** What stands marked in the text: put in, or taken out. */
const marks = (kind: "add" | "del", where: ParentNode = one()) =>
  [...where.querySelectorAll(`.ac-diff__block--${kind}`)].map((m) => m.textContent).join(" ");
const toast = toasts;
const press = async (name: string | RegExp, where: HTMLElement = one()) => {
  await click(within(where).getByRole("button", { name }));
  await settle(8);
};

describe("a skill's page", () => {
  test("its text and the files it uses, the agents that know it with their last times, who has access, its versions", async () => {
    const { state, api, review } = await seeded();
    await page(`/${review.id}`, state, api);
    expect(one().querySelector("h1")?.textContent).toBe("Revisão de PR");
    // Its text's first heading only said its name again, under the page's own title: it isn't shown twice.
    expect(within(text()).queryByRole("heading", { name: "Revisão de PR" })).toBeNull();
    expect(text().textContent).toContain("Leia o diff inteiro.");
    expect(text().querySelector("pre.code-card__code code")?.textContent).toBe("bun test");
    // Its files, scripts too for who manages it; one an older import only listed isn't one it uses.
    const files = [...one().querySelectorAll(".sk-files__one")].map((f) => f.textContent);
    expect(files).toEqual(["checklist.md", "scripts/lint.sh"]);

    expect(rowsOf("Agentes")).toEqual(["Ada · 12 usos na semana"]);
    const times = await openMenu(within(beside("Agentes")).getByRole("button", { name: /^Ada/ }));
    expect(times.textContent).toContain("“revisa o PR do login”");
    expect(times.textContent).toContain("Ada em #eng");
    // One in a conversation the reader isn't in says so, and opens nothing.
    const hidden = within(times).getByRole("menuitem", { name: /Numa conversa que você não vê/ });
    expect(hidden.getAttribute("aria-disabled")).toBe("true");
    await key(times, "Escape");

    expect(rowsOf("Acessos")).toEqual(["Você · Responsável", "Todos · Edita com aprovação"]);
    expect(rowsOf("Versões")[0]).toContain("em uso");
  });

  test("Remover names who loses it, and its notice brings it back", async () => {
    const { state, api, review } = await seeded();
    const { router } = await page(`/${review.id}`, state, api);
    await fromMenu(one(), "Remover");
    const confirm = screen().getByRole("dialog", { name: "Remover Revisão de PR?" });
    expect(confirm.textContent).toContain("Ada usa esta skill e deixa de ter acesso a ela.");
    expect(confirm.textContent).not.toContain("desfazer");
    await press("Remover", confirm);
    expect(calls(state, "skills.remove")).toEqual([[review.id]]);
    expect(router.state.location.pathname).toBe(`/org/${ORG_ID}/skills`);
    expect(shown()).toEqual(["Atendimento", "Relatório semanal"]);
    await click(screen().getByRole("button", { name: "Desfazer" }));
    await settle(8);
    expect(calls(state, "skills.restore")).toEqual([[review.id]]);
    expect(shown()).toContain("Revisão de PR");
  });

  test("one that isn't there says so; one that failed to load offers Tentar de novo, which brings it", async () => {
    const { state, api, review } = await seeded();
    const get = api.skills.get;
    api.skills.get = async () => {
      throw new ApiError(404, "not_found", "Skill not found");
    };
    await page(`/${review.id}`, state, api);
    expect(one().textContent).toContain("Esta skill não está aqui");
    expect(within(one()).queryByRole("button", { name: "Tentar de novo" })).toBeNull();
    cleanup();

    let offline = true;
    api.skills.get = (...args) => (offline ? Promise.reject(new Error("offline")) : get(...args));
    await page(`/${review.id}`, state, api);
    expect(one().textContent).not.toContain("Esta skill não está aqui");
    offline = false;
    await press("Tentar de novo");
    expect(one().querySelector("h1")?.textContent).toBe("Revisão de PR");
  });

  test("Agentes: who knows it, one call per agent changed, and whether new agents are born with it", async () => {
    const { state, api, review } = await seeded();
    await page(`/${review.id}`, state, api);
    await press("Agentes");
    const pick = screen().getByRole("dialog", { name: "Agentes" });
    await click(within(pick).getByRole("switch", { name: "Ada" }));
    await click(within(pick).getByRole("switch", { name: "Atlas" }));
    await click(within(pick).getByRole("switch", { name: "Agentes novos" }));
    await press("Salvar", pick);
    expect(calls(state, "skills.setForAgent")).toEqual([
      [ADA_ID, [{ skillId: review.id, enabled: false }]],
      [ATLAS_ID, [{ skillId: review.id, enabled: true }]],
    ]);
    expect(calls(state, "skills.update").at(-1)).toEqual([review.id, { defaultForNewAgents: true }]);
    expect(screen().queryByRole("dialog", { name: "Agentes" })).toBeNull();
    expect(rowsOf("Agentes")).toEqual(["Atlas · Ainda não usou"]);
  });

  test("who manages agents without being an administrator gives a team skill to every agent but the right hand", async () => {
    const lent = async (path: string) => {
      const state = withRightHand(seedState(), { canManage: true, canEdit: true, canWrite: false });
      const me = state.me?.organizations[0];
      if (me) Object.assign(me, { role: "member", permissions: ["read", "manage_agents"] });
      await page(path, state);
      return state;
    };
    const why = "Só admins mudam, porque Lodi segue isso com todo mundo";
    const state = await lent("");
    const menu = await openMenu(
      within(row("Relatório semanal")).getByRole("button", { name: "Mais ações de Relatório semanal" }),
    );
    await click(within(menu).getByRole("menuitem", { name: "Agentes" }));
    const pick = screen().getByRole("dialog", { name: "Agentes" });
    expect(within(pick).getByText(why)).toBeTruthy();
    expect(within(pick).getByRole("switch", { name: "Lodi" })).toHaveProperty("disabled", true);
    await click(within(pick).getByRole("switch", { name: "Todos os agentes" }));
    await click(within(pick).getByRole("button", { name: "Salvar" }));
    await settle(8);
    const given = calls(state, "skills.setForAgent").map(([agentId]) => agentId);
    expect(given.sort()).toEqual(state.agents.flatMap((a) => (a.id === LODI_ID ? [] : [a.id])).sort());
    expect(screen().queryByRole("dialog")).toBeNull();
    cleanup();
    await lent(`?for=${LODI_ID}`);
    expect(within(skillsPage()).getByText(why)).toBeTruthy();
    expect(within(list()).queryByRole("button", { name: "Ensinar" })).toBeNull();
  });

  test("a line's ⋯: its agents and its access over the list, Editar on its page", async () => {
    const { state, api, weekly } = await seeded();
    const { router } = await page("", state, api);
    const pick = async (item: string) => {
      const menu = await openMenu(
        within(row("Relatório semanal")).getByRole("button", { name: "Mais ações de Relatório semanal" }),
      );
      await click(within(menu).getByRole("menuitem", { name: item }));
      await settle(6);
    };
    await pick("Agentes");
    const agents = screen().getByRole("dialog", { name: "Agentes" });
    await click(within(agents).getByRole("switch", { name: "Ada" }));
    await press("Salvar", agents);
    expect(calls(state, "skills.setForAgent").at(-1)?.[0]).toBe(ADA_ID);
    await pick("Acessos");
    await press("Cancelar", screen().getByRole("dialog", { name: "Acessos de Relatório semanal" }));
    expect(router.state.location.pathname).toBe(`/org/${ORG_ID}/skills`);
    await pick("Editar");
    expect(router.state.location.pathname).toBe(`/org/${ORG_ID}/skills/${weekly.id}`);
    expect(editor().value).toContain("Relatório semanal");
  });
});

describe("editing a skill one answers for", () => {
  test("the text beside how it reads, what is new marked; Salvar is live at once, with Desfazer", async () => {
    const { state, api, care } = await seeded();
    await page(`/${care.id}`, state, api);
    await press("Editar");
    // Editing takes the page: the lists beside the text go while it is open.
    expect(within(one()).queryByRole("region", { name: "Versões" })).toBeNull();
    expect((within(one()).getByRole("button", { name: /^Salvar/ }) as HTMLButtonElement).disabled).toBe(true);
    await type(editor(), "# Atendimento\n\nSeja breve, cordial e **claro**.");
    const preview = one().querySelector(".sk-edit__page") as HTMLElement;
    expect(preview.querySelector("strong")?.textContent).toBe("claro");
    expect(marks("add", preview)).toContain("claro");
    await press(/^Salvar/);
    expect(calls(state, "skills.saveText")).toEqual([
      [
        care.id,
        {
          description: care.description,
          body: "# Atendimento\n\nSeja breve, cordial e **claro**.",
          version: care.version,
        },
      ],
    ]);
    expect(toast()).toEqual([expect.stringContaining(`Atendimento está na versão ${care.version + 1}.`)]);
    expect(text().textContent).toContain("claro");
    await toastAction("Desfazer");
    await settle(6);
    expect(calls(state, "skills.undoUpdate")).toEqual([[care.id]]);
    expect(text().textContent).not.toContain("claro");
  });

  test("leaving with something typed asks first; Descartar leaves the skill as it was", async () => {
    const { state, api, care } = await seeded();
    await page(`/${care.id}`, state, api);
    await press("Editar");
    await type(editor(), "# Atendimento\n\nOutro texto.");
    await press("Voltar");
    const leave = () => screen().getByRole("dialog", { name: "Alterações não salvas" });
    await press("Continuar editando", leave());
    expect(editor().value).toContain("Outro texto.");
    await press("Voltar");
    await press("Descartar", leave());
    expect(calls(state, "skills.saveText")).toEqual([]);
    expect(text().textContent).toContain("Seja breve e cordial.");
  });

  test("asked of the right hand in words: its text comes to read, and the words stay in the history unless typed over", async () => {
    const { state, api, care } = await seeded();
    await page(`/${care.id}`, state, api);
    const ask = async (words: string) => {
      await type(within(one()).getByRole("textbox", { name: /^Diga ao Lodi/ }), words);
      await press("Pedir");
    };
    await press("Editar");
    await ask("Termine com uma saudação");
    expect(editor().value).toContain("Termine com uma saudação");
    expect(one().textContent).toContain("O Lodi mudou. Leia antes de salvar.");
    // Nothing saved yet.
    expect(calls(state, "skills.saveText")).toEqual([]);
    // The next one is asked over the text as it is being written, not over the saved one.
    await ask("E assine como Suporte");
    expect(calls(state, "skills.propose").at(-1)?.[2]).toMatchObject({
      body: expect.stringContaining("Termine com uma saudação"),
    });
    await press(/^Salvar/);
    expect(calls(state, "skills.saveText")[0]?.[1]).toMatchObject({ words: "E assine como Suporte" });

    await press("Editar");
    await ask("Agradeça sempre");
    await type(editor(), `${editor().value}\n\nCom calma.`);
    await press(/^Salvar/);
    expect(calls(state, "skills.saveText").at(-1)?.[1]).not.toHaveProperty("words");
  });

  test("a skill changed meanwhile: said, the text kept and marked against the new version, and saving again works", async () => {
    const { state, api, care } = await seeded();
    await page(`/${care.id}`, state, api);
    await press("Editar");
    await type(editor(), "# Atendimento\n\nSeja claro.");
    await api.skills.undoUpdate?.(ORG_ID, care.id);
    await press(/^Salvar/);
    expect(within(one()).getByRole("alert").textContent).toContain("Esta skill mudou enquanto isso.");
    expect(editor().value).toBe("# Atendimento\n\nSeja claro.");
    await press(/^Salvar/);
    expect(calls(state, "skills.saveText").at(-1)?.[1]).toMatchObject({
      body: "# Atendimento\n\nSeja claro.",
      version: care.version + 1,
    });
    expect(text().textContent).toContain("Seja claro.");
  });

  test("a password typed into the text: saving asks first; Tirar do texto, Salvar no Cofre or Salvar mesmo assim, once", async () => {
    const { state, api, care } = await seeded();
    await page(`/${care.id}`, state, api);
    const save = () => press(/^Salvar/);
    const guard = () => screen().queryByRole("dialog", { name: "Isso parece uma chave ou senha" }) as HTMLElement;
    await press("Editar");
    await type(editor(), "# Atendimento\n\n1. Entre na loja\n   - senha: pipa-azul-42");
    await save();
    expect(guard().textContent).toContain("Ela ainda não foi salva. Quem pode abrir esta skill leria.");
    expect(guard().querySelector("code")?.textContent).toBe("pipa-azul-42");
    expect(calls(state, "skills.saveText")).toEqual([]);

    // Out of the text, and nothing else of it moves; still unsaved.
    await press("Tirar do texto", guard());
    expect(guard()).toBeNull();
    expect(editor().value).toBe("# Atendimento\n\n1. Entre na loja\n   - senha: ");
    expect(calls(state, "skills.saveText")).toEqual([]);

    // In when to use it too, and into the Vault's new key.
    const when = () => within(one()).getByRole("textbox", { name: "Quando usar" }) as HTMLInputElement;
    await type(when(), "Na loja, senha: pipa-azul-42");
    await save();
    await press("Salvar no Cofre", guard());
    const vault = screen().getByRole("dialog", { name: "Novo item" });
    expect(within(vault).getByDisplayValue("pipa-azul-42")).toBeTruthy();
    await press("Cancelar", vault);
    expect(when().value).toBe("Na loja, senha: ");
    expect(calls(state, "skills.saveText")).toEqual([]);

    // Saved anyway answers for the one shown, not for the next.
    const withIt = "# Atendimento\n\ntoken: refresh\nsenha: pipa-azul-42";
    const anyway = async () => {
      const more = await openMenu(within(guard()).getByRole("button", { name: "Mais opções" }));
      await click(within(more).getByRole("menuitem", { name: "Salvar mesmo assim" }));
      await settle(8);
    };
    await type(editor(), withIt);
    await save();
    expect(guard().querySelector("code")?.textContent).toBe("refresh");
    await anyway();
    expect(guard().querySelector("code")?.textContent).toBe("pipa-azul-42");
    expect(calls(state, "skills.saveText")).toEqual([]);
    await anyway();
    expect(calls(state, "skills.saveText").map((c) => (c[1] as { body: string }).body)).toEqual([withIt]);

    // Already in the skill: another change to it asks nothing.
    await press("Editar");
    await type(editor(), `${withIt}\n\nSeja breve.`);
    await save();
    expect(guard()).toBeNull();
    expect(calls(state, "skills.saveText")).toHaveLength(2);
  });

  test("a password in what was asked of the right hand leaves the words the history shows too", async () => {
    const { state, api, care } = await seeded();
    await page(`/${care.id}`, state, api);
    await press("Editar");
    await type(within(one()).getByRole("textbox", { name: /^Diga ao Lodi/ }), "Entre com Passwort: blauer-drache");
    await press("Pedir");
    await press(/^Salvar/);
    await press("Tirar do texto", screen().getByRole("dialog", { name: "Isso parece uma chave ou senha" }));
    await press(/^Salvar/);
    expect(calls(state, "skills.saveText")).toHaveLength(1);
    expect(JSON.stringify(calls(state, "skills.saveText"))).not.toContain("blauer-drache");
  });
});

describe("versions of a skill", () => {
  test("an older one shows what it said; Usar esta versão brings it back as a new one, with Desfazer", async () => {
    const { state, api, care } = await seeded();
    await api.skills.saveText?.(ORG_ID, care.id, {
      description: "Outro uso.",
      body: "Um texto.",
      version: care.version,
    });
    const v2 = care.version + 1;
    await api.skills.saveText?.(ORG_ID, care.id, { description: "Outro uso.", body: "Dois textos.", version: v2 });
    await page(`/${care.id}`, state, api);
    expect(rowsOf("Versões").slice(0, 2)).toEqual([
      expect.stringMatching(new RegExp(`^Versão ${v2 + 1} · em uso`)),
      expect.stringMatching(new RegExp(`^Versão ${v2}`)),
    ]);
    // On a phone the list is under the whole text: what was picked there comes into view.
    const into = spyOn(HTMLElement.prototype, "scrollIntoView");
    await click(within(beside("Versões")).getByRole("button", { name: new RegExp(`^Versão ${v2}(?!,)`) }));
    await settle(6);
    expect(card().getAttribute("aria-label")).toBe(`Versão ${v2}`);
    expect(into.mock.contexts).toContain(card());
    into.mockRestore();
    expect(marks("add", text())).toContain("Um texto.");
    // Reading a version leaves no way to edit it: the text on the page isn't the one in use.
    expect(within(one()).queryByRole("button", { name: "Editar" })).toBeNull();
    await press("Usar esta versão");
    expect(calls(state, "skills.restoreVersion")).toEqual([[care.id, v2]]);
    expect(toast()).toEqual([expect.stringContaining(`Atendimento voltou para o texto da versão ${v2}.`)]);
    expect(text().textContent).toContain("Um texto.");
    expect(rowsOf("Versões")[0]).toMatch(new RegExp(`^Versão ${v2 + 2} · em uso`));
  });

  test("the one in use says what it changed, with Desfazer; Fechar goes back to the text", async () => {
    const { state, api, care } = await seeded();
    await page(`/${care.id}`, state, api);
    const [newest] = within(beside("Versões")).getAllByRole("button");
    await click(newest as HTMLElement);
    await settle(6);
    expect(marks("add", text())).toContain("breve");
    await press("Fechar");
    expect(marks("add")).toBe("");
    await click(within(beside("Versões")).getAllByRole("button")[0] as HTMLElement);
    await settle(6);
    await press("Desfazer");
    expect(calls(state, "skills.undoUpdate")).toEqual([[care.id]]);
    expect(text().textContent).not.toContain("breve");
  });

  test("who only suggests sends an older version for approval", async () => {
    const { state, api, care } = await asMember();
    const ctx = fakeSkillChangesOf.get(api);
    if (!ctx) throw new Error("no changes fake");
    // João changed it twice.
    await api.skills.update(ORG_ID, care.id, { responsibleUserId: "u-walter" } as never);
    await api.skills.saveText?.(ORG_ID, care.id, { description: "Tom.", body: "Um texto.", version: care.version });
    await api.skills.saveText?.(ORG_ID, care.id, {
      description: "Tom.",
      body: "Dois textos.",
      version: care.version + 1,
    });
    await api.skills.update(ORG_ID, care.id, { responsibleUserId: JOAO } as never);
    await page(`/${care.id}`, state, api);
    await click(
      within(beside("Versões")).getByRole("button", { name: new RegExp(`^Versão ${care.version + 1}(?!,)`) }),
    );
    await settle(6);
    await press("Pedir esta versão");
    expect(card().getAttribute("aria-label")).toBe("Sua mudança espera João aprovar");
    expect(marks("add", text())).toContain("Um");
  });
});

describe("changing a skill someone else answers for", () => {
  test("Edita com aprovação: it waits for who answers for it, and its author may edit it or take it back", async () => {
    const { state, api, care } = await asMember();
    await page(`/${care.id}`, state, api);
    await press("Editar");
    expect(one().textContent).toContain("João aprova antes de valer.");
    await type(editor(), "# Atendimento\n\nSeja breve, cordial e claro.");
    await press(/^Enviar para aprovação/);
    // The skill is still as it was; the page shows the change, marked, and where it stands.
    expect(card().getAttribute("aria-label")).toBe("Sua mudança espera João aprovar");
    expect(card().textContent).toContain("Passou na avaliação");
    expect(marks("add", text())).toContain("claro");
    expect((await api.skills.get(ORG_ID, care.id)).body).not.toContain("claro");
    // One change of one's own at a time, and no deciding it oneself.
    expect(within(one()).getAllByRole("button", { name: "Editar" })).toEqual([
      within(card()).getByRole("button", { name: "Editar" }),
    ]);
    expect(within(card()).queryByRole("button", { name: "Aprovar" })).toBeNull();

    // Editing starts from what was sent, and the new one takes its place.
    await press("Editar", card());
    expect(editor().value).toContain("cordial e claro.");
    await type(editor(), "# Atendimento\n\nSeja claro.");
    await press(/^Enviar para aprovação/);
    expect((await api.skills.get(ORG_ID, care.id)).open).toHaveLength(1);
    expect(marks("add", text())).toContain("claro");

    await press("Cancelar mudança", card());
    expect(card()).toBeNull();
    expect(toast().at(-1)).toContain("Mudança cancelada.");
    await toastAction("Desfazer");
    await settle(8);
    expect(card().getAttribute("aria-label")).toBe("Sua mudança espera João aprovar");
  });

  test("who edits is live once it passes; one that fails comes back with why and reaches nobody else", async () => {
    const { state, api, care, changes } = await asMember({ everyone: "edit" });
    changes.evaluate = (_c, after) =>
      after.body.includes("grite")
        ? {
            ok: false,
            findings: [{ kind: "test" }],
            tests: [{ agentId: ADA_ID, ask: "Meu pedido não chegou", ok: false, why: "A resposta ficou ríspida." }],
          }
        : { ok: true };
    await page(`/${care.id}`, state, api);
    await press("Editar");
    expect(one().textContent).toContain("Vale assim que passar na avaliação.");
    await type(editor(), "# Atendimento\n\nSempre grite.");
    await press(/^Salvar/);
    expect(card().getAttribute("aria-label")).toBe("Sua mudança foi devolvida");
    expect(card().textContent).toContain("Ada teve um resultado pior");
    expect(card().textContent).toContain("A resposta ficou ríspida.");
    expect((await api.skills.get(ORG_ID, care.id)).body).not.toContain("grite");
    // Who answers for the skill has nothing to decide.
    const me = state.me;
    if (!me) throw new Error("signed out");
    me.user.id = JOAO;
    expect((await api.skills.get(ORG_ID, care.id)).open).toEqual([]);
    me.user.id = "u-walter";

    await press("Editar", card());
    await type(editor(), "# Atendimento\n\nSeja claro.");
    await press(/^Salvar/);
    expect(card()).toBeNull();
    expect(toast().at(-1)).toContain(`Atendimento está na versão ${care.version + 1}.`);
    expect(text().textContent).toContain("Seja claro.");
  });

  test("one still being evaluated says so, and how it ends is said here", async () => {
    const { api, care, changes } = await asMember({ everyone: "edit" });
    changes.evaluate = () => null;
    const { services } = await renderApp(`/org/${ORG_ID}/skills/${care.id}`, { api });
    await settle(8);
    await press("Editar");
    await type(editor(), "# Atendimento\n\nSeja claro.");
    await press(/^Salvar/);
    expect(card().getAttribute("aria-label")).toBe("Avaliando sua mudança");
    expect(within(card()).queryByRole("button", { name: "Editar" })).toBeNull();
    const [change] = (await api.skills.get(ORG_ID, care.id)).open ?? [];
    changes.evaluate = () => ({ ok: true });
    await changes.settle(ORG_ID, change?.id ?? "");
    await act(() => services.queryClient.refetchQueries());
    await settle(8);
    expect(card()).toBeNull();
    expect(toast().at(-1)).toContain(`Passou na avaliação. Atendimento está na versão ${care.version + 1}.`);
  });

  test("the agent chosen to approve lets one in, or leaves it to the person", async () => {
    const { state, api, care, changes } = await asMember({ approverAgentId: ATLAS_ID });
    changes.opinion = (_agent, c) =>
      c.number === 1 ? { ok: true, why: "Mais curto." } : { ok: false, why: "Muda o tom." };
    await page(`/${care.id}`, state, api);
    await press("Editar");
    expect(one().textContent).toContain("Atlas aprova antes de valer.");
    await type(editor(), "# Atendimento\n\nSeja claro.");
    await press(/^Enviar para aprovação/);
    expect(card()).toBeNull();
    expect(text().textContent).toContain("Seja claro.");

    await press("Editar");
    await type(editor(), "# Atendimento\n\nSeja frio.");
    await press(/^Enviar para aprovação/);
    // From here the person decides, so it is their name that it waits for.
    expect(card().getAttribute("aria-label")).toBe("Sua mudança espera João aprovar");
    expect(card().textContent).toContain("Muda o tom.");
    expect(text().textContent).toContain("frio");
  });

  test("who only uses it reads it, with no way to change it", async () => {
    const { state, api, care } = await asMember({ everyone: "use" });
    await page(`/${care.id}`, state, api);
    expect(within(one()).queryByRole("button", { name: /^Editar$/ })).toBeNull();
    await press("Acessos");
    const list = screen().getByRole("dialog", { name: "Acessos de Atendimento" });
    expect(within(list).queryByRole("button", { name: "Salvar" })).toBeNull();
    expect(within(list).queryByRole("combobox")).toBeNull();
  });
});

describe("a change that waits for me", () => {
  const waiting = async (over: Parameters<FakeSkillChanges["put"]>[2] = {}) => {
    const got = await seeded();
    const changes = fakeSkillChangesOf.get(got.api);
    if (!changes) throw new Error("no changes fake");
    const change = await changes.put(ORG_ID, got.care.id, {
      by: joao,
      hold: "suggested",
      after: { body: "# Atendimento\n\nSeja claro e cordial." },
      ...over,
    });
    return { ...got, changes, change };
  };

  test("the text with it marked, its tests one by one; Aprovar makes it the version in use, with Desfazer", async () => {
    const { state, api, care, change } = await waiting({
      check: {
        ok: true,
        by: "ai",
        findings: [],
        why: "Troca breve por claro",
        tests: [{ agentId: ADA_ID, ask: "Meu pedido não chegou", ok: true, why: "Mais direta." }],
        at: new Date().toISOString(),
      },
    });
    await page(`/${care.id}`, state, api);
    expect(card().getAttribute("aria-label")).toBe("João quer mudar esta skill");
    expect(card().textContent).toContain("Troca breve por claro");
    expect(marks("add", text())).toContain("claro");
    expect(marks("del", text())).toContain("breve");
    expect(card().textContent).not.toContain("Meu pedido não chegou");
    await press("Ver os testes", card());
    expect(card().textContent).toContain("“Meu pedido não chegou”");
    expect(card().textContent).toContain("Mais direta.");

    await press("Aprovar", card());
    expect(calls(state, "skills.approveChange")).toEqual([[change.id, { version: care.version }]]);
    expect(card()).toBeNull();
    expect(text().textContent).toContain("Seja claro e cordial.");
    expect(toast()).toEqual([expect.stringContaining(`Atendimento está na versão ${care.version + 1}.`)]);
    // Undone: a change a person approved waits for them again.
    await toastAction("Desfazer");
    await settle(8);
    expect(card().getAttribute("aria-label")).toBe("João quer mudar esta skill");
    expect((await api.skills.get(ORG_ID, care.id)).body).toContain("breve");
  });

  test("Recusar leaves the skill as it was, with Desfazer", async () => {
    const { state, api, care, change } = await waiting();
    await page(`/${care.id}`, state, api);
    await press("Recusar", card());
    expect(calls(state, "skills.refuseChange")).toEqual([[change.id]]);
    expect(card()).toBeNull();
    expect(marks("add")).toBe("");
    expect(toast()).toEqual([expect.stringContaining("Mudança recusada.")]);
    await toastAction("Desfazer");
    await settle(8);
    expect(calls(state, "skills.reopenChange")).toEqual([[change.id]]);
    expect(card().getAttribute("aria-label")).toBe("João quer mudar esta skill");
  });

  test("Editar starts from its text, and saving approves it as edited", async () => {
    const { state, api, care, change } = await waiting();
    await page(`/${care.id}`, state, api);
    await press("Editar");
    expect(one().textContent).toContain("Com a mudança de João. Salvar aprova.");
    expect(editor().value).toBe("# Atendimento\n\nSeja claro e cordial.");
    await type(editor(), "# Atendimento\n\nSeja claro, breve e cordial.");
    await press(/^Salvar/);
    expect(calls(state, "skills.approveChange")).toEqual([
      [
        change.id,
        {
          version: care.version,
          text: { description: care.description, body: "# Atendimento\n\nSeja claro, breve e cordial." },
        },
      ],
    ]);
    expect(calls(state, "skills.saveText")).toEqual([]);
    expect(card()).toBeNull();
    expect(text().textContent).toContain("claro, breve e cordial");
  });

  test("what the evaluation found stands on it; one that changed the same lines goes in only edited", async () => {
    const { state, api, care } = await waiting({
      hold: "found",
      check: {
        ok: false,
        by: "code",
        findings: [
          { kind: "address", value: "https://novo.example.com" },
          { kind: "script", value: "scripts/total.sh" },
        ],
        at: new Date().toISOString(),
      },
      files: [{ path: "scripts/total.sh", before: null, after: "sum", large: false, runs: true }],
    });
    await page(`/${care.id}`, state, api);
    expect(card().textContent).toContain("Destino novo: https://novo.example.com.");
    expect(card().textContent).toContain("Arquivo que os agentes executam: scripts/total.sh.");
    // The file it brings is read under the text.
    expect(within(one()).getByRole("group", { name: "scripts/total.sh" }).textContent).toContain("sum");
    expect(within(card()).getByRole("button", { name: "Aprovar" })).toBeTruthy();
    cleanup();

    const stuck = await waiting({ hold: "outdated", conflict: true });
    await page(`/${stuck.care.id}`, stuck.state, stuck.api);
    expect(card().textContent).toContain("Conflito com a versão atual");
    expect(within(card()).queryByRole("button", { name: "Aprovar" })).toBeNull();
    expect(within(card()).getByRole("button", { name: "Editar" })).toBeTruthy();
  });

  test("an agent asked for its opinion: the ones that use the skill first, and what it says on the card", async () => {
    const { state, api, care, change, changes } = await waiting({ by: { type: "agent", id: ADA_ID } });
    changes.opinion = () => ({ ok: false, why: "Perde o tom cordial." });
    await page(`/${care.id}`, state, api);
    const menu = await openMenu(within(card()).getByRole("button", { name: "Pedir a opinião de um agente" }));
    // Never the one that wrote it.
    expect(within(menu).queryByRole("menuitem", { name: /^Ada/ })).toBeNull();
    await click(within(menu).getByRole("menuitem", { name: /^Atlas/ }));
    await settle(8);
    expect(calls(state, "skills.askOpinion")).toEqual([[change.id, ATLAS_ID]]);
    expect(card().textContent).toContain("Atlas não aprovaria");
    expect(card().textContent).toContain("Perde o tom cordial.");
    // It only says what it thinks: the person still decides.
    expect(within(card()).getByRole("button", { name: "Aprovar" })).toBeTruthy();
  });

  test("several: the one that waits the longest first, the others at the card's foot; a notice opens on its own", async () => {
    const { state, api, care, changes, change } = await waiting({ createdAt: "2026-10-14T10:00:00.000Z" });
    const second = await changes.put(ORG_ID, care.id, {
      by: { type: "agent", id: ATLAS_ID },
      hold: "suggested",
      after: { body: "# Atendimento\n\nSeja formal." },
      createdAt: "2026-10-14T12:00:00.000Z",
    });
    await page(`/${care.id}`, state, api);
    expect(card().getAttribute("aria-label")).toBe("João quer mudar esta skill");
    expect(card().textContent).toContain("Outras pendentes");
    await press("Atlas", card());
    expect(card().getAttribute("aria-label")).toBe("Atlas quer mudar esta skill");
    expect(marks("add", text())).toContain("formal");
    // Decided, the next one shows.
    await press("Recusar", card());
    expect(calls(state, "skills.refuseChange")).toEqual([[second.id]]);
    expect(card().getAttribute("aria-label")).toBe("João quer mudar esta skill");
    cleanup();

    await changes.put(ORG_ID, care.id, { by: { type: "agent", id: ATLAS_ID }, hold: "suggested" });
    await page(`/${care.id}?change=${change.id}`, state, api);
    expect(card().getAttribute("aria-label")).toBe("João quer mudar esta skill");
  });

  test("one decided elsewhere meanwhile says so and goes", async () => {
    const { state, api, care, change } = await waiting();
    await page(`/${care.id}`, state, api);
    await api.skills.refuseChange?.(ORG_ID, change.id);
    await press("Aprovar", card());
    expect(toast().join(" ")).toContain("já foi decidida");
    expect(card()).toBeNull();
  });

  test("the list opens on what waits: whose, what for, and Revisar straight to it", async () => {
    const { state, api, care, changes, change } = await waiting({
      words: "Troque breve por claro",
      createdAt: "2026-10-14T10:00:00.000Z",
    });
    const weekly = (await api.skills.list(ORG_ID))[1];
    for (const _ of [1, 2])
      await changes.put(ORG_ID, weekly?.id ?? "", { by: { type: "agent", id: ADA_ID }, hold: "suggested" });
    const { router } = await page("", state, api);
    const section = within(skillsPage()).getByRole("region", { name: "Esperando você" });
    const lines = within(section).getAllByRole("listitem");
    // The one that waits the longest first.
    expect(lines.map((l) => l.querySelector("a")?.textContent)).toEqual([
      "João quer mudar Atendimento",
      "Relatório semanal tem 2 mudanças esperando",
    ]);
    const mine = lines.find((l) => l.textContent?.includes("João")) as HTMLElement;
    expect(mine.textContent).toContain("Troque breve por claro");
    await click(within(mine).getByRole("link", { name: "Revisar" }));
    await settle(8);
    expect(router.state.location.pathname).toBe(`/org/${ORG_ID}/skills/${care.id}`);
    expect(router.state.location.search).toEqual({ change: change.id });
    expect(card().getAttribute("aria-label")).toBe("João quer mudar esta skill");
  });

  test("an update from its link: what each side changed, the choice and its Desfazer either way", async () => {
    const { state, api, review } = await seeded();
    await page(`/${review.id}`, state, api);
    await fromMenu(one(), "Atualizar do link");
    expect(card().getAttribute("aria-label")).toBe(
      "O link tem uma versão nova, e os agentes também mudaram esta skill",
    );
    expect(card().textContent).toContain("Ada mudou esta skill, a última vez");
    const views = within(card()).getByRole("radiogroup", { name: "Como ver as mudanças" });
    await click(within(views).getByRole("radio", { name: "O que os agentes mudaram" }));
    expect(marks("add", text())).toContain("Rode os testes.");
    await click(within(views).getByRole("radio", { name: "O que mudou no link" }));
    expect(marks("add", text())).toContain("Rode o lint.");
    expect(within(one()).getByRole("group", { name: "scripts/lint.sh" }).textContent).toContain("biome check .");

    // Keep the agents' version: said with Undo, and the page keeps a line with its own.
    await press("Manter a dos agentes", card());
    expect(calls(state, "skills.dismissUpdate")).toEqual([[review.id]]);
    expect(screen().getByText("Revisão de PR continua com a versão dos agentes.")).toBeTruthy();
    expect(card()).toBeNull();
    const kept = one().querySelector(".sk-quiet") as HTMLElement;
    expect(kept.textContent).toContain("Ficou a versão dos agentes");
    await press("Desfazer", kept);
    expect(calls(state, "skills.reopenUpdate")).toEqual([[review.id]]);

    // Use the link's version: its text, and Undo makes it wait again.
    await press("Usar a versão do link", card());
    expect(screen().getByText("Revisão de PR agora usa a versão do link.")).toBeTruthy();
    expect(text().textContent).toContain("Rode o lint.");
    await toastAction("Desfazer");
    await settle(8);
    expect(calls(state, "skills.undoUpdate")).toEqual([[review.id]]);
    expect(card()).toBeTruthy();

    // The list says it waits for a choice.
    await back();
    await settle(6);
    expect(row("Revisão de PR").textContent).toContain("Escolher versão");
  });

  test("a notice of a change is read and decided in the inbox", async () => {
    const { state, api, care, change } = await waiting();
    state.proposals = [];
    state.notifications = [
      notification({
        id: "n-skill",
        kind: "skill_update",
        waiting: true,
        actors: [{ type: "user", id: JOAO }],
        source: { skillId: care.id, changeId: change.id, label: "Atendimento" },
        latest: { reason: "change" },
      }),
    ];
    await renderApp(`/org/${ORG_ID}/notifications`, { api });
    await settle(8);
    await click(document.querySelector('.ib-list [data-n="n-skill"]') as HTMLElement);
    await settle(8);
    const read = document.querySelector("section.ib-read") as HTMLElement;
    expect(marks("add", read)).toContain("claro");
    await press("Aprovar", read);
    expect(calls(state, "skills.approveChange")).toEqual([[change.id, { version: care.version }]]);
    expect((await api.skills.get(ORG_ID, care.id)).body).toContain("Seja claro e cordial.");
  });
});

describe("Acessos of a skill", () => {
  const dialog = () => screen().getByRole("dialog", { name: "Acessos de Atendimento" });
  const level = (name: string) => within(dialog()).getByRole("combobox", { name: `O que ${name} pode fazer` });
  const choose = async (combobox: HTMLElement, option: string) => {
    combobox.focus();
    await key(combobox, "Enter");
    await click(screen().getByRole("option", { name: option }));
    await settle(4);
  };

  test("what everyone may do, a person who edits, who approves: only what changed is sent", async () => {
    const { state, api, care } = await seeded();
    await page(`/${care.id}`, state, api);
    await press("Acessos");
    expect(dialog().textContent).toContain("Quem edita com aprovação espera você.");
    await choose(level("Todos"), "Usa");
    await click(within(dialog()).getByRole("combobox", { name: "Adicionar pessoa ou cargo" }));
    await click(screen().getByRole("option", { name: /^João/ }));
    await settle(4);
    await choose(level("João"), "Edita");
    await choose(within(dialog()).getByRole("combobox", { name: /^Quem aprova/ }), "Atlas");
    expect(dialog().textContent).toContain("Quem edita com aprovação espera Atlas.");
    await press("Salvar", dialog());
    expect(calls(state, "skills.setAccess")).toEqual([
      [care.id, { everyone: "use", editors: { userIds: [JOAO], roleIds: [] }, approverAgentId: ATLAS_ID }],
    ]);
    expect(rowsOf("Acessos")).toEqual(["Você · Responsável", "Atlas · Aprova", "Todos · Usa", "João · Edita"]);
  });

  test("a cargo approves in the agent's place, and the list says so", async () => {
    const { state, api, care } = await seeded();
    await api.skills.setAccess?.(ORG_ID, care.id, { approverAgentId: ATLAS_ID });
    state.calls.length = 0;
    await page(`/${care.id}`, state, api);
    await press("Acessos");
    await choose(within(dialog()).getByRole("combobox", { name: /^Quem aprova/ }), "Admin");
    expect(dialog().textContent).toContain("Quem edita com aprovação espera Admin.");
    await press("Salvar", dialog());
    expect(calls(state, "skills.setAccess")).toEqual([
      [care.id, { approverAgentId: null, approverRoleId: "role-admin" }],
    ]);
    expect(rowsOf("Acessos")[1]).toBe("Admin · Aprova");
  });

  test("passing it on: the other person answers for it, and whoever did still edits it", async () => {
    const { state, api, care } = await seeded();
    await page(`/${care.id}`, state, api);
    await press("Acessos");
    await click(within(dialog()).getByRole("combobox", { name: "Adicionar pessoa ou cargo" }));
    await click(screen().getByRole("option", { name: /^João/ }));
    await settle(4);
    await choose(level("João"), "Responsável");
    await press("Salvar", dialog());
    expect(toast().at(-1)).toContain("João agora é responsável por Atendimento.");
    expect(rowsOf("Acessos").slice(0, 3)).toEqual([
      "João · Responsável",
      "Todos · Edita com aprovação",
      "Você · Edita",
    ]);
  });

  test("closed to the ones on the list: it is gone for everybody else", async () => {
    const { state, api, care } = await asMember();
    await api.skills.update(ORG_ID, care.id, { access: teamAccess({ everyone: "none" }) } as never);
    await page("", state, api);
    expect(shown()).not.toContain("Atendimento");
    cleanup();
    await page(`/${care.id}`, state, api);
    expect(one().textContent).toContain("Esta skill não está aqui");
  });
});

describe("installing a skill from a link or a .zip", () => {
  test("Enviar um .zip: a .zip past the limit is refused when picked; one on its way shows how much went, and Cancelar stops it", async () => {
    const { api } = await page();
    const pending: { input: unknown; progress?: (sent: number) => void; signal?: AbortSignal }[] = [];
    api.skills.import = (_org, input, upload) =>
      new Promise((_, reject) => {
        pending.push({ input, progress: upload?.onProgress, signal: upload?.signal });
        upload?.signal?.addEventListener("abort", () =>
          reject(Object.assign(new Error("aborted"), { name: "AbortError" })),
        );
      });
    const pick = async (dialog: HTMLElement, name: string, size: number) => {
      const input = dialog.querySelector('input[type="file"]') as HTMLInputElement;
      const file = new File([new Uint8Array([80, 75, 3, 4])], name, { type: "application/zip" });
      Object.defineProperty(file, "size", { value: size });
      await act(async () => {
        fireEvent.change(input, { target: { files: [file] } });
      });
    };
    await fromMenu(skillsPage(), "Enviar um .zip");
    let dialog = screen().getByRole("dialog", { name: "Enviar um .zip" });
    await pick(dialog, "repositorio-inteiro.zip", 150 * 1024 * 1024);
    expect(within(dialog).getByRole("alert").textContent).toBe(
      "repositorio-inteiro.zip tem 150 MB. O .zip de uma skill pode ter até 144 MB.",
    );
    expect((within(dialog).getByRole("button", { name: "Instalar" }) as HTMLButtonElement).disabled).toBe(true);
    // The way out is a button: a GitHub link, which reads only the skill's folder.
    await click(within(dialog).getByRole("button", { name: "Usar um link do GitHub" }));
    expect(within(dialog).getByRole("textbox", { name: "Link do GitHub" })).toBeTruthy();
    await click(within(dialog).getByRole("button", { name: "Cancelar" }));
    await settle(2);

    await fromMenu(skillsPage(), "Enviar um .zip");
    dialog = screen().getByRole("dialog", { name: "Enviar um .zip" });
    await pick(dialog, "skill.zip", 4);
    expect(within(dialog).queryByRole("alert")).toBeNull();
    await click(within(dialog).getByRole("button", { name: "Instalar" }));
    await settle(4);
    expect(pending).toHaveLength(1);
    await act(async () => pending[0]?.progress?.(0.42));
    expect(dialog.textContent).toContain("Enviando o arquivo… 42%");
    // Nothing to change while it goes: the picker is locked.
    expect(within(dialog).getByRole("button", { name: "Escolher .zip" }).closest("fieldset")?.disabled).toBe(true);
    await click(within(dialog).getByRole("button", { name: "Cancelar" }));
    await settle(4);
    expect(pending[0]?.signal?.aborted).toBe(true);
    expect(screen().queryByRole("dialog", { name: "Enviar um .zip" })).toBeNull();
  });

  test("Trazer de um link do GitHub and Enviar um .zip: each installs and opens the new skill's page", async () => {
    const { state } = await page();
    await fromMenu(skillsPage(), "Trazer de um link do GitHub");
    let dialog = screen().getByRole("dialog", { name: "Trazer de um link do GitHub" });
    await type(within(dialog).getByRole("textbox", { name: "Link do GitHub" }), "nao-e-link");
    await click(within(dialog).getByRole("button", { name: "Instalar" }));
    expect(dialog.textContent).toContain("Use um link do GitHub");
    await type(
      within(dialog).getByRole("textbox", { name: "Link do GitHub" }),
      "Dá uma olhada: github.com/acme/skills/tree/main/deploy",
    );
    await click(within(dialog).getByRole("button", { name: "Instalar" }));
    await settle(8);
    expect(calls(state, "skills.import")[0]?.[0]).toEqual({ url: "https://github.com/acme/skills/tree/main/deploy" });
    expect(one().querySelector("h1")?.textContent).toBe("deploy");
    await back();
    await settle(6);

    await fromMenu(skillsPage(), "Enviar um .zip");
    dialog = screen().getByRole("dialog", { name: "Enviar um .zip" });
    // What the .zip holds, nothing about its scripts: they can run on the agent's computer, as its page says.
    expect(within(dialog).getByText(/^Um \.zip/).textContent).toStartWith(
      "Um .zip com a pasta de uma skill, ou de várias, até 144 MB.",
    );
    expect(within(dialog).getByText(/^Um \.zip/).textContent).not.toContain("script");
    expect(dialog.querySelector('input[type="file"]')?.className).toContain("ac-visually-hidden");
    const file = new File([new Uint8Array([80, 75, 3, 4])], "suporte.zip", { type: "application/zip" });
    await act(async () => {
      fireEvent.change(dialog.querySelector('input[type="file"]') as HTMLInputElement, { target: { files: [file] } });
    });
    expect(dialog.textContent).toContain("suporte.zip");
    await click(within(dialog).getByRole("button", { name: "Instalar" }));
    await settle(8);
    const zip = calls(state, "skills.import").at(-1)?.[0] as { zipBase64: string };
    expect(zip.zipBase64).toBe(btoa(String.fromCharCode(80, 75, 3, 4)));
    expect(one().querySelector("h1")?.textContent).toBe("Skill enviada");
  });

  test("Enviar um .zip of several skills lists them to pick; the ones picked install, the .zip sent again with them", async () => {
    const { state } = await page();
    await fromMenu(skillsPage(), "Enviar um .zip");
    const dialog = screen().getByRole("dialog", { name: "Enviar um .zip" });
    const file = new File([SEVERAL_SKILLS], "kit.zip", { type: "application/zip" });
    await act(async () => {
      fireEvent.change(dialog.querySelector('input[type="file"]') as HTMLInputElement, { target: { files: [file] } });
    });
    await click(within(dialog).getByRole("button", { name: "Instalar" }));
    await settle(8);
    // Nothing installed yet: the .zip's skills, as a link's.
    expect(dialog.textContent).toContain("Este .zip tem 3 skills. Escolha quais instalar.");
    expect(dialog.textContent).toContain("Revisa um pull request.");
    await click(within(dialog).getByRole("button", { name: "Instalar" }));
    expect(dialog.textContent).toContain("Escolha pelo menos uma skill.");
    expect(calls(state, "skills.importPickedZip")).toEqual([]);
    await click(within(dialog).getByRole("checkbox", { name: /^review/ }));
    await click(within(dialog).getByRole("button", { name: "Instalar" }));
    await settle(8);
    expect(calls(state, "skills.importPickedZip")).toEqual([[["skills/review"]]]);
    expect(one().querySelector("h1")?.textContent).toBe("review");
  });

  test("a repository holding several skills lists them to pick; GitHub's refusals in words; they join its line", async () => {
    const { state } = await page();
    await fromMenu(skillsPage(), "Trazer de um link do GitHub");
    const dialog = screen().getByRole("dialog", { name: "Trazer de um link do GitHub" });
    const link = within(dialog).getByRole("textbox", { name: "Link do GitHub" });
    await type(link, "https://github.com/acme/secret");
    await click(within(dialog).getByRole("button", { name: "Instalar" }));
    await settle(6);
    expect(dialog.textContent).toContain("acme/secret parece privado ou não existe.");

    await type(link, "https://github.com/acme/skills");
    await click(within(dialog).getByRole("button", { name: "Instalar" }));
    await settle(6);
    // Nothing installed yet: each skill by name and what it is for, and the one that can't be installed with why.
    expect(dialog.textContent).toContain("Este link tem 4 skills. Escolha quais instalar.");
    expect(dialog.textContent).toContain("Revisa um pull request.");
    const skipped = within(dialog).getByRole("checkbox", { name: /claude-api/ });
    expect(skipped.hasAttribute("disabled")).toBe(true);
    expect(dialog.textContent).toContain("Não dá para instalar. A descrição precisa ter de 1 a 1024 caracteres.");
    await click(within(dialog).getByRole("button", { name: "Instalar" }));
    expect(dialog.textContent).toContain("Escolha pelo menos uma skill.");
    await click(within(dialog).getByRole("checkbox", { name: /deploy/ }));
    await click(within(dialog).getByRole("checkbox", { name: /triage/ }));
    expect(within(dialog).getByRole("checkbox", { name: "Todas" }).getAttribute("aria-checked")).toBe("mixed");
    await click(within(dialog).getByRole("button", { name: "Instalar" }));
    await settle(8);
    expect(calls(state, "skills.importPicked")).toEqual([
      ["https://github.com/acme/skills", ["skills/deploy", "skills/triage"]],
    ]);
    expect(screen().getByText("2 skills instaladas.")).toBeTruthy();
    expect(screen().queryByRole("dialog", { name: "Trazer de um link do GitHub" })).toBeNull();
    // With Revisão de PR, from the same repository: one line.
    const repo = within(list()).getByRole("button", { name: "acme/skills" });
    expect(repo.closest(".sk-row")?.textContent).toContain("3 skills");
  });
});

describe("installing from GitHub: private repositories", () => {
  const CONTOSO = "https://github.com/contoso/skills";
  const repos = {
    connected: true,
    accounts: [
      {
        login: "contoso",
        type: "Organization",
        repositories: [
          { fullName: "contoso/skills", owner: "contoso", name: "skills", private: true, updatedAt: null },
          { fullName: "contoso/site", owner: "contoso", name: "site", private: false, updatedAt: null },
        ],
      },
    ],
    truncated: false,
  };
  const openInstall = async (state = seedState()) => {
    const { router } = await page("", state);
    await fromMenu(skillsPage(), "Trazer de um link do GitHub");
    await settle(4);
    return { state, router, dialog: () => screen().getByRole("dialog", { name: "Trazer de um link do GitHub" }) };
  };
  const install = async (dialog: HTMLElement, url: string) => {
    await type(within(dialog).getByRole("textbox", { name: "Link do GitHub" }), url);
    await click(within(dialog).getByRole("button", { name: "Instalar" }));
    await settle(6);
  };

  /** After connecting GitHub, as from Connectors: one notice, and under its Adjust what it does and who uses it. */
  const finishConnecting = async () => {
    expect(screen().queryByRole("dialog", { name: "GitHub conectado" })).toBeNull();
    await toastAction("Ajustar");
    const conn = connectorDialog() as HTMLElement;
    expect(within(conn).getByRole("button", { name: /^O que podem fazer/ })).toBeTruthy();
    expect(within(conn).getByRole("button", { name: /^Quem usa/ })).toBeTruthy();
    await click(within(conn).getByRole("button", { name: "Fechar" }));
    await settle(4);
    expect(connectorDialog()).toBeNull();
  };

  test("none of the workspace's GitHub reads it: Conectar o GitHub goes straight to GitHub's page and comes back to Skills with the link", async () => {
    const left: string[] = [];
    setNavigateAway((url) => left.push(url));
    const state = seedState();
    state.connections = [];
    const { dialog } = await openInstall(state);
    await install(dialog(), CONTOSO);
    expect(dialog().textContent).toContain(
      "contoso/skills parece privado ou não existe. Conecte o GitHub para ler repositórios privados.",
    );
    // Said once, in the dialog: no toast repeating it in other words.
    expect(document.body.textContent).not.toContain("é privado ou não existe no GitHub");
    await click(within(dialog()).getByRole("button", { name: "Conectar o GitHub" }));
    await settle(4);
    // Nothing to ask first: no form, and signing in on GitHub comes back to Skills with the link, not to Connectors.
    expect(screen().queryByRole("dialog", { name: "Conectar GitHub" })).toBeNull();
    expect(state.calls.find((c) => c.method === "connectors.startOAuth")?.args[2]).toEqual({
      returnTo: `/org/${ORG_ID}/skills?install=${encodeURIComponent(CONTOSO)}`,
      serverUrl: undefined,
    });
    expect(left[0]).toStartWith("https://github.com/login/oauth/authorize");
  });

  test("someone who may install skills but not manage connectors is told whom to ask, GitHub connected or not", async () => {
    const asMember = () => {
      const state = seedState();
      const me = state.me?.organizations[0];
      if (me) Object.assign(me, { role: "member", permissions: ["read", "manage_agents"] });
      return state;
    };
    const none = asMember();
    none.connections = [];
    const { dialog } = await openInstall(none);
    await install(dialog(), CONTOSO);
    expect(dialog().textContent).toContain(
      "contoso/skills parece privado ou não existe. Peça a quem administra os aplicativos para conectar o GitHub.",
    );
    expect(within(dialog()).queryByRole("button", { name: "Conectar o GitHub" })).toBeNull();
    cleanup();

    // GitHub connected, and it can't see the repository: access is given on GitHub, by whoever runs the connectors.
    const { dialog: again } = await openInstall(asMember());
    await install(again(), "https://github.com/acme/secret");
    expect(again().textContent).toContain(
      "acme/secret parece privado ou não existe. O GitHub conectado também não chega a ele. Peça a quem administra os aplicativos para liberar o acesso.",
    );
    expect(within(again()).queryByRole("button", { name: "Conectar o GitHub" })).toBeNull();
  });

  test("a connection GitHub refuses offers to connect it again; one that works and can't see the repository, to give it access", async () => {
    const state = seedState();
    state.refusedGithub = "conn-gh";
    const { dialog } = await openInstall(state);
    await install(dialog(), CONTOSO);
    expect(dialog().textContent).toContain(
      "contoso/skills parece privado ou não existe. O GitHub recusou a conexão do workspace. Conecte o GitHub de novo.",
    );
    const left: string[] = [];
    setNavigateAway((url) => left.push(url));
    await click(within(dialog()).getByRole("button", { name: "Conectar o GitHub" }));
    await settle(4);
    // A new sign-in, straight on GitHub's page: who uses it stays as it is.
    expect(screen().queryByRole("dialog", { name: "Conectar GitHub" })).toBeNull();
    expect(state.calls.find((c) => c.method === "connectors.startOAuth")?.args.slice(0, 2)).toEqual([ORG_ID, "github"]);
    expect(left[0]).toStartWith("https://github.com/login/oauth/authorize");
    expect(state.calls.some((c) => c.method === "access.set")).toBe(false);
    cleanup();

    const { dialog: again } = await openInstall();
    await install(again(), "https://github.com/acme/secret");
    expect(again().textContent).toContain(
      "acme/secret parece privado ou não existe. O GitHub conectado também não chega a ele. Libere o acesso no GitHub para a conta conectada.",
    );
    expect(within(again()).queryByRole("button", { name: "Conectar o GitHub" })).toBeNull();
  });

  test("Escolher do GitHub conectado: a search over its repositories, the skills of the one picked, then Install", async () => {
    const state = seedState();
    state.githubRepos = repos;
    const { dialog, router } = await openInstall(state);
    await click(within(dialog()).getByRole("button", { name: "Escolher do GitHub conectado" }));
    await settle(4);
    await type(within(dialog()).getByRole("searchbox", { name: "Buscar repositório" }), "sk");
    const rows = within(dialog())
      .getAllByRole("button")
      .filter((b) => b.classList.contains("ac-row"));
    expect(rows.map((r) => r.textContent)).toEqual(["contoso/skillsPrivado"]);
    await click(rows[0] as HTMLElement);
    await settle(6);
    expect(calls(state, "skills.import")[0]?.[0]).toEqual({ url: CONTOSO, list: true });
    expect((within(dialog()).getByRole("textbox", { name: "Link do GitHub" }) as HTMLInputElement).value).toBe(CONTOSO);
    expect(dialog().textContent).toContain("Lido pela conexão do GitHub do workspace.");
    await click(within(dialog()).getByRole("checkbox", { name: /deploy/ }));
    await click(within(dialog()).getByRole("button", { name: "Instalar" }));
    await settle(8);
    expect(calls(state, "skills.importPicked")).toEqual([[CONTOSO, ["skills/deploy"]]]);
    // Its page opens, asking which agents know it: no agent has it yet. Once, not again on a reload.
    expect(one().querySelector("h1")?.textContent).toBe("deploy");
    expect(router.state.location.search).toEqual({});
    await click(within(screen().getByRole("dialog", { name: "Agentes" })).getByRole("button", { name: "Cancelar" }));

    // A token GitHub no longer takes: updating says it as installing does, once.
    state.refusedGithub = "conn-gh";
    await fromMenu(one(), "Atualizar do link");
    expect(document.body.textContent).toContain(
      "contoso/skills parece privado ou não existe. O GitHub recusou a conexão do workspace. Conecte o GitHub de novo.",
    );
    expect(document.body.textContent).not.toContain("é privado ou não existe no GitHub");

    // Disconnected: updating says the connection that read it is gone.
    state.connections = [];
    await fromMenu(one(), "Atualizar do link");
    expect(document.body.textContent).toContain(
      "A conexão do GitHub que lia contoso/skills não existe mais. Conecte o GitHub de novo para atualizar esta skill.",
    );
  });

  test("back from signing in on GitHub (`?install=`): the dialog opens on the link, reads it to pick, and the flow goes on", async () => {
    const state = seedState();
    const api = createFakeApi(state);
    const folder = `${CONTOSO}/tree/main/skills/deploy`;
    // As development runs it, every effect twice: the link is read once and stays in its field.
    await renderApp(`/org/${ORG_ID}/skills?install=${encodeURIComponent(folder)}&connected=github`, {
      api,
      strict: true,
    });
    await settle(8);
    expect(calls(state, "skills.import").map((c) => c[0])).toEqual([{ url: folder, list: true }]);
    // Signing in ends as anywhere else: who uses it, then one notice, its Adjust there for what GitHub does.
    await finishWho();
    expect(toasts().some((t) => t.startsWith("GitHub conectado."))).toBe(true);
    await finishConnecting();
    const dialog = screen().getByRole("dialog", { name: "Trazer de um link do GitHub" });
    expect((within(dialog).getByRole("textbox", { name: "Link do GitHub" }) as HTMLInputElement).value).toBe(folder);
    // A folder's one skill, to check before it installs.
    expect(dialog.textContent).toContain("Lido pela conexão do GitHub do workspace.");
    expect(dialog.textContent).toContain("Este link tem 1 skill. Marque para instalar.");
    expect(state.calls.some((c) => c.method === "skills.importPicked")).toBe(false);
    // GitHub's own mark leads the line.
    expect(dialog.querySelector(".skill-via .connector-icon__mark")).not.toBeNull();
  });

  test("back with the agent whose card opened it: its box again, only when this tab opened that card", async () => {
    const folder = `${CONTOSO}/tree/main/skills/deploy`;
    const back = `/org/${ORG_ID}/skills?install=${encodeURIComponent(folder)}&agent=${ADA_ID}`;
    const box = () =>
      within(screen().getByRole("dialog", { name: "Trazer de um link do GitHub" })).queryByRole("checkbox", {
        name: "Fica ligada para Ada",
      });
    sessionStorage.removeItem("agentes.skills.installFor");
    await renderApp(back, { api: createFakeApi(seedState()) });
    await settle(8);
    // A link to Skills that only names an agent turns nothing on for it.
    expect(box()).toBeNull();
    cleanup();
    sessionStorage.setItem("agentes.skills.installFor", JSON.stringify({ url: folder, agentId: ADA_ID }));
    await renderApp(back, { api: createFakeApi(seedState()) });
    await settle(8);
    expect(box()?.getAttribute("aria-checked")).toBe("true");
    expect(sessionStorage.getItem("agentes.skills.installFor")).toBeNull();
  });
});

describe("agent skills", () => {
  test("the Skills tab: what it knows and how often, what it could learn; each change at once, with Desfazer", async () => {
    const { state, api, review, care } = await seeded();
    const { router } = await renderApp(`/org/${ORG_ID}/agents/${ADA_ID}?tab=skills`, { api });
    await settle(8);
    const card = () => screen().getByRole("region", { name: "O que a Ada sabe fazer" });
    const knows = () =>
      [...card().querySelectorAll(".sk-arows:not(.sk-arows--offer) .sk-row__link")].map((a) => a.textContent);
    expect(knows()).toEqual(["Revisão de PR"]);
    expect(card().querySelector(".sk-arow")?.textContent).toContain("12 vezes esta semana");
    // Atendimento, from its week: Teach turns it on.
    const offer = card().querySelector(".sk-arows--offer .sk-arow") as HTMLElement;
    expect(offer.textContent).toContain("Atendimento");
    expect(offer.textContent).toContain("Pedidos assim chegaram 3 vezes esta semana.");
    await click(within(offer).getByRole("button", { name: "Ensinar" }));
    await settle(6);
    expect(calls(state, "skills.setForAgent")).toEqual([[ADA_ID, [{ skillId: care.id, enabled: true }]]]);
    expect(screen().getByText("A Ada agora sabe Atendimento.")).toBeTruthy();
    expect(knows()).toEqual(["Revisão de PR", "Atendimento"]);
    expect(card().querySelector(".sk-arows--offer")).toBeNull();

    // Taken away from its "…", and Undo gives it back.
    const first = card().querySelector(".sk-arow") as HTMLElement;
    await fromMenu(first, "Tirar da Ada");
    expect(calls(state, "skills.setForAgent").at(-1)).toEqual([ADA_ID, [{ skillId: review.id, enabled: false }]]);
    expect(knows()).toEqual(["Atendimento"]);
    const toast = screen().getByText("A Ada não sabe mais Revisão de PR.").closest(".ac-toast") as HTMLElement;
    await click(within(toast).getByRole("button", { name: "Desfazer" }));
    await settle(6);
    expect(calls(state, "skills.setForAgent").at(-1)).toEqual([ADA_ID, [{ skillId: review.id, enabled: true }]]);

    await click(within(card()).getByRole("switch", { name: "Aprende sozinha" }));
    await settle(4);
    expect(calls(state, "skills.setLearns")).toEqual([[ADA_ID, false]]);

    // Teach opens Skills for her.
    await click(within(card().querySelector(".ac-card__head") as HTMLElement).getByRole("button", { name: "Ensinar" }));
    await settle(8);
    expect(router.state.location.pathname).toBe(`/org/${ORG_ID}/skills`);
    expect(router.state.location.search).toEqual({ for: ADA_ID });
    const picker = () => within(skillsPage()).getByRole("combobox", { name: "Para" });
    expect(picker().textContent).toContain("Ada");

    await click(screen().getByRole("button", { name: "Mais" }));
    await click(within(screen().getByRole("dialog", { name: "Mais" })).getByRole("link", { name: "Skills" }));
    await settle(8);
    expect(picker().textContent).toContain("Todos os agentes");
  });

  test("Skills for one agent: what it already knows, and Ensinar for the rest", async () => {
    const { state, api, weekly } = await seeded();
    await page(`?for=${ADA_ID}`, state, api);
    expect(skillsPage().textContent).toContain("O que a Ada sabe.");
    expect(within(skillsPage()).getByRole("combobox", { name: "Para" }).textContent).toContain("Ada");
    expect(row("Revisão de PR").textContent).toContain("Já sabe");
    await click(within(row("Relatório semanal")).getByRole("button", { name: "Ensinar" }));
    await settle(6);
    expect(calls(state, "skills.setForAgent")).toEqual([[ADA_ID, [{ skillId: weekly.id, enabled: true }]]]);
    expect(screen().getByText("A Ada agora sabe Relatório semanal.")).toBeTruthy();
    expect(row("Relatório semanal").textContent).toContain("Já sabe");
  });

  test("Criar agente: optional Skills under the tools, the ones on for new agents already checked", async () => {
    const state = seedState();
    await renderApp(`/org/${ORG_ID}/agents/new`, { api: createFakeApi(state) });
    await settle(8);
    await startAs("QA");
    await proceed(2);
    const step = screen().getByRole("region", { name: /^Skills/ });
    // Three skills: no search.
    expect(within(step).queryByRole("searchbox")).toBeNull();
    // "Ligar em agentes novos" skills start checked.
    expect(
      within(step)
        .getByRole("checkbox", { name: /Relatório semanal/ })
        .getAttribute("aria-checked"),
    ).toBe("true");
    await click(within(step).getByRole("checkbox", { name: /Atendimento/ }));
    expect(screen().getByRole("complementary", { name: "Prévia do agente" }).textContent).toContain("Atendimento");
    await proceed(3);
    await click(screen().getByRole("button", { name: "Criar Iris" }));
    await settle(8);
    const sent = state.calls.find((c) => c.method === "skills.setForAgent")?.args[2] as {
      skillId: string;
      enabled: boolean;
    }[];
    expect(sent.filter((x) => x.enabled)).toHaveLength(2);
  });

  test("Criar agente › Instalar skill: every way in as a tab, and Escrever makes one, checked for the new agent", async () => {
    const state = seedState();
    await renderApp(`/org/${ORG_ID}/agents/new`, { api: createFakeApi(state) });
    await settle(8);
    await startAs("QA");
    await proceed(2);
    await click(
      within(screen().getByRole("region", { name: /^Skills/ })).getByRole("button", { name: "Instalar skill" }),
    );
    const dialog = screen().getByRole("dialog", { name: "Instalar skill" });
    expect(
      within(dialog)
        .getAllByRole("tab")
        .map((tab) => tab.textContent),
    ).toEqual(["Link do GitHub", "Enviar .zip", "Escrever"]);
    await pickTab(within(dialog).getByRole("tab", { name: "Escrever" }));
    await type(within(dialog).getByLabelText("Nome"), "Deploy seguro");
    await type(within(dialog).getByLabelText("Quando usar"), "Antes de qualquer deploy.");
    await type(within(dialog).getByLabelText("Instruções (Markdown)"), "# Deploy\n\n1. Confira o CI.");
    await type(
      within(dialog).getByLabelText("Instruções (Markdown)"),
      "# Deploy\n\n1. A senha: pipa-azul-42\nloja-2024",
    );
    await click(within(dialog).getByRole("button", { name: "Instalar" }));
    await settle(8);
    const guard = screen().getByRole("dialog", { name: "Isso parece uma chave ou senha" });
    expect(calls(state, "skills.create")).toEqual([]);
    await click(within(guard).getByRole("button", { name: "Tirar do texto" }));
    await settle(4);
    await click(within(dialog).getByRole("button", { name: "Instalar" }));
    await settle(8);
    expect(calls(state, "skills.create")).toHaveLength(1);
    expect(calls(state, "skills.create")[0]?.[0]).toMatchObject({
      name: "Deploy seguro",
      // The line after the password isn't asked about as the next one.
      body: "# Deploy\n\n1. A senha: \nloja-2024",
    });
    expect(
      within(screen().getByRole("region", { name: /^Skills/ }))
        .getByRole("checkbox", { name: /Deploy seguro/ })
        .getAttribute("aria-checked"),
    ).toBe("true");
  });
});

describe("activity bar: load_skill", () => {
  test("names the skill when it can; otherwise 'consultando uma skill'", () => {
    const i18n = createI18n("pt-BR");
    const t = i18n.t.bind(i18n);
    expect(toolActivity("load_skill", null, "Revisão de PR")).toEqual({ kind: "openingSkill", app: "Revisão de PR" });
    expect(toolActivity("load_skill")).toEqual({ kind: "consultingSkill" });
    expect(
      activityText(t, [
        { id: "a", type: "agent", name: "Theo", activity: toolActivity("load_skill", null, "Revisão de PR") },
      ]),
    ).toBe("Theo está abrindo a skill Revisão de PR…");
    expect(activityText(t, [{ id: "a", type: "agent", name: "Theo", activity: toolActivity("load_skill") }])).toBe(
      "Theo está consultando uma skill…",
    );
  });
});
