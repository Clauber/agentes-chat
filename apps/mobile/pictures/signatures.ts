import { type AgentSignature, type ApiClient, ApiError } from "@agenteschat/client";
import { ADA_ID, type FakeState, fakeAgentEmailOf } from "../../web/test/fake-api";
import { signaturePicture } from "../../web/test/fakes/signature-picture";

const MADE: Extract<AgentSignature, { kind: "made" }> = { kind: "made", background: "color", logo: true, line: null };
export const AI = "AI agent at Acme";

/** The agents sign their emails as the workspace does. `own`: Ada's own instead. `refuses`: nothing new is saved. */
export const signing =
  ({ own, locked = false, refuses = false }: { own?: AgentSignature; locked?: boolean; refuses?: boolean } = {}) =>
  (api: ApiClient) => {
    const mail = fakeAgentEmailOf.get(api);
    if (!mail) return;
    mail.on();
    mail.signature = { default: MADE, own: !locked };
    if (own) mail.signatures.set(ADA_ID, own);
    if (refuses) mail.refuse = new ApiError(422, "agent_mail.signature_refused", "", { reason: "money" });
    // A sent email with it, at `/agent-email-thread/<Ada>?thread=signed&folder=sent`.
    const items = [
      {
        id: "signed-1",
        direction: "out" as const,
        fromName: "Ada",
        fromAddress: "ada@acme.agents.example.com",
        to: ["orders@northwind.example.com"],
        cc: [],
        at: new Date(Date.now() - 40 * 60_000).toISOString(),
        text: `Hello,\n\nThursday at 10:00 works for us. The chairs arrive the day before.\n\nAda\nOrders and deliveries\n${AI}`,
        state: "delivered",
        reason: null,
        attachments: [],
        sentBy: "itself" as const,
        signature: { picture: adasPicture(), lines: ["Orders and deliveries"], ai: AI },
      },
    ];
    mail.conversations.set("signed", { id: "signed", subject: "Delivery on Thursday", items, more: false });
  };

/** Ada's own picture, as an email of hers leaves with it. */
export const adasPicture = () =>
  signaturePicture(MADE, { name: "Ada", workspace: "Acme", color: "sky", logo: false }, "");

/** The workspace has a logo, so the picture may. */
export function withLogo(state: FakeState) {
  const org = state.me?.organizations[0];
  if (org) org.logo = "/api/app/org-logos/acme.png";
}
