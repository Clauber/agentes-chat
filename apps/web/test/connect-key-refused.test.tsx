import { afterEach, describe, expect, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import { ApiError, type ConnectorDef } from "@agenteschat/client";
import { act, cleanup, fireEvent, within } from "@testing-library/react";
import { setNavigateAway } from "@/lib/navigate";
import { openService, openStore, pick, toasts } from "./catalog";
import { CATALOG, createFakeApi, ORG_ID, seedState } from "./fake-api";
import { renderApp, settle } from "./render";
import { told } from "./told";

afterEach(() => {
  cleanup();
  setNavigateAway(() => {});
});

const click = (el: Element) => act(async () => fireEvent.click(el));
const type = (el: Element, value: string) => act(async () => fireEvent.change(el, { target: { value } }));
const REFUSED = "Esta chave não foi aceita. Copie de novo ou crie outra.";
const UNCHECKED = "O serviço não respondeu, então não deu para conferir a chave. Tente de novo daqui a pouco.";
const NO_SERVER = "Não foi possível conectar ao servidor MCP. Confira o endereço e tente de novo.";

/** The store, and a server whose answer to a key is the last code put in `refusals` (none: it connects). */
async function store(extra: ConnectorDef[] = []) {
  const api = createFakeApi(seedState({ connections: [] }));
  if (extra.length > 0) {
    api.connectors.catalog = async () => ({ ...CATALOG, connectors: [...CATALOG.connectors, ...extra] });
  }
  const refusals: string[] = [];
  const answer = <A extends [string, { apiKey?: string }], R>(connect: (...args: A) => Promise<R>) =>
    (async (...args: A) => {
      const code = args[1].apiKey ? refusals.pop() : undefined;
      if (code) throw new ApiError(400, code, "The server's own words");
      return connect(...args);
    }) as (...args: A) => Promise<R>;
  api.customConnectors.connect = answer(api.customConnectors.connect);
  api.connectors.connectWithKey = answer(api.connectors.connectWithKey);
  await renderApp(`/org/${ORG_ID}/settings/connectors`, { api });
  await settle(8);
  return { store: await openStore(), refusals, api };
}

const LINEAR = CATALOG.connectors.find((d) => d.id === "linear") as ConnectorDef;
/** A one-click server that also runs at an address of one's own. */
const EXECUTOR: ConnectorDef = {
  ...LINEAR,
  id: "executor",
  label: "Executor",
  serverUrl: "https://mcp.executor.sh/mcp",
  auth: ["oauth", "api_key"],
  address: "optional",
};

const flow = () => document.querySelector(".cflow") as HTMLElement;
const key = () => within(flow()).getByLabelText("Chave de API") as HTMLInputElement;
const own = () => within(flow()).queryByLabelText("Seu próprio endereço") as HTMLInputElement;
/** Executor's form, with an address of one's own typed under its advanced settings. */
async function ownAddress(store: HTMLElement) {
  await click(within(await openService(store, "Executor")).getByRole("button", { name: "Configurações avançadas" }));
  await settle(4);
  await type(own(), "https://executor.example.com/a-key-in-it");
  expect(told()).not.toContain("a-key-in-it");
}
const connect = async () => {
  await click(within(flow()).getByRole("button", { name: "Conectar" }));
  await settle(8);
};
/** What the field says is wrong with it, as a screen reader hears it. */
const said = (field: HTMLElement) =>
  field.getAttribute("aria-invalid") === "true"
    ? document.getElementById(field.getAttribute("aria-describedby")?.split(" ")[0] ?? "")?.textContent
    : null;

describe("a key that doesn't connect", () => {
  test("refused: the form stays with the key and says so under it, until another is typed that works", async () => {
    const page = await store();
    await pick(page.store, "Linear");
    await type(key(), "lin_api_half");
    page.refusals.push("connector.key_refused");
    await connect();
    expect(said(key())).toBe(REFUSED);
    expect(key().value).toBe("lin_api_half");
    expect(toasts()).toEqual([]);

    await type(key(), "lin_api_whole");
    expect(said(key())).toBeNull();
    await connect();
    expect(flow()).toBeNull();
  });

  test("the service didn't answer: said apart from a refusal, and the same key goes again", async () => {
    const page = await store();
    await pick(page.store, "Linear");
    await type(key(), "lin_api_whole");
    page.refusals.push("connector.busy");
    await connect();
    expect(said(key())).toBe(UNCHECKED);
    await connect();
    expect(flow()).toBeNull();
  });

  test("a service of our own catalog says it the same way, once", async () => {
    const page = await store();
    await pick(page.store, "Sentry");
    await type(key(), "sntrys_half_key");
    page.refusals.push("connector.key_refused");
    await connect();
    expect(said(key())).toBe(REFUSED);
    expect(toasts()).toEqual([]);
  });

  test("a server by address: one that isn't there is the address's fault, with the key kept", async () => {
    const page = await store();
    await click(within(page.store).getByRole("button", { name: "Conectar pelo endereço" }));
    await settle(4);
    const address = within(flow()).getByLabelText("Endereço do servidor MCP");
    await type(address, "https://tickets.example.com/mcp/a-key-in-it");
    expect(told()).not.toContain("a-key-in-it");
    await click(within(flow()).getByText("Configurações avançadas"));
    await click(within(flow()).getByRole("radio", { name: "Chave de API" }));
    await type(key(), "made-up-key");
    page.refusals.push("connector.mcp_unreachable");
    await connect();
    expect(said(address)).toBe(NO_SERVER);
    expect(said(key())).toBeNull();
    expect(key().value).toBe("made-up-key");
  });

  test("an address of one's own that isn't there: Advanced settings, closed, open on it", async () => {
    const page = await store([EXECUTOR]);
    await ownAddress(page.store);
    await click(within(flow()).getByRole("radio", { name: "Chave de API" }));
    await click(within(flow()).getByText("Configurações avançadas"));
    expect(own()).toBeNull();
    await type(key(), "made-up-key");
    page.refusals.push("connector.mcp_unreachable");
    await connect();
    expect(said(own())).toBe(NO_SERVER);
    expect(said(key())).toBeNull();
    expect(key().value).toBe("made-up-key");
  });

  test("once the server asked for a key its address has no field: the key's says it couldn't be checked", async () => {
    const page = await store([EXECUTOR]);
    page.api.customConnectors.connect = async (_orgId, input) => {
      if (input.apiKey) throw new ApiError(400, "connector.mcp_unreachable", "The server's own words");
      return { status: "needs_key" };
    };
    await ownAddress(page.store);
    await connect();
    expect(own()).toBeNull();
    await type(key(), "made-up-key");
    await connect();
    expect(said(key())).toBe(UNCHECKED);
    expect(toasts()).toEqual([]);
  });

  test("a git host's own address that isn't there is said under it", async () => {
    const page = await store([
      { ...LINEAR, id: "gitlab", label: "GitLab", kind: "catalog", address: "optional", auth: ["api_key"] },
    ]);
    await pick(page.store, "GitLab");
    const address = within(flow()).getByLabelText("Endereço");
    await type(address, "https://git.example.com");
    await type(within(flow()).getByLabelText("Token de acesso"), "made-up-token");
    page.refusals.push("connector.address_unreachable");
    await connect();
    expect(said(address)).toBe("Confira o endereço e tente de novo.");
    expect(toasts()).toEqual([]);
  });
});
