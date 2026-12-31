import { type AgentSignature, type ApiClient, ApiError, type SignatureShown } from "@agenteschat/client";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, within } from "storybook/test";
import { type FakeState, fakeAgentEmailOf } from "../../test/fake-api";
import type { FakeAgentEmail } from "../../test/fakes/agent-email";
import { sampleAgentEmail } from "../../test/fakes/agent-email-sample";
import { emailToReadFirst } from "../../test/fakes/read-first-sample";
import { SAMPLE_PHOTO, signaturePicture } from "../../test/fakes/signature-picture";
import { ADA_ID, ENG_ID, NOW, ORG_ID, screen } from "../app";
import { dialogOpen, press } from "../plays";
import { settingsScreen } from "../settings/page";

const meta = {
  title: "Web/Agents/Email signature",
  parameters: {
    covers: {
      route: "/org/$orgId/agents/$agentId/",
      files: ["components/EmailSignatureDialog.tsx", "components/EmailSignature.tsx"],
    },
  },
} satisfies Meta;
export default meta;

const MADE: AgentSignature = { kind: "made", background: "color", logo: true, line: null };
const LOGO = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="#14181f"/><path d="M18 46 32 18l14 28z" fill="#fff"/></svg>')}`;

interface Setup {
  /** Ada's own; left out, she signs as the workspace does. */
  own?: AgentSignature;
  name?: string;
  workspace?: string;
  logo?: boolean;
  change?: (fake: FakeAgentEmail, api: ApiClient) => void;
}
const seeded =
  ({ name, workspace, logo = true }: Setup) =>
  (state: FakeState) => {
    const org = state.me?.organizations[0];
    if (org) Object.assign(org, { logo: logo ? LOGO : null, ...(workspace ? { name: workspace } : {}) });
    const ada = state.agents.find((a) => a.id === ADA_ID);
    if (ada && name) ada.name = name;
    return state;
  };
const signs =
  ({ own, change }: Setup) =>
  (api: ApiClient) => {
    const fake = fakeAgentEmailOf.get(api);
    if (!fake) throw new Error("this fake server has no agents' email");
    fake.on();
    sampleAgentEmail(fake, ADA_ID);
    fake.signature = { default: MADE, own: true };
    if (own) fake.signatures.set(ADA_ID, own);
    change?.(fake, api);
  };

/** Ada's email settings, and her signature open over them unless `row`: what `play` then does happens in it. */
const editor = (setup: Setup, play?: () => Promise<unknown>, { row = false, writes = 0 } = {}): StoryObj =>
  screen(`/org/${ORG_ID}/agents/${ADA_ID}?tab=email`, {
    state: seeded(setup),
    prepare: signs(setup),
    writes,
    play: async () => {
      await press("Email settings");
      await dialogOpen();
      if (row) return;
      await press("Change");
      await within(document.body).findByRole("radiogroup", { name: "Signature" }, { timeout: 5000 });
      await play?.();
    },
  });
const type = async (label: string, words: string) =>
  userEvent.type(await within(document.body).findByLabelText(label), words);
/** A picture with a sun in it, as wide and as tall as asked. */
const picture = async (width: number, height: number) => {
  const canvas = document.createElement("canvas");
  Object.assign(canvas, { width, height });
  const ctx = canvas.getContext("2d") as CanvasRenderingContext2D;
  const sky = ctx.createLinearGradient(0, 0, 0, height);
  for (const [at, color] of [
    [0, "#5d7fa6"],
    [0.55, "#c98d72"],
    [1, "#4b3a45"],
  ] as const)
    sky.addColorStop(at, color);
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, width, height);
  const bytes = await new Promise<Blob>((done) => canvas.toBlob((b) => done(b as Blob), "image/png"));
  return new File([bytes], "sunset.png", { type: "image/png" });
};
const upload = async (label: string) => {
  const field = await within(document.body).findByLabelText(label, { selector: "input" });
  await userEvent.upload(field, await picture(800, 600));
  await within(document.body).findByRole("button", { name: "Use this picture" }, { timeout: 5000 });
};
const refusal = (code: string, status: number, reason?: string) =>
  new ApiError(status, code, "Refused", reason ? { reason } : undefined);

/** The row in the agent's email settings: the picture in small and which one it is. */
export const Row: StoryObj = editor({}, undefined, { row: true });
/** The workspace keeps one for every agent: said, with nothing to change. */
export const RowLocked: StoryObj = editor(
  { change: (fake) => void Object.assign(fake.signature ?? {}, { own: false }) },
  undefined,
  { row: true },
);

/** The picture made for the agent, on its own color: what everybody starts with. */
export const Made: StoryObj = { ...editor({}), tags: ["long-text"] };
/** Another background, with a line of the person's own under it. */
export const MadeAtNight: StoryObj = editor({ own: { ...MADE, background: "night", line: "Orders and deliveries" } });
export const MadeOnPhoto: StoryObj = editor({ own: { ...MADE, background: { photo: "picture-1" } } });
/** A workspace with no logo has no switch for it. */
export const NoLogo: StoryObj = editor({ logo: false });
/** The longest names a workspace and an agent take. */
export const LongNames: StoryObj = editor({
  name: "Customer Success, Renewals and Onboarding for Northern Europe and the Baltics",
  workspace: "Northwind Office Supplies and Industrial Furniture Holdings International",
});
export const RightToLeft: StoryObj = editor({
  name: "سلمى",
  workspace: "شركة الأفق",
  own: { ...MADE, line: "الطلبات والتوصيل" },
});
/** A line past its limit says by how much, and can't be saved. */
export const LineTooLong: StoryObj = editor({}, () =>
  type("Your own line", "Orders, deliveries, returns and everything else about office chairs"),
);

/** A picture of the person's own, before there is one. */
export const PictureMissing: StoryObj = editor({}, () => press("Your picture", "radio"));
export const Picture: StoryObj = editor({ own: { kind: "picture", picture: "picture-1", line: null } });
/** A photo picked for the background, framed by dragging it. */
export const Framing: StoryObj = editor({}, () => upload("Your photo"));
/** The same on its way: nothing else can be pressed. */
export const Uploading: StoryObj = editor(
  {
    change: (_, api) => {
      if (api.agentEmail) api.agentEmail.signaturePicture = () => new Promise(() => {});
    },
  },
  async () => {
    await upload("Your photo");
    await press("Use this picture");
  },
  { writes: 1 },
);
/** A picture that can't be used: why, where it was framed. */
export const PictureRefused: StoryObj = editor(
  {
    change: (fake) => {
      fake.refuse = refusal("agent_mail.signature_refused", 422, "link");
    },
  },
  async () => {
    await press("Your picture", "radio");
    await upload("Choose a picture");
    await press("Use this picture");
    await within(document.body).findByRole("alert", {}, { timeout: 5000 });
  },
);

/** Words alone, up to two lines of the person's own. */
export const Text: StoryObj = editor({
  own: { kind: "text", text: "Orders and deliveries\nMonday to Friday, 9:00 to 18:00" },
});
/** What was typed stays, with why it can't be saved under it. */
export const TextRefused: StoryObj = editor(
  {
    change: (fake) => {
      fake.refuse = refusal("agent_mail.signature_refused", 422, "money");
    },
  },
  async () => {
    await press("Text only", "radio");
    await type("Your text", "Accounts department{enter}Pay open invoices here");
    await press("Save");
    await within(document.body).findByRole("alert", {}, { timeout: 5000 });
  },
);
/** Nothing could check it: it isn't saved, and can be tried again. */
export const TextUnchecked: StoryObj = editor(
  {
    change: (fake) => {
      fake.refuse = refusal("agent_mail.signature_unchecked", 503);
    },
  },
  async () => {
    await press("Text only", "radio");
    await type("Your text", "Orders and deliveries");
    await press("Save");
    await within(document.body).findByRole("alert", {}, { timeout: 5000 });
  },
);
/** The picture didn't come: said in its place, and the choices go on. */
export const PreviewFailed: StoryObj = editor({
  change: (_, api) => {
    if (api.agentEmail)
      api.agentEmail.signaturePreview = async () => {
        throw refusal("internal", 500);
      };
  },
});

const SETTINGS = `/org/${ORG_ID}/settings/email`;
/** Settings › Workspace › Agents' email: what every agent signs with, on three of them. */
export const Workspace: StoryObj = {
  ...settingsScreen(SETTINGS, { state: seeded({}), prepare: signs({}) }),
  tags: ["long-text"],
};
/** The same editor for all of them at once. */
export const WorkspaceEditor: StoryObj = settingsScreen(SETTINGS, {
  state: seeded({}),
  prepare: signs({
    change: (fake) => {
      fake.signature = { default: { kind: "text", text: "Orders and deliveries" }, own: false };
    },
  }),
  play: async () => {
    await press("Change");
    await dialogOpen("Every agent's signature");
  },
});

const LEFT: SignatureShown = {
  picture: signaturePicture(
    { kind: "made", background: "color", logo: true, line: null },
    { name: "Ada", workspace: "Acme", color: "teal", logo: true },
    SAMPLE_PHOTO,
  ),
  lines: ["Orders and deliveries"],
  ai: "AI agent at Acme",
};
const WORDS = "\n\nAda\nOrders and deliveries\nAI agent at Acme";
/** The first email of a conversation has the picture, as it left; the ones after it the words. */
export const InTheMailbox: StoryObj = screen(`/org/${ORG_ID}/agents/${ADA_ID}?tab=email&mail=quote`, {
  prepare: signs({
    change: (fake) => {
      const [first, , last] = fake.conversations.get("quote")?.items ?? [];
      if (first) Object.assign(first, { text: `We need 40 desk chairs by January 15.${WORDS}`, signature: LEFT });
      if (last) last.text = `Thanks. I will check the delivery date with the team.${WORDS}`;
    },
  }),
});
/** An email to read before it leaves, with the picture it leaves with. */
export const ToApprove: StoryObj = screen(`/org/${ORG_ID}/c/${ENG_ID}`, {
  state: (s) => {
    const { email } = emailToReadFirst(s, { now: NOW.getTime() });
    if (email)
      Object.assign(email, { body: `We deliver 40 chairs to Porto in 6 working days.${WORDS}`, signature: LEFT });
    return s;
  },
  play: async () => {
    await within(document.body).findByText(/Read it before you approve/, {}, { timeout: 5000 });
  },
});
