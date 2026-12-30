import { afterEach, expect, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import { type AgentSignature, ApiError, type ApprovalEmail, type SignatureShown } from "@agenteschat/client";
import { act, cleanup, fireEvent, render, within } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { STALE_MS } from "../src/app/query-client";
import { EmailLetter } from "../src/components/EmailLetter";
import { englishAnswers, inEnglish } from "../stories/english";
import { ADA_ID, createFakeApi, fakeAgentEmailOf, ORG_ID, seedState, withRightHand } from "./fake-api";
import type { FakeAgentEmail } from "./fakes/agent-email";
import { sampleAgentEmail } from "./fakes/agent-email-sample";
import { renderApp, screen, settle, showIn } from "./render";

afterEach(cleanup);

const MADE: AgentSignature = { kind: "made", background: "color", logo: true, line: null };
const TAB = `/agents/${ADA_ID}?tab=email`;

async function open(
  path: string,
  change?: (fake: FakeAgentEmail) => void,
  logo: string | null = "data:image/png;base64,AA",
) {
  const state = inEnglish(withRightHand(seedState()) ?? seedState());
  if (state.me) state.me.user = { ...state.me.user, locale: "en", localeAuto: false };
  if (state.me?.organizations[0]) state.me.organizations[0].logo = logo;
  const api = createFakeApi(state);
  const fake = fakeAgentEmailOf.get(api);
  if (!fake) throw new Error("no fake");
  fake.on();
  sampleAgentEmail(fake, ADA_ID);
  fake.signature = { default: MADE, own: true };
  change?.(fake);
  englishAnswers(api);
  const app = await renderApp(`/org/${ORG_ID}${path}`, { api });
  await settle(6);
  await showIn(app.services, "en");
  await settle(6);
  const sent = (method: string) => state.calls.filter((c) => c.method === `agentEmail.${method}`).map((c) => c.args);
  return { ...app, api, state, fake, sent };
}
const click = async (el: Element) => {
  await act(async () => fireEvent.click(el));
  await settle(6);
};
const button = (name: string | RegExp) => screen().getByRole("button", { name });
const press = (name: string) => click(button(name));
const type = async (label: string, value: string) => {
  await act(async () => fireEvent.change(screen().getByLabelText(label), { target: { value } }));
  await settle(6);
};
const kind = (name: string) => click(screen().getByRole("radio", { name }));
const dialog = () => screen().getByRole("dialog");
/** The end of an email over the choices. */
const paper = () => within(dialog()).getByRole("region", { name: "Preview" });
const off = (name: string) => (button(name) as HTMLButtonElement).disabled;
/** Ada's signature, open from her email settings. */
async function editor(change?: (fake: FakeAgentEmail) => void, logo?: string | null) {
  const app = await open(TAB, change, logo);
  await press("Email settings");
  await press("Change");
  return app;
}
const refusal = (code: string, status: number, reason?: string) =>
  new ApiError(status, `agent_mail.${code}`, "Refused", reason ? { reason } : undefined);

/** A browser that loads any image at `width` by `height`, for a file picked under `label`. */
async function pick(label: string, width: number, height: number) {
  const { Image: before } = globalThis;
  const create = URL.createObjectURL;
  URL.createObjectURL = () => "blob:picked";
  globalThis.Image = class {
    onload: (() => void) | null = null;
    naturalWidth = width;
    naturalHeight = height;
    set src(_: string) {
      queueMicrotask(() => this.onload?.());
    }
  } as never;
  try {
    const file = new File([new Uint8Array([1, 2, 3])], "sunset.png", { type: "image/png" });
    await act(async () =>
      fireEvent.change(screen().getByLabelText(label, { selector: "input" }), { target: { files: [file] } }),
    );
    await settle(6);
  } finally {
    globalThis.Image = before;
    URL.createObjectURL = create;
  }
}

test("a server with no signatures shows none, on the agent and in Settings", async () => {
  await open(TAB, (fake) => {
    fake.signature = undefined;
  });
  await press("Email settings");
  expect(within(dialog()).queryByText("Signature")).toBeNull();
  cleanup();
  await open("/settings/email", (fake) => {
    fake.signature = undefined;
  });
  expect(screen().queryByText("Every agent signs with")).toBeNull();
});

test("a background is shown as it is chosen, and saved for the agent alone", async () => {
  const { sent } = await editor();
  const before = within(paper()).getByRole("img").getAttribute("src");
  await press("Night");
  expect(within(paper()).getByRole("img").getAttribute("src")).not.toBe(before);
  expect(sent("update")).toEqual([]);
  await press("Save");
  expect(sent("update")).toEqual([[ORG_ID, ADA_ID, { signature: { ...MADE, background: "night" } }]]);
  // Back in the agent's email settings.
  expect(within(dialog()).getByText("Made for Ada")).toBeTruthy();
});

test("words show as they are typed, and none of them asks the server for a picture", async () => {
  const { sent } = await editor();
  const asked = sent("signaturePreview").length;
  await type("Your own line", "  Orders and deliveries ");
  expect(paper().textContent).toContain("Orders and deliveriesAI agent at Acme");
  expect(sent("signaturePreview")).toHaveLength(asked);
  await press("Save");
  expect(sent("update").at(-1)).toEqual([ORG_ID, ADA_ID, { signature: { ...MADE, line: "Orders and deliveries" } }]);
});

test("nobody can save past the limits, and the line that says it is an AI has no control", async () => {
  await editor();
  await type("Your own line", "x".repeat(61));
  expect(off("Save")).toBe(true);
  await kind("Text only");
  expect(off("Save")).toBe(false);
  await type("Your text", "One\nTwo\nThree");
  expect(off("Save")).toBe(true);
  expect(dialog().textContent).toContain("two lines at most");
  await type("Your text", "One\n\nTwo\n");
  expect(off("Save")).toBe(false);
  expect(paper().textContent).toContain("AdaOneTwoAI agent at Acme");
});

test("refused words stay as typed, with why under them, until they change", async () => {
  const { fake, sent } = await editor((f) => {
    f.refuse = refusal("signature_refused", 422, "money");
  });
  await kind("Text only");
  await type("Your text", "Pay open invoices here");
  await press("Save");
  const field = screen().getByLabelText("Your text") as HTMLTextAreaElement;
  expect(field.value).toBe("Pay open invoices here");
  expect(field.getAttribute("aria-invalid")).toBe("true");
  expect(screen().getByRole("alert").textContent).toContain("money or a password");
  expect(off("Save")).toBe(true);
  // Nothing could check it: it can be tried as it is.
  fake.refuse = refusal("signature_unchecked", 503);
  await type("Your text", "Orders");
  expect(screen().queryByRole("alert")).toBeNull();
  await press("Save");
  expect(screen().getByRole("alert").textContent).toContain("nothing changed");
  fake.refuse = null;
  await press("Save");
  expect(sent("update").at(-1)).toEqual([ORG_ID, ADA_ID, { signature: { kind: "text", text: "Orders" } }]);
});

test("a photo is dragged to the part that shows, and stays chosen beside the other backgrounds", async () => {
  const { sent } = await editor();
  await pick("Your photo", 800, 600);
  const frame = screen().getByRole("img", { name: "Drag it to choose the part that shows" });
  // What is see-through in it leaves on white, in the dark theme too.
  expect(frame.getAttribute("style")).toContain("#ffffff");
  // Shown at 400 by 100, the photo is 300 tall: 200 of it can move.
  Object.defineProperties(frame, { clientWidth: { value: 400 }, clientHeight: { value: 100 } });
  await act(async () => {
    fireEvent.pointerDown(frame, { clientX: 10, clientY: 10 });
    fireEvent.pointerMove(frame, { clientX: 90, clientY: 60 });
    fireEvent.pointerUp(frame);
  });
  await press("Use this picture");
  expect(sent("signaturePicture")).toEqual([
    [ORG_ID, { agentId: ADA_ID, everyone: false }, { contentType: "image/png", x: 0.5, y: 0.25, use: "photo" }],
  ]);
  expect(button("Your photo").getAttribute("aria-pressed")).toBe("true");
  await press("Day");
  await press("Your photo");
  await press("Save");
  expect(sent("update").at(-1)).toEqual([
    ORG_ID,
    ADA_ID,
    { signature: { ...MADE, background: { photo: "picture-1" } } },
  ]);
});

test("a refused picture says why where it was framed, and none is a signature without one", async () => {
  const { sent } = await editor((f) => {
    f.refuse = refusal("signature_refused", 422, "poses");
  });
  await kind("Your picture");
  expect(off("Save")).toBe(true);
  await pick("Choose a picture", 800, 200);
  // It fits as it is: there is nothing to drag.
  expect(dialog().textContent).not.toContain("Drag it");
  await press("Use this picture");
  expect(screen().getByRole("alert").textContent).toContain("another company or person");
  expect(off("Use this picture")).toBe(true);
  await press("Cancel");
  expect(off("Save")).toBe(true);
  expect(sent("update")).toEqual([]);
});

test("a refused picture can be moved until what it was refused for is out of it", async () => {
  const { fake, sent } = await editor((f) => {
    f.refuse = refusal("signature_refused", 422, "link");
  });
  await pick("Your photo", 800, 600);
  await press("Use this picture");
  expect(off("Use this picture")).toBe(true);
  const frame = screen().getByRole("img", { name: "Drag it to choose the part that shows" });
  Object.defineProperties(frame, { clientWidth: { value: 400 }, clientHeight: { value: 100 } });
  await act(async () => {
    fireEvent.pointerDown(frame, { clientX: 10, clientY: 10 });
    fireEvent.pointerMove(frame, { clientX: 10, clientY: 110 });
    fireEvent.pointerUp(frame);
  });
  expect(dialog().textContent).not.toContain("phone number");
  fake.refuse = null;
  await press("Use this picture");
  expect(sent("signaturePicture").at(-1)?.[2]).toMatchObject({ y: 0 });
  expect(button("Your photo").getAttribute("aria-pressed")).toBe("true");
});

test("a picture on its way holds its place, also after words alone", async () => {
  const { api } = await editor((f) => void f.signatures.set(ADA_ID, { kind: "text", text: "Orders" }));
  if (api.agentEmail) api.agentEmail.signaturePreview = () => new Promise(() => {});
  await kind("Made for Ada");
  expect(paper().querySelector(".ac-skeleton")).toBeTruthy();
  expect(within(paper()).queryByText("Ada")).toBeNull();
});

test("a signature is drawn again each time its settings open: the agent may look different by now", async () => {
  const { state, services } = await open(TAB);
  // As in the app, where what was just read is shown again unasked.
  services.queryClient.setDefaultOptions({ queries: { retry: false, staleTime: STALE_MS } });
  await press("Email settings");
  const drawn = () => within(dialog()).getByRole("img", { name: "Ada" }).getAttribute("src");
  const before = drawn();
  await press("Done");
  const ada = state.agents.find((a) => a.id === ADA_ID);
  if (ada) ada.appearance = { ...ada.appearance, color: "rose" };
  await press("Email settings");
  expect(drawn() === before).toBe(false);
});

test("Esc asks before it drops what was typed, and the line stays in sight while a photo is framed", async () => {
  await editor();
  await type("Your own line", "Orders");
  await act(async () => fireEvent.keyDown(dialog(), { key: "Escape" }));
  await settle();
  await press("Keep editing");
  await pick("Your photo", 800, 600);
  expect(paper().textContent).toContain("OrdersAI agent at Acme");
});

test("a workspace with no logo is offered no switch for it", async () => {
  await editor(undefined, null);
  expect(screen().queryByRole("switch", { name: "Workspace logo" })).toBeNull();
});

test("the agent's own is left for the workspace's in one press, with the way back", async () => {
  const own: AgentSignature = { kind: "text", text: "Orders" };
  const { sent, fake } = await editor((f) => void f.signatures.set(ADA_ID, own));
  await press("Use the workspace's");
  expect(sent("update").at(-1)).toEqual([ORG_ID, ADA_ID, { signature: null }]);
  expect(within(dialog()).getByText("Made for Ada")).toBeTruthy();
  await press("Undo");
  expect(fake.signatures.get(ADA_ID)).toEqual(own);
});

test("where the workspace keeps one for every agent, the agent's settings say so and change none", async () => {
  await open(TAB, (fake) => {
    fake.signature = { default: { kind: "text", text: null }, own: false };
  });
  await press("Email settings");
  expect(within(dialog()).getByText("The workspace uses one for every agent")).toBeTruthy();
  expect(within(dialog()).queryByRole("button", { name: "Change" })).toBeNull();
});

test("Settings shows it on three agents, and saves it for all of them", async () => {
  const { sent } = await open("/settings/email");
  expect(document.querySelectorAll(".email-sign__samples img")).toHaveLength(3);
  await click(screen().getByRole("switch", { name: "Agents can have their own" }));
  expect(sent("updateWorkspace").at(-1)).toEqual([ORG_ID, { signatureOwn: false }]);
  await press("Change");
  await press("Light");
  await press("Save");
  expect(sent("updateWorkspace").at(-1)).toEqual([ORG_ID, { signature: { ...MADE, background: "light" } }]);
  expect(sent("update")).toEqual([]);
  await press("Change");
  await kind("Text only");
  await type("Your text", "Orders and deliveries");
  await press("Save");
  expect(document.querySelector(".email-sign__samples")?.textContent).toContain(
    "AdaOrders and deliveriesAI agent at Acme",
  );
});

const LEFT: SignatureShown = {
  picture: "/api/app/signature.png",
  lines: ["Orders and deliveries"],
  ai: "AI agent at Acme",
};
const SIGNED = "The chairs arrive on Friday.\n\nAda\nOrders and deliveries\nAI agent at Acme";
const times = (text: string | null | undefined, words: string) => (text ?? "").split(words).length - 1;

test("the mailbox shows the picture an email left with, its words once, and never one that came in", async () => {
  await open(`${TAB}&mail=quote`, (fake) => {
    for (const item of fake.conversations.get("quote")?.items ?? [])
      Object.assign(item, { text: SIGNED, signature: item.id === "q3" ? undefined : LEFT });
  });
  const [sent, came, later] = document.querySelectorAll(".agp-mail__thread > li");
  expect(sent?.querySelectorAll("img[src='/api/app/signature.png']")).toHaveLength(1);
  expect(times(sent?.textContent, "Orders and deliveries")).toBe(1);
  expect(times(sent?.textContent, "AI agent at Acme")).toBe(1);
  expect(sent?.textContent).toContain("The chairs arrive on Friday.");
  // A stranger's email has no picture of ours, and a later one of the agent's only its words.
  for (const email of [came, later]) {
    expect(email?.querySelector("img[src='/api/app/signature.png']")).toBeNull();
    expect(email?.textContent).toContain("Orders and deliveries");
  }
});

test("a request to send shows the email with its picture, and a text cut short keeps every word", async () => {
  const { services } = await open("/settings/email");
  cleanup();
  const email: ApprovalEmail = {
    verb: "send",
    mailbox: "ada@acme.example.com",
    provider: null,
    from: "ada@acme.example.com",
    to: ["priya@example.net"],
    cc: [],
    bcc: [],
    subject: "Delivery",
    body: SIGNED,
    original: null,
    signature: LEFT,
  };
  const letter = (over: Partial<ApprovalEmail>) => {
    cleanup();
    const { container } = render(
      <I18nextProvider i18n={services.i18n}>
        <EmailLetter email={{ ...email, ...over }} full />
      </I18nextProvider>,
    );
    return container.querySelector(".email-letter__body");
  };
  const whole = letter({});
  expect(whole?.querySelector("img")?.getAttribute("src")).toBe("/api/app/signature.png");
  expect(times(whole?.textContent, "Orders and deliveries")).toBe(1);
  expect(letter({ body: "The chairs arrive\n\non Friday, and the" })?.textContent).toContain("on Friday, and the");
  expect(letter({ signature: undefined })?.textContent).toBe(SIGNED);
});
