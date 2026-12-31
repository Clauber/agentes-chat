import { afterEach, describe, expect, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import {
  type ApiClient,
  type DashboardLayoutInput,
  keys,
  type Mission,
  type Routine,
  type StartChoice,
  type WorkingRun,
} from "@agenteschat/client";
import { WORKING_POLL_MS } from "@agenteschat/client/lib/working";
import { act, cleanup, fireEvent, within } from "@testing-library/react";
import { wideParts } from "@/components/home/HomePanel";
import { showWorkspace } from "@/lib/start";
import {
  ADA_ID,
  ATLAS_ID,
  createFakeApi,
  ENG_ID,
  type FakeState,
  fakeDashboardsOf,
  GENERAL_ID,
  LODI_ID,
  ORG_ID,
  seedState,
  withRightHand,
} from "./fake-api";
import type { FakeDashboards } from "./fakes/dashboards";
import { notification } from "./fakes/notifications";
import { pick } from "./new-agent-flow";
import { renderApp, screen, settle } from "./render";

afterEach(() => {
  cleanup();
  localStorage.clear();
});

const click = (el: Element) => act(async () => fireEvent.click(el));
const ago = (m: number) => new Date(Date.now() - m * 60_000).toISOString();
const soon = (m: number) => new Date(Date.now() + m * 60_000).toISOString();

const mission = (over: Partial<Mission> = {}): Mission => ({
  id: "mi-1",
  threadId: "t-mission",
  channelId: ENG_ID,
  agentId: ADA_ID,
  ownerId: "u-walter",
  executor: "claude",
  title: "Landing nova",
  goal: "Uma landing nova para o lançamento.",
  findings: [],
  openQuestion: null,
  status: "active",
  repoDir: "",
  resumeTasks: true,
  commandApproval: "low_risk_auto",
  plan: { version: 1, done: 2, total: 5, waiting: 0, doing: 1, items: [] },
  pending: { decisions: 2, provisional: 0, reviews: 0, suggestions: 0, joinRequests: 0, commands: 0 },
  joinRequested: false,
  runningTasks: 1,
  machine: null,
  needsComputer: false,
  role: "owner",
  canAct: true,
  canManage: true,
  createdAt: ago(600),
  startedAt: ago(500),
  pausedAt: null,
  closedAt: null,
  closeReason: null,
  wikiPageId: null,
  ...over,
});

const routine = (over: Partial<Routine> & Pick<Routine, "id" | "name">): Routine => ({
  agentId: ATLAS_ID,
  prompt: "Resume a semana.",
  target: { type: "channel", channelId: ENG_ID },
  trigger: {
    type: "schedule",
    phrase: null,
    rule: { freq: "daily", times: ["18:00"], timezone: "America/Sao_Paulo" },
    cron: "0 18 * * *",
    timezone: "America/Sao_Paulo",
    description: "Todos os dias, às 18:00",
  },
  active: true,
  nextRunAt: soon(90),
  createdAt: ago(60 * 24),
  access: "read",
  report: "when_new",
  pausedReason: null,
  failuresInRow: 0,
  state: "active",
  waitingFor: null,
  brain: { kind: "model", machineName: null },
  health: { ok: 0, silent: 0, failed: 0, skipped: 0, missed: 0, total: 0 },
  canSeeDetails: true,
  canManage: true,
  lastRun: null,
  recentRuns: [],
  usage: { runs: 0, tokens: 0, costNanoUsd: 0, billedTo: "api" },
  ...over,
});

/** The fake backend with what Início reads that it doesn't fill by itself: the runs at work, missions and routines. */
function backend(
  state: FakeState,
  extra: { runs?: WorkingRun[]; waiting?: Mission[]; active?: Mission[]; routines?: Routine[] } = {},
): ApiClient {
  const base = createFakeApi(state);
  const api: ApiClient = {
    ...base,
    working: { list: async () => structuredClone(extra.runs ?? []) },
    missions: {
      ...base.missions,
      list: async (_orgId, query = {}) => {
        const missions =
          query.status === "waiting_you"
            ? (extra.waiting ?? [])
            : query.status === "active"
              ? (extra.active ?? [])
              : [];
        return structuredClone({
          missions,
          counts: { active: extra.active?.length ?? 0, waitingYou: extra.waiting?.length ?? 0, closed: 0 },
        });
      },
    },
    routines: { ...base.routines, list: async () => structuredClone(extra.routines ?? []) },
  };
  const boards = fakeDashboardsOf.get(base);
  if (boards) fakeDashboardsOf.set(api, boards);
  return api;
}

/** A busy workspace: things waiting on me, an agent at work with its line, one finished, a routine coming. */
function busy() {
  const state = seedState({
    agentStatuses: [
      {
        agentId: ADA_ID,
        presence: "busy",
        status: {
          by: "self",
          text: "Revisando o PR #12",
          kind: null,
          subject: null,
          emoji: null,
          icon: "gitPull",
          until: null,
        },
        activeAt: ago(0),
      },
      { agentId: ATLAS_ID, presence: "online", status: null, activeAt: ago(3) },
    ],
  });
  state.notifications = [
    notification({
      id: "n-approval",
      kind: "approval",
      waiting: true,
      actors: [{ type: "agent", id: ADA_ID }],
      source: { approvalId: "ap-merge", channelId: ENG_ID },
      latest: { title: "Publicar o post no LinkedIn", expiresAt: soon(120) },
      updatedAt: ago(5),
    }),
    notification({
      id: "n-question",
      kind: "agent_question",
      waiting: true,
      actors: [{ type: "agent", id: ATLAS_ID }],
      source: { channelId: ENG_ID, questionId: "q-1" },
      latest: { text: "Qual tom uso no e-mail?" },
      updatedAt: ago(12),
    }),
    notification({
      id: "n-mention",
      kind: "mention",
      actors: [{ type: "user", id: "u-joao" }],
      source: { channelId: ENG_ID, messageId: "m-1" },
      latest: { text: "@walter olha o deploy" },
      updatedAt: ago(20),
    }),
    notification({
      id: "n-finished",
      kind: "mission_finished",
      actors: [{ type: "agent", id: ADA_ID }],
      source: { missionId: "mi-old", threadId: "t-old", label: "Corrige o login" },
      updatedAt: ago(90),
    }),
  ];
  const run = (over: Partial<WorkingRun> & Pick<WorkingRun, "runId" | "agentId" | "status">): WorkingRun => ({
    channelId: ENG_ID,
    channelKind: "channel",
    channelName: "eng",
    threadId: null,
    startedAt: ago(3),
    createdAt: ago(3),
    label: null,
    ...over,
  });
  const api = backend(state, {
    runs: [
      run({ runId: "r-ada", agentId: ADA_ID, status: "running", label: "Corrige o login" }),
      // Stopped on my ok: it waits on me, so it isn't "working".
      run({ runId: "r-atlas", agentId: ATLAS_ID, status: "waiting_approval", threadId: "t-2" }),
    ],
    waiting: [mission()],
    routines: [routine({ id: "rt-week", name: "Relatório semanal" })],
  });
  return { state, api };
}

const section = (name: string) => screen().getByRole("region", { name });
const rows = (name: string) => within(section(name)).getAllByRole("listitem");

describe("Início", () => {
  test("an empty panel is its heading and one line", async () => {
    const state = seedState();
    state.notifications = [];
    await renderApp(`/org/${ORG_ID}/home`, { api: backend(state) });
    await settle(6);
    expect(within(section("Esperando você")).getByText("Tudo em dia")).toBeTruthy();
    expect(within(section("Trabalhando agora")).getByText("Nenhum agente trabalhando agora")).toBeTruthy();
    for (const name of ["Esperando você", "Trabalhando agora"])
      expect(within(section(name)).queryByRole("list")).toBeNull();
  });

  test("the empty message waits for an answer", async () => {
    const api = backend(seedState({ agents: [] }));
    const runs = Promise.withResolvers<WorkingRun[]>();
    api.working = { list: () => runs.promise };
    await renderApp(`/org/${ORG_ID}/home`, { api });
    await settle(5);
    const working = within(section("Trabalhando agora"));
    expect(working.queryByText("Nenhum agente trabalhando agora")).toBeNull();
    await act(async () => runs.resolve([]));
    await settle(4);
    expect(working.getByText("Nenhum agente trabalhando agora")).toBeTruthy();
  });

  test("what waits on me first, then who works, what got done and what comes next", async () => {
    const { api, state } = busy();
    const { router, services } = await renderApp(`/org/${ORG_ID}/home`, { api });
    await settle(4);
    expect(screen().getByRole("heading", { level: 1 }).textContent).toMatch(/^(Bom dia|Boa tarde|Boa noite), Walter$/);
    expect(document.querySelector(".ac-pagehead__meta")?.textContent).toBe(
      "2 coisas esperando você · 1 agente trabalhando",
    );
    expect(
      within(screen().getByRole("navigation", { name: "Navegação do workspace" })).getByRole("link", {
        name: "Início",
      }),
    ).toBeTruthy();

    // Each waiting thing: who and what, the exact request, and its one button. A mention is news, not a request: it is
    // in the inbox.
    const waiting = rows("Esperando você").map((r) => r.textContent ?? "");
    expect(waiting).toHaveLength(2);
    expect(waiting[0]).toContain("Atlas fez uma pergunta");
    expect(waiting[0]).toContain("Qual tom uso no e-mail?");
    expect(waiting[0]).toEndWith("Responder");
    expect(waiting[1]).toContain("Ada quer fazer um merge");
    expect(waiting[1]).toContain("Publicar o post no LinkedIn");
    // When it was asked, never the time left (ADR 0273).
    expect(waiting[1]).not.toContain("para decidir");
    expect(waiting[1]).toEndWith("Revisar");
    // A mission waiting on me isn't listed here since missions were retired: its thread says it.
    expect(waiting.join()).not.toContain("Landing nova");
    expect(screen().queryByText(/@walter olha o deploy/)).toBeNull();

    // Ada works, with her own line, where and since when; Atlas waits on me, so he isn't working.
    const working = rows("Trabalhando agora");
    expect(working).toHaveLength(1);
    expect(working[0]?.textContent).toContain("Ada");
    // Its line after our icon, never an emoji (ADR 0084, addendum of 2026-12-13).
    expect(working[0]?.textContent).toContain("Revisando o PR #12");
    expect(working[0]?.querySelector(".home-row__sub .home-row__sub-icon")).not.toBeNull();
    expect(working[0]?.textContent).toContain("#eng · há 3 min");
    expect(
      within(working[0] as HTMLElement)
        .getByRole("link")
        .getAttribute("href"),
    ).toBe(`/org/${ORG_ID}/c/${ENG_ID}`);
    // Runs start and end in conversations Início doesn't follow: it asks who works again on its own.
    const every = services.queryClient
      .getQueryCache()
      .find({ queryKey: keys.working(ORG_ID) })
      ?.observers.map((o) => o.options.refetchInterval);
    expect(every).toContain(WORKING_POLL_MS);

    const done = rows("Desde a sua última visita");
    expect(done.map((r) => r.textContent)).toEqual([expect.stringContaining("Ada terminou uma missão")]);
    expect(done[0]?.textContent).toContain("Corrige o login");

    const coming = rows("Próximas rotinas");
    expect(coming[0]?.textContent).toContain("Relatório semanal");
    expect(coming[0]?.textContent).toContain("Atlas");
    expect(
      within(coming[0] as HTMLElement)
        .getByRole("link")
        .getAttribute("href"),
    ).toBe(`/org/${ORG_ID}/routines?open=rt-week`);

    // Everything is set up here: no way back to a checklist, no calm line.
    expect(document.querySelector(".home-steps")).toBeNull();
    expect(screen().queryByText("Tudo em dia")).toBeNull();

    // A row opens where the inbox would, and reads the item.
    await click(within(rows("Esperando você")[1] as HTMLElement).getByRole("button"));
    await settle();
    // A request is decided in the inbox (ADR 0218), which opens on it.
    expect(router.state.location.pathname).toBe(`/org/${ORG_ID}/notifications`);
    expect(router.state.location.search).toEqual({ approval: "ap-merge" });
    expect(state.calls).toContainEqual({ method: "notifications.read", args: [ORG_ID, "n-approval", true] });
  });

  test("while Lodi's first-run checklist has a row left: the greeting's line leads back to it, never a second list (ADR 0155 §6)", async () => {
    const state = withRightHand(seedState({ agents: [] }), { setup: { role: null, done: [] } });
    state.members = state.members.filter((m) => m.userId === "u-walter");
    state.connections = [];
    const { router } = await renderApp(`/org/${ORG_ID}/home`, { api: backend(state) });
    await settle(6);
    // The card's three rows (ADR 0162): an AI, apps, people. No line of its own: one title, the greeting's.
    expect(document.querySelector(".ac-pagehead__meta")?.textContent).toBe(
      "Seu workspace está pronto. Primeiros passos · 1 de 3",
    );
    const line = document.querySelector(".ac-pagehead__meta .home-steps") as HTMLElement;
    expect(line.textContent).toBe("Primeiros passos · 1 de 3");
    expect(screen().queryByRole("region", { name: "Primeiros passos" })).toBeNull();
    for (const empty of ["Desde a sua última visita", "Próximas rotinas"])
      expect(screen().queryByRole("region", { name: empty })).toBeNull();
    await click(line);
    await settle(4);
    expect(router.state.location.pathname).toBe(`/org/${ORG_ID}/dm/agent/${LODI_ID}`);
  });

  test("no way back for a member, nor once the checklist is done or gone", async () => {
    const member = withRightHand(seedState(), { setup: { role: null, done: [] } });
    const org = member.me?.organizations[0];
    if (org) org.role = "member";
    await renderApp(`/org/${ORG_ID}/home`, { api: backend(member) });
    await settle(4);
    expect(document.querySelector(".home-steps")).toBeNull();
    cleanup();
    await renderApp(`/org/${ORG_ID}/home`, { api: backend(withRightHand(seedState())) });
    await settle(4);
    expect(document.querySelector(".home-steps")).toBeNull();
  });

  test("asking an agent sends the message in its DM, which opens with it", async () => {
    const state = seedState();
    const { router } = await renderApp(`/org/${ORG_ID}/home`, { api: backend(state) });
    await settle(4);
    const ask = screen().getByRole("region", { name: "Peça a um agente" });
    await pick(within(ask).getByRole("combobox", { name: "Agente" }), "Atlas");
    const box = within(ask).getByRole("textbox", { name: "Mensagem para o Atlas" });
    await act(async () => fireEvent.change(box, { target: { value: "Resume a semana" } }));
    await act(async () => fireEvent.keyDown(box, { key: "Enter" }));
    await settle(4);
    expect(state.calls.find((c) => c.method === "dms.open")?.args).toEqual([ORG_ID, { agentId: ATLAS_ID }]);
    const post = state.calls.find((c) => c.method === "chat.post");
    expect(post?.args[2]).toMatchObject({ body: "Resume a semana" });
    expect(router.state.location.pathname).toBe(`/org/${ORG_ID}/dm/agent/${ATLAS_ID}`);
  });
});

describe("choosing what Início shows (ADR 0135, addendum of 2026-12-30)", () => {
  const WAITING = "Esperando você";
  const WORKING = "Trabalhando agora";
  const DONE = "Desde a sua última visita";
  const ROUTINES = "Próximas rotinas";

  const openHome = async (api: ApiClient) => {
    const view = await renderApp(`/org/${ORG_ID}/home`, { api });
    await settle(6);
    return view;
  };
  /** The page's parts by name, in the order they show. */
  const shown = () =>
    [...document.querySelectorAll(".home-parts > [data-part]")].map((el) => el.getAttribute("aria-label"));
  const setupButton = () => screen().getByRole("button", { name: "Personalizar" });
  const setup = () => within(screen().getByRole("dialog", { name: "Personalizar o Início" }));
  const partSwitch = (name: string) => setup().getByRole("switch", { name: new RegExp(`^${name}`) });
  const listed = () =>
    setup()
      .getAllByRole("listitem")
      .map((li) => li.querySelector("label")?.firstChild?.textContent);
  /** One item of a panel's own ⋯. */
  const panelPick = async (panel: string, item: string) => {
    const more = within(section(panel)).getByRole("button", { name: `Mais: ${panel}` });
    await act(async () => fireEvent.pointerDown(more, { button: 0, ctrlKey: false }));
    await settle(2);
    await click(within(screen().getByRole("menu")).getByRole("menuitem", { name: item }));
    await settle(4);
  };
  const savedTiles = (state: FakeState) => {
    const save = state.calls.findLast((c) => c.method === "dashboards.saveLayout");
    return (save?.args[2] as DashboardLayoutInput | undefined)?.tiles;
  };

  test("a panel is put away from its own ⋯, comes back with Undo, and stays away for good", async () => {
    const { api, state } = busy();
    await openHome(api);
    expect(shown()).toEqual([WAITING, WORKING, DONE, ROUTINES]);
    await panelPick(WORKING, "Ocultar do Início");
    expect(shown()).toEqual([WAITING, DONE, ROUTINES]);
    expect(savedTiles(state)?.filter((x) => x.hidden)).toEqual([{ key: "working", position: 2, hidden: true }]);
    // Its ⋯ went with it: the focus is on what brings it back.
    expect(document.activeElement).toBe(setupButton());
    expect(screen().getByText("“Trabalhando agora” saiu do Início")).toBeTruthy();
    await click(screen().getByRole("button", { name: "Desfazer" }));
    await settle(4);
    expect(shown()).toEqual([WAITING, WORKING, DONE, ROUTINES]);

    await panelPick(DONE, "Ocultar do Início");
    cleanup();
    // Another browser of mine: kept on my home board, not here.
    localStorage.clear();
    await openHome(api);
    expect(shown()).toEqual([WAITING, WORKING, ROUTINES]);
  });

  test("Personalizar shows and hides each part, moves it by its keys and goes back to the usual order", async () => {
    const { api } = busy();
    await openHome(api);
    await click(setupButton());
    await settle(2);
    expect(listed()).toEqual(["Continuar de onde parou", WAITING, WORKING, "Widgets", DONE, ROUTINES]);
    expect(setup().queryByRole("button", { name: "Restaurar o padrão" })).toBeNull();
    // On, with nothing in it yet: said here, or the switch would seem to do nothing.
    expect(partSwitch("Widgets").getAttribute("aria-checked")).toBe("true");
    expect(partSwitch("Widgets").closest("li")?.textContent).toContain("Aparece quando tiver algo");
    expect(partSwitch(WAITING).closest("li")?.textContent).not.toContain("Aparece quando tiver algo");

    await click(partSwitch(WAITING));
    await settle(4);
    expect(shown()).toEqual([WORKING, DONE, ROUTINES]);
    // Its place is kept: shown again, it is where it was.
    await click(partSwitch(WAITING));
    await settle(4);
    expect(shown()).toEqual([WAITING, WORKING, DONE, ROUTINES]);

    const grip = setup().getByRole("button", { name: `Arraste para mover ${ROUTINES}` });
    grip.focus();
    for (let i = 0; i < 4; i++) {
      await act(async () => fireEvent.keyDown(document.activeElement as Element, { key: "ArrowUp" }));
      await settle(3);
    }
    expect(listed()).toEqual(["Continuar de onde parou", ROUTINES, WAITING, WORKING, "Widgets", DONE]);
    expect(shown()).toEqual([ROUTINES, WAITING, WORKING, DONE]);

    await click(partSwitch(DONE));
    await settle(4);
    await click(setup().getByRole("button", { name: "Restaurar o padrão" }));
    await settle(4);
    expect(shown()).toEqual([WAITING, WORKING, DONE, ROUTINES]);
    expect(setup().queryByRole("button", { name: "Restaurar o padrão" })).toBeNull();
  });

  test("a panel's ⋯ opens Personalizar, where it can be brought back", async () => {
    const { api } = busy();
    await openHome(api);
    await panelPick(WAITING, "Personalizar o Início");
    expect(partSwitch(WAITING)).toBeTruthy();
  });

  test("a panel's ⋯ does the same while the widgets are being organized", async () => {
    const { api } = busy();
    const boards = fakeDashboardsOf.get(api) as FakeDashboards;
    const home = boards.addBoard({ kind: "home" });
    boards.addWidget(home.id, { agentId: ADA_ID, title: "Vendas hoje", spec: { kind: "kpi", value: 42 } });
    await openHome(api);
    const head = within(document.querySelector(".ac-pagehead") as HTMLElement);
    await act(async () => fireEvent.pointerDown(head.getByRole("button", { name: "Mais opções" }), { button: 0 }));
    await settle(2);
    await click(screen().getByRole("menuitem", { name: "Organizar widgets" }));
    await settle(4);

    // Put away, it leaves the focus on what the header has now, and the widgets go on being organized.
    await panelPick(WORKING, "Ocultar do Início");
    expect(shown()).toEqual([WAITING, "Meu Início", DONE, ROUTINES]);
    expect(document.activeElement).toBe(head.getByRole("button", { name: "Pronto" }));

    // The list opens at once, not when the person ends Organize themselves.
    await panelPick(WAITING, "Personalizar o Início");
    expect(partSwitch(WORKING).getAttribute("aria-checked")).toBe("false");
    expect(screen().queryByRole("button", { name: "Pronto", hidden: true })).toBeNull();
  });

  test("the widgets put away take their own actions off the header; one opened by its address still opens", async () => {
    const { api } = busy();
    const boards = fakeDashboardsOf.get(api) as FakeDashboards;
    const home = boards.addBoard({ kind: "home" });
    const sales = boards.addWidget(home.id, {
      agentId: ADA_ID,
      title: "Vendas hoje",
      spec: { kind: "kpi", value: 42 },
    });
    await openHome(api);
    expect(shown()).toEqual([WAITING, WORKING, "Meu Início", DONE, ROUTINES]);
    await click(setupButton());
    await settle(2);
    await click(partSwitch("Widgets"));
    await settle(4);
    expect(shown()).toEqual([WAITING, WORKING, DONE, ROUTINES]);
    expect(screen().queryByRole("button", { name: "Adicionar widget", hidden: true })).toBeNull();
    cleanup();
    await renderApp(`/org/${ORG_ID}/home?widget=${sales.id}`, { api });
    await settle(8);
    expect(screen().getByRole("dialog", { name: "Vendas hoje" })).toBeTruthy();
  });

  test("what I put away never shows while my choice is on its way", async () => {
    const { api } = busy();
    await openHome(api);
    await panelPick(WAITING, "Ocultar do Início");
    cleanup();
    const { promise, resolve } = Promise.withResolvers<void>();
    const { home } = api.dashboards;
    api.dashboards.home = async (orgId) => {
      await promise;
      return home(orgId);
    };
    await openHome(api);
    expect(shown()).toEqual([]);
    await act(async () => resolve());
    await settle(4);
    expect(shown()).toEqual([WORKING, DONE, ROUTINES]);
  });

  test("a choice that didn't load says so over another dashboard's widgets, and comes back with a new try", async () => {
    const { api } = busy();
    const boards = fakeDashboardsOf.get(api) as FakeDashboards;
    boards.homeDashboardId = boards.addBoard({ title: "Vendas" }).id;
    await openHome(api);
    await panelPick(WAITING, "Ocultar do Início");
    cleanup();
    const { home } = api.dashboards;
    api.dashboards.home = async () => {
      throw new Error("Offline");
    };
    await openHome(api);
    expect(shown()).toEqual([WAITING, WORKING, DONE, ROUTINES]);
    const failed = () => screen().queryByText("Não deu para carregar suas escolhas agora.");
    expect(failed()).toBeTruthy();
    const { promise, resolve } = Promise.withResolvers<void>();
    api.dashboards.home = async (orgId) => {
      await promise;
      return home(orgId);
    };
    await click(screen().getByRole("button", { name: "Tentar de novo" }));
    // What waits on me stays in sight while it is asked again.
    expect(shown()).toEqual([WAITING, WORKING, DONE, ROUTINES]);
    await act(async () => resolve());
    await settle(4);
    expect(shown()).toEqual([WORKING, DONE, ROUTINES]);
    expect(failed()).toBeNull();
  });

  test("a refused change goes back to how it was and says so", async () => {
    const { api } = busy();
    api.dashboards.saveLayout = async () => {
      throw new Error("Offline");
    };
    await openHome(api);
    await panelPick(WAITING, "Ocultar do Início");
    expect(shown()).toEqual([WAITING, WORKING, DONE, ROUTINES]);
    expect(document.querySelector(".ac-toast--error")).not.toBeNull();
  });

  test("a workspace being deleted offers nothing to change", async () => {
    const { api, state } = busy();
    const org = state.me?.organizations[0];
    if (org) org.deletion = { dueAt: soon(8640), requestedAt: ago(60), requestedBy: { id: "u-joao", name: "João" } };
    await openHome(api);
    expect(shown()).toContain(WAITING);
    expect(screen().queryByRole("button", { name: "Personalizar" })).toBeNull();
    expect(screen().queryByRole("button", { name: `Mais: ${WAITING}` })).toBeNull();
  });

  test("the greeting's counts and each panel's See all lead to the whole list", async () => {
    const { api, state } = busy();
    const waits = state.notifications ?? [];
    // Two more: the mission waiting on me isn't listed here since missions were retired.
    for (const id of ["n-approval-2", "n-approval-3"])
      if (waits[0]) waits.push({ ...waits[0], id, updatedAt: ago(40) });
    const { router } = await openHome(api);
    const meta = within(document.querySelector(".ac-pagehead__meta") as HTMLElement);
    expect(meta.getByRole("link", { name: "1 agente trabalhando" }).getAttribute("href")).toBe(
      `/org/${ORG_ID}/task-manager`,
    );
    expect(
      within(section(WORKING))
        .getByRole("link", { name: `Ver tudo: ${WORKING}` })
        .getAttribute("href"),
    ).toBe(`/org/${ORG_ID}/task-manager`);
    // Four wait and three show: the count says how many, the link where the rest is.
    expect(rows(WAITING)).toHaveLength(3);
    expect(within(section(WAITING)).getByRole("heading").textContent).toBe(`${WAITING}4`);
    await click(within(section(WAITING)).getByRole("link", { name: `Ver tudo: ${WAITING}` }));
    await settle(4);
    expect(router.state.location.pathname).toBe(`/org/${ORG_ID}/notifications`);
    expect(router.state.location.search).toEqual({ filter: "waiting" });
  });

  test("two by two: of an odd run between the widgets, one takes the whole row", () => {
    const wide = (...parts: Parameters<typeof wideParts>[0]) => [...wideParts(parts)].sort();
    expect(wide("waiting", "working")).toEqual([]);
    expect(wide("waiting")).toEqual(["waiting"]);
    // Where I left off when it opens a line, else the last.
    expect(wide("recents", "waiting", "working")).toEqual(["recents"]);
    expect(wide("waiting", "recents", "working")).toEqual(["working"]);
    // The widgets are a row of their own, and start a new run.
    expect(wide("recents", "waiting", "widgets", "done")).toEqual(["done", "widgets"]);
    expect(wide()).toEqual([]);
  });
});

describe("what opens when the app starts", () => {
  const opening = async (start: StartChoice | undefined, prepare?: (state: FakeState) => void) => {
    const state = seedState();
    if (state.me?.organizations[0] && start) state.me.organizations[0].start = start;
    prepare?.(state);
    return renderApp("/", { api: backend(state) });
  };

  test("Início by default, a chosen channel, or where I left off", async () => {
    let { router } = await opening(undefined);
    expect(router.state.location.pathname).toBe(`/org/${ORG_ID}/home`);
    expect(screen().getByRole("region", { name: "Peça a um agente" })).toBeTruthy();
    cleanup();

    ({ router } = await opening({ page: "channel", channelId: ENG_ID }));
    expect(router.state.location.pathname).toBe(`/org/${ORG_ID}/c/${ENG_ID}`);
    cleanup();

    // The page this browser showed last in the workspace.
    localStorage.setItem("agentes.lastPlace", JSON.stringify({ [ORG_ID]: `/org/${ORG_ID}/wiki` }));
    ({ router } = await opening({ page: "last", channelId: null }));
    expect(router.state.location.pathname).toBe(`/org/${ORG_ID}/wiki`);
  });

  test("a channel I left, or a last place there, opens Início", async () => {
    const left = (state: FakeState) => {
      state.channels = state.channels.map((c) => (c.id === GENERAL_ID ? { ...c, isMember: false } : c));
    };
    let { router } = await opening({ page: "channel", channelId: GENERAL_ID }, left);
    expect(router.state.location.pathname).toBe(`/org/${ORG_ID}/home`);
    cleanup();
    localStorage.setItem("agentes.lastPlace", JSON.stringify({ [ORG_ID]: `/org/${ORG_ID}/c/${GENERAL_ID}` }));
    ({ router } = await opening({ page: "last", channelId: null }, left));
    expect(router.state.location.pathname).toBe(`/org/${ORG_ID}/home`);
  });

  test("a personal workspace opens on the last conversation, else on its right hand's", async () => {
    const personal = (state: FakeState) => {
      if (state.me?.organizations[0]) state.me.organizations[0].mode = "personal";
      withRightHand(state);
    };
    let { router } = await opening({ page: "home", channelId: null }, personal);
    await settle(4);
    expect(router.state.location.pathname).toBe(`/org/${ORG_ID}/dm/agent/${LODI_ID}`);
    cleanup();

    // A page that isn't a conversation doesn't count: still the right hand's.
    showWorkspace(null);
    localStorage.setItem("agentes.lastPlace", JSON.stringify({ [ORG_ID]: `/org/${ORG_ID}/wiki` }));
    ({ router } = await opening({ page: "home", channelId: null }, personal));
    await settle(4);
    expect(router.state.location.pathname).toBe(`/org/${ORG_ID}/dm/agent/${LODI_ID}`);
    cleanup();

    showWorkspace(null);
    localStorage.setItem("agentes.lastPlace", JSON.stringify({ [ORG_ID]: `/org/${ORG_ID}/c/${ENG_ID}` }));
    ({ router } = await opening({ page: "home", channelId: null }, personal));
    await settle(4);
    expect(router.state.location.pathname).toBe(`/org/${ORG_ID}/c/${ENG_ID}`);
    cleanup();

    // A chosen channel still wins.
    showWorkspace(null);
    ({ router } = await opening({ page: "channel", channelId: GENERAL_ID }, personal));
    expect(router.state.location.pathname).toBe(`/org/${ORG_ID}/c/${GENERAL_ID}`);
  });

  test("only when the workspace opens: inside it, its address is Início, and a link's request goes there too", async () => {
    const { router } = await opening({ page: "channel", channelId: ENG_ID });
    expect(router.state.location.pathname).toBe(`/org/${ORG_ID}/c/${ENG_ID}`);
    await act(() => router.navigate({ to: "/org/$orgId", params: { orgId: ORG_ID } }));
    await settle(4);
    expect(router.state.location.pathname).toBe(`/org/${ORG_ID}/home`);
    cleanup();

    // A new tab opens the email's link: the workspace opens, and the request still goes to Início.
    showWorkspace(null);
    const email = seedState();
    if (email.me?.organizations[0]) email.me.organizations[0].start = { page: "channel", channelId: ENG_ID };
    const link = await renderApp(`/org/${ORG_ID}?connect=ai`, { api: backend(email) });
    await settle();
    expect(link.router.state.location.pathname).toBe(`/org/${ORG_ID}/home`);
    expect(screen().getByRole("dialog", { name: "Conectar uma IA" })).toBeTruthy();
  });

  test("chosen in Settings › Account, not on Início, kept on the server for every device", async () => {
    const state = seedState();
    await renderApp(`/org/${ORG_ID}/home`, { api: backend(state) });
    await settle(4);
    expect(screen().queryByRole("combobox", { name: "Ao abrir o app" })).toBeNull();
    cleanup();
    await renderApp(`/org/${ORG_ID}/settings/account`, { api: backend(state) });
    await settle(4);
    const choice = screen().getByRole("combobox", { name: "Ao abrir o app" });
    expect(choice.textContent).toBe("Início");
    await pick(choice, "#eng");
    expect(state.calls).toContainEqual({
      method: "orgs.setStart",
      args: [ORG_ID, { page: "channel", channelId: ENG_ID }],
    });
    expect(state.me?.organizations[0]?.start).toEqual({ page: "channel", channelId: ENG_ID });
    expect(screen().getByRole("combobox", { name: "Ao abrir o app" }).textContent).toBe("#eng");
    await pick(screen().getByRole("combobox", { name: "Ao abrir o app" }), "Onde você parou");
    expect(state.me?.organizations[0]?.start).toEqual({ page: "last", channelId: null });
  });
});
