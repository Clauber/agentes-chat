import { afterEach, describe, expect, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import type { Agent, ApiClient, Connection, MailAccount } from "@agenteschat/client";
import { act, cleanup, fireEvent, within } from "@testing-library/react";
import { connectorDialog, openConnection, toastAction, toasts } from "./catalog";
import { ADA_ID, createFakeApi, fakeMailOf, ORG_ID, seedState } from "./fake-api";
import { MAIL_PROVIDERS } from "./fakes/mail";
import { renderApp, screen, settle } from "./render";

afterEach(() => cleanup());

const click = (el: Element) => act(async () => fireEvent.click(el));
const flow = () => screen().getAllByRole("dialog").at(-1) as HTMLElement;
const FINANCE_ID = "00000000-0000-4000-8000-0000000000f1";
const ROUTINE = "Pagamentos com problema";

/** The workspace with a third agent, and one app just connected. */
function workspace(connector = "stripe") {
  const state = seedState({ connections: [] });
  const ada = state.agents.find((a) => a.id === ADA_ID) as Agent;
  state.agents = [...state.agents, { ...ada, id: FINANCE_ID, name: "Contas", handle: "contas", role: "Financeiro" }];
  state.connections = [
    {
      id: `conn-${connector}`,
      connector,
      label: connector,
      serverUrl: `https://mcp.${connector}.example/`,
      authType: "oauth",
      accountLabel: "acme",
      tokenExpiresAt: null,
      createdAt: new Date().toISOString(),
      revokedAt: null,
    } as Connection,
  ];
  return { state, api: createFakeApi(state) };
}

/** Back from the app's sign-in: connecting ends with one notice (and the routine the app brings, started). */
async function connected(api: ApiClient, connector = "stripe") {
  await renderApp(`/org/${ORG_ID}/settings/connectors?connected=${connector}`, { api });
  await settle(10);
}

const made = async (api: ApiClient) => (await api.routines.list(ORG_ID)).filter((r) => r.name === ROUTINE);
/** The connection's routine row, in its dialog. */
const routineSwitch = () =>
  within(connectorDialog() as HTMLElement).getByRole("switch", { name: "Me avise de problemas com pagamentos" });

describe("the routine an app brings, started as it connects (ADR 0242)", () => {
  test("made in my DM with the first agent that may run it and started at once; the one notice says so, with Ajustar", async () => {
    const { api } = workspace();
    await connected(api);
    const [routine, ...more] = await made(api);
    expect(more).toHaveLength(0);
    expect(routine).toMatchObject({
      agentId: ADA_ID,
      target: { type: "dm" },
      report: "when_new",
      state: "running",
    });
    expect(routine?.trigger.type).toBe("schedule");
    // Connecting says it in its own notice: no second one, nothing to undo there.
    expect(toasts()).toEqual([`stripe conectado.Ada já começou a rotina ${ROUTINE}.Ajustar`]);
    expect(screen().queryByRole("button", { name: "Desfazer" })).toBeNull();
    // Its dialog has it on, with who runs it and when.
    await toastAction("Ajustar");
    expect(routineSwitch().getAttribute("aria-checked")).toBe("true");
    expect(routineSwitch().closest(".ac-setrow")?.textContent).toContain("Ada · De segunda a sexta");
  });

  test("while the routines come, nothing is said yet; then the routine and its notice", async () => {
    const { api } = workspace();
    const list = api.routines.list;
    let arrive = () => {};
    const arrived = new Promise<void>((resolve) => {
      arrive = resolve;
    });
    api.routines.list = async (orgId) => {
      await arrived;
      return list(orgId);
    };
    await connected(api);
    expect(toasts()).toEqual([]);
    api.routines.list = list;
    expect(await made(api)).toHaveLength(0);

    await act(async () => arrive());
    await settle(8);
    expect(await made(api)).toHaveLength(1);
    expect(toasts()).toEqual([`stripe conectado.Ada já começou a rotina ${ROUTINE}.Ajustar`]);
  });

  test("its switch in the connection's dialog asks before the pause that ends its first run, and turns it back on", async () => {
    const { api } = workspace();
    await connected(api);
    await toastAction("Ajustar");
    await click(routineSwitch());
    const ask = screen().getByRole("dialog", { name: `Pausar “${ROUTINE}”?` });
    expect((await made(api))[0]?.active).toBe(true);
    await click(within(ask).getByRole("button", { name: "Pausar" }));
    await settle(6);
    expect((await made(api))[0]?.active).toBe(false);
    expect(routineSwitch().getAttribute("aria-checked")).toBe("false");
    await click(routineSwitch());
    await settle(6);
    expect((await made(api))[0]?.active).toBe(true);
    expect(routineSwitch().getAttribute("aria-checked")).toBe("true");
  });

  test("its switch is off limits to who may not change the routine", async () => {
    const { api } = workspace();
    await connected(api);
    const list = api.routines.list;
    api.routines.list = async (orgId) => (await list(orgId)).map((r) => ({ ...r, canManage: false }));
    await toastAction("Ajustar");
    await settle(6);
    expect(routineSwitch()).toHaveProperty("disabled", true);
  });

  test("not made (connected before, or taken back): the row says who would run it, and its switch makes it, with Undo", async () => {
    const { api } = workspace();
    await renderApp(`/org/${ORG_ID}/settings/connectors`, { api });
    await settle(8);
    await openConnection("stripe");
    expect(routineSwitch().getAttribute("aria-checked")).toBe("false");
    expect(routineSwitch().closest(".ac-setrow")?.textContent).toContain(
      "De segunda a sexta, às 10:00, Ada te manda uma mensagem direta com as recusas, os reembolsos e as contestações.",
    );
    await click(routineSwitch());
    await settle(8);
    const [routine] = await made(api);
    expect(routine).toMatchObject({ agentId: ADA_ID, target: { type: "dm" }, state: "running" });
    expect(document.body.textContent).toContain(`Rotina criada: ${ROUTINE}`);
    expect(document.body.textContent).toContain("Ada já começou: o primeiro resumo chega por mensagem direta.");
    expect(routineSwitch().getAttribute("aria-checked")).toBe("true");

    await click(screen().getByRole("button", { name: "Desfazer" }));
    await settle(6);
    expect(await made(api)).toHaveLength(0);
    expect(document.body.textContent).toContain("Rotina desfeita");
  });

  test("never made twice: a routine of that name is already there", async () => {
    const { api } = workspace();
    await api.routines.create(ORG_ID, {
      name: ROUTINE,
      agentId: ADA_ID,
      prompt: "Olhe os pagamentos.",
      target: { type: "dm" },
      trigger: { type: "schedule", phrase: "toda segunda às 9h" },
    });
    await connected(api);
    expect(await made(api)).toHaveLength(1);
    expect(toasts()).toHaveLength(1);
    expect(toasts()[0]).not.toContain("já começou");
    // The row is the one there, on.
    await toastAction("Ajustar");
    expect(routineSwitch().getAttribute("aria-checked")).toBe("true");
  });

  test("an app that brings no routine: no routine, no row", async () => {
    const { api } = workspace("notion");
    const before = (await api.routines.list(ORG_ID)).length;
    await connected(api, "notion");
    expect(await api.routines.list(ORG_ID)).toHaveLength(before);
    expect(toasts()).toEqual(["notion conectado.Todos os agentes podem usar.Ajustar"]);
    await toastAction("Ajustar");
    expect(within(connectorDialog() as HTMLElement).queryByRole("switch")).toBeNull();
  });
});

describe("a mailbox's routine, where its readers are chosen", () => {
  function mailbox() {
    const { state, api } = workspace();
    state.connections = [];
    const ada = state.agents.find((a) => a.id === ADA_ID);
    if (ada) ada.ownerUserId = state.me?.user.id ?? null;
    const mail = fakeMailOf.get(api);
    if (!mail) throw new Error("no mail fake");
    mail.providers = structuredClone(MAIL_PROVIDERS);
    mail.accounts = [
      {
        id: "mail-1",
        provider: "gmail",
        via: "composio",
        preset: null,
        address: "vendas@acme.example",
        offActions: [],
        askActions: [],
        aliases: [],
        defaultFrom: null,
        label: "vendas@acme.example",
        status: "active",
        lastError: null,
        createdAt: new Date().toISOString(),
        ownerUserId: state.me?.user.id ?? null,
        agents: [],
      } as MailAccount,
    ];
    return { state, api };
  }

  test("starts with the agent picked as the mailbox connects, and its own notice takes it back", async () => {
    const { api } = mailbox();
    await renderApp(`/org/${ORG_ID}/settings/connectors?mail=connected&account=mail-1`, { api });
    await settle(8);
    expect(screen().getByRole("dialog", { name: "Qual agente vai usar?" }).textContent).toContain(
      "vendas@acme.example conectado",
    );
    await click(within(flow()).getByRole("button", { name: "Pronto" }));
    await settle(8);
    const [routine] = (await api.routines.list(ORG_ID)).filter((r) => r.name === "E-mails que pedem resposta");
    expect(routine).toMatchObject({ agentId: ADA_ID, target: { type: "dm" } });
    expect(routine?.prompt).toContain("Só a caixa vendas@acme.example.");
    await click(screen().getByRole("button", { name: "Desfazer" }));
    await settle(4);
    expect(await api.routines.list(ORG_ID)).not.toContainEqual(
      expect.objectContaining({ name: "E-mails que pedem resposta" }),
    );
  });

  test("Pronto waits for the routines, so the one shown is never left out", async () => {
    const { api } = mailbox();
    const list = api.routines.list;
    let arrive = () => {};
    const slow = new Promise<void>((done) => {
      arrive = done;
    });
    api.routines.list = async (...args) => {
      await slow;
      return list(...args);
    };
    await renderApp(`/org/${ORG_ID}/settings/connectors?mail=connected&account=mail-1`, { api });
    await settle(8);
    const done = () => within(flow()).getByRole("button", { name: "Pronto" });
    expect(done().hasAttribute("disabled")).toBe(true);
    await act(async () => arrive());
    await settle(4);
    expect(done().hasAttribute("disabled")).toBe(false);
  });

  test("switched off as it connected: Ajustar keeps it off, and Continuar makes none", async () => {
    const { api } = mailbox();
    await renderApp(`/org/${ORG_ID}/settings/connectors?mail=connected&account=mail-1`, { api });
    await settle(8);
    const routineSwitch = () => within(flow()).getByRole("switch", { name: "Me diga quais e-mails pedem resposta" });
    await click(routineSwitch());
    await click(within(flow()).getByRole("button", { name: "Pronto" }));
    await settle(6);
    await click(screen().getByRole("button", { name: "Ajustar" }));
    await settle(4);
    expect(routineSwitch().getAttribute("aria-checked")).toBe("false");
    await click(within(flow()).getByRole("button", { name: "Continuar" }));
    await settle(8);
    expect((await api.routines.list(ORG_ID)).some((r) => r.name === "E-mails que pedem resposta")).toBe(false);
  });

  test("not made as it connected: Quem pode usar offers it, off until an agent there may read the mailbox", async () => {
    const { api } = mailbox();
    await renderApp(`/org/${ORG_ID}/settings/connectors?mail=connected&account=mail-1`, { api });
    await settle(8);
    await click(within(flow()).getByRole("button", { name: "Ninguém por enquanto" }));
    await settle(4);
    await click(screen().getByRole("button", { name: "Ajustar" }));
    await settle(4);
    const who = screen().getByRole("dialog", { name: "Quem pode usar vendas@acme.example" });
    const routineSwitch = () => within(who).getByRole("switch", { name: "Me diga quais e-mails pedem resposta" });
    expect(routineSwitch().getAttribute("aria-checked")).toBe("false");
    expect(routineSwitch().hasAttribute("disabled")).toBe(true);
    expect(who.textContent).toContain("o agente que você escolher te manda uma mensagem direta com eles");
    await click(
      within(within(who).getByRole("radiogroup", { name: "Nível de Ada" })).getByRole("radio", { name: "Ler" }),
    );
    expect(routineSwitch().getAttribute("aria-checked")).toBe("true");
    expect(who.textContent).toContain("Ada te manda uma mensagem direta com eles");
    // Only who reads it may run it.
    expect(within(who).getByRole("combobox", { name: "Quem faz" }).textContent).toContain("Ada");
    await click(within(who).getByRole("button", { name: "Continuar" }));
    await settle(8);
    expect(await api.routines.list(ORG_ID)).toContainEqual(
      expect.objectContaining({ name: "E-mails que pedem resposta", agentId: ADA_ID }),
    );
  });
});
