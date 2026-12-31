import { afterEach, describe, expect, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import { ApiError, type SignInOptions } from "@agenteschat/client";
import { TWO_STEP_NEEDED } from "@agenteschat/client/lib/errors";
import { act, cleanup, fireEvent } from "@testing-library/react";
import { createFakeApi, ORG_ID, RECOVERY_CODES, seedState } from "./fake-api";
import { createFakeAuth } from "./fake-auth";
import { renderApp, screen, settle, showIn } from "./render";
import { told } from "./told";

/* Two-step sign-in on the web (ADR 0352): the sign-in's second step, setting it up, and a workspace that asks for it. */

afterEach(() => {
  cleanup();
  sessionStorage.clear();
});

const type = (label: string, value: string) =>
  act(async () => fireEvent.change(screen().getByLabelText(label), { target: { value } }));
const press = async (name: string | RegExp) => {
  await act(async () => fireEvent.click(screen().getByRole("button", { name })));
  await settle(8);
};
const heading = () => screen().getByRole("heading", { level: 1 }).textContent;
const alertText = () => screen().getByRole("alert").textContent;

const NEEDS = { ok: false, status: 403, code: TWO_STEP_NEEDED, message: "" } as const;
const refusal = (code: string, status = 401) => ({ ok: false, status, code, message: "" }) as const;

/** The sign-in page past a right password, on an account with two-step sign-in. */
async function atSecondStep(options: Parameters<typeof createFakeAuth>[0] = {}, emails = true) {
  const state = seedState({ me: null });
  const api = createFakeApi(state);
  api.account.signInOptions = async (): Promise<SignInOptions> => ({
    account: true,
    password: true,
    providers: [],
    canSignUp: false,
  });
  const config = api.account.authConfig;
  api.account.authConfig = async () => ({ ...(await config()), passwordReset: emails });
  const signedIn = seedState().me;
  const fake = createFakeAuth({ signIn: NEEDS, onSignIn: () => Object.assign(state, { me: signedIn }), ...options });
  await renderApp("/login", { api, auth: fake.auth });
  await type("E-mail", "marina@example.com");
  await press(/^Continuar(?! com)/);
  await type("Senha", "correct horse battery");
  await press(/^Entrar/);
  return fake;
}

describe("the second step of a sign-in", () => {
  test("a right password asks for the app's code, which signs in and may be remembered", async () => {
    const { calls } = await atSecondStep();
    expect(heading()).toBe("Qual é o código no seu app?");
    await type("Código do app", "123 456");
    await act(async () => fireEvent.click(screen().getByRole("checkbox")));
    await press(/^Entrar/);
    expect(calls.at(-1)).toEqual({
      method: "twoStep",
      args: [{ code: "123456", recovery: false, remember: true }],
    });
    expect(screen().queryByText("Qual é o código no seu app?")).toBeNull();
  });

  test("a wrong code says so and empties the field; one that ran out starts over at the password", async () => {
    const { auth } = await atSecondStep({ twoStep: refusal("INVALID_CODE") });
    await type("Código do app", "111111");
    await press(/^Entrar/);
    expect(alertText()).toBe("Código errado. Tente de novo.");
    expect((screen().getByLabelText("Código do app") as HTMLInputElement).value).toBe("");
    auth.twoStep = async () => refusal("TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE", 400);
    await type("Código do app", "222222");
    await press(/^Entrar/);
    expect(alertText()).toBe("Essa entrada expirou. Comece de novo.");
    expect(screen().getByLabelText("Senha")).toBeTruthy();
  });

  test("a recovery code; and with everything lost, a mailed code and the day it turns off", async () => {
    const { calls } = await atSecondStep({ twoStep: refusal("INVALID_BACKUP_CODE") });
    await press("Usar um código de recuperação");
    await type("Código de recuperação", "k7q4 zp2m");
    await press(/^Entrar/);
    expect(calls.at(-1)?.args).toEqual([{ code: "K7Q4 ZP2M", recovery: true, remember: false }]);
    expect(alertText()).toBe("Código errado. Tente de novo.");
    await press("Perdi o app e os códigos");
    await press("Enviar um código");
    await type("Código do e-mail", "482913");
    await press(/^Desligar em 7 dias/);
    expect(calls.at(-1)).toEqual({ method: "twoStepLost", args: ["482913"] });
    expect(heading()).toContain("5\u00a0jan");
    await press("Voltar para entrar");
    expect(screen().getByLabelText("Senha")).toBeTruthy();
  });

  test("a server that sends no email says whom to ask, with no button that can't work", async () => {
    await atSecondStep({}, false);
    await press("Usar um código de recuperação");
    await press("Perdi o app e os códigos");
    expect(document.body.textContent).toContain("Peça a quem cuida deste servidor");
    expect(screen().queryByRole("button", { name: "Enviar um código" })).toBeNull();
  });
});

const withTwoStep = (on: boolean, over: Parameters<typeof seedState>[0] = {}) => {
  const state = seedState(over);
  if (state.me) state.me = { ...state.me, user: { ...state.me.user, twoStep: on } };
  state.twoStep = { on, codesLeft: on ? 8 : 0, offAt: null };
  return state;
};
const DIALOG = `/org/${ORG_ID}/settings/account?account=two-step`;

describe("two-step sign-in in Your account", () => {
  test("off: the password proves it's them, the app's first code turns it on, the recovery codes show", async () => {
    const state = withTwoStep(false);
    state.twoStepAsks = "reauth.password";
    await renderApp(DIALOG, { api: createFakeApi(state) });
    await settle(8);
    await type("Sua senha", "correct horse battery");
    await press("Continuar");
    expect(screen().getByRole("img", { name: "Código QR para o seu app autenticador" })).toBeTruthy();
    // The key and the codes sign in with the password: no agent asked about this page is given them.
    expect(document.body.textContent).toContain("JBSW");
    expect(told()).not.toContain("JBSW");
    await type("Código do app", "123456");
    await press("Ligar");
    for (const code of RECOVERY_CODES) {
      expect(document.body.textContent).toContain(code);
      expect(told()).not.toContain(code);
    }
    await press("Já guardei");
    expect(state.me?.user.twoStep).toBe(true);
    expect(screen().queryByRole("dialog")).toBeNull();
  });

  test("off, with an address never confirmed: it says to open the link, and sends a new one", async () => {
    const state = withTwoStep(false);
    state.twoStepAsks = "two_step.confirm_email";
    const fake = createFakeAuth();
    await renderApp(DIALOG, { api: createFakeApi(state), auth: fake.auth });
    await settle(8);
    expect(screen().getByRole("dialog").textContent).toContain(`Abra o link que mandamos para ${state.me?.user.email}`);
    await press("Mandar outro link");
    expect(fake.calls.at(-1)).toEqual({ method: "sendVerificationEmail", args: [state.me?.user.email] });
  });

  test("on: turning it off takes a code, and a wrong one keeps it on", async () => {
    const state = withTwoStep(true);
    state.twoStepError = new ApiError(400, "two_step.code_wrong", "That code isn't right.");
    await renderApp(DIALOG, { api: createFakeApi(state) });
    await settle(8);
    expect(document.body.textContent).toContain("Restam 8 códigos de recuperação");
    await press(/^Desligar/);
    await type("Código do app ou um código de recuperação", "000000");
    await press("Desligar");
    expect(document.body.textContent).toContain("Código errado. Tente de novo.");
    state.twoStepError = undefined;
    await type("Código do app ou um código de recuperação", "123456");
    await press("Desligar");
    expect(state.twoStep?.on).toBe(false);
  });

  test("about to turn off: it says when, and stays on with one press", async () => {
    const state = withTwoStep(true);
    state.twoStep = { on: true, codesLeft: 0, offAt: "2027-01-05T18:00:00.000Z" };
    await renderApp(DIALOG, { api: createFakeApi(state) });
    await settle(8);
    expect(document.body.textContent).toContain("Desliga em 5\u00a0jan");
    await press("Manter ligada");
    expect(state.twoStep?.offAt).toBeNull();
  });

  test("about to turn off: whoever is signed in hears it over any page, and keeps it on there", async () => {
    const state = withTwoStep(true);
    if (state.me) state.me = { ...state.me, user: { ...state.me.user, twoStepOffAt: "2027-01-05T18:00:00.000Z" } };
    const { services } = await renderApp(`/org/${ORG_ID}/settings/account`, { api: createFakeApi(state) });
    await settle(8);
    const said = "a verificação em duas etapas desliga em 5\u00a0jan";
    expect(document.body.textContent).toContain(said);
    await showIn(services, "de");
    await showIn(services, "pt-BR");
    await press("Manter ligada");
    expect(state.calls.map((c) => c.method)).toContain("account.keepTwoStep");
    expect(document.body.textContent).not.toContain(said);
  });
});

test("a provider not linked yet to an account with two steps: the sign-in page says how to link it", async () => {
  await renderApp("/login?error=two_step.link_first", { api: createFakeApi(seedState({ me: null })) });
  expect(document.body.textContent).toContain("depois vincule este login em Sua conta, na web.");
});

describe("a workspace that asks for it", () => {
  const asking = (on: boolean) => {
    const state = withTwoStep(on);
    if (state.me)
      state.me = { ...state.me, organizations: state.me.organizations.map((o) => ({ ...o, twoStepRequired: true })) };
    return state;
  };

  test("who has none sets it up first, saves the codes, and then the workspace opens", async () => {
    const state = asking(false);
    await renderApp(`/org/${ORG_ID}/home`, { api: createFakeApi(state) });
    await settle(8);
    expect(heading()).toContain("pede verificação em duas etapas");
    expect(screen().getByRole("button", { name: "Sair" })).toBeTruthy();
    await press("Configurar");
    await type("Código do app", "123456");
    await press("Ligar");
    // The codes stay until they are saved: the workspace doesn't open over them.
    expect(document.body.textContent).toContain(RECOVERY_CODES[0] as string);
    await press("Já guardei");
    expect(document.body.textContent).not.toContain("pede verificação em duas etapas");
  });

  test("who has it goes straight in", async () => {
    await renderApp(`/org/${ORG_ID}/home`, { api: createFakeApi(asking(true)) });
    await settle(8);
    expect(document.body.textContent).not.toContain("pede verificação em duas etapas");
  });

  test("an owner turns it on from the workspace's settings, once their own is on", async () => {
    const state = withTwoStep(false);
    state.twoStepPolicy = { required: false, missing: 3 };
    await renderApp(`/org/${ORG_ID}/settings/general`, { api: createFakeApi(state) });
    await settle(8);
    const sw = () => screen().getByRole("switch", { name: "Exigir verificação em duas etapas" });
    await act(async () => fireEvent.click(sw()));
    await settle(8);
    expect(state.twoStepPolicy?.required).toBe(false);
    expect(screen().getByRole("dialog", { name: "Verificação em duas etapas" })).toBeTruthy();
    cleanup();
    const mine = withTwoStep(true);
    mine.twoStepPolicy = { required: false, missing: 3 };
    await renderApp(`/org/${ORG_ID}/settings/general`, { api: createFakeApi(mine) });
    await settle(8);
    await act(async () => fireEvent.click(sw()));
    await settle(8);
    expect(mine.twoStepPolicy?.required).toBe(true);
    expect(document.body.textContent).toContain("3 pessoas ainda não têm");
  });
});
