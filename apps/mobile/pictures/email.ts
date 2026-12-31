import type { AgentEmailItem, AgentEmailThread, ApiClient } from "@agenteschat/client";
import { ADA_ID, fakeAgentEmailOf } from "../../web/test/fake-api";
import { sampleAgentEmail } from "../../web/test/fakes/agent-email-sample";

const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const ADDRESS = "ada@acme.agents.example.com";

/** Who wrote, their address, the subject, how the email starts, how long ago in minutes, and whether it is unread. */
const INBOX = [
  [
    "Lin Zhou",
    "lin@example.net",
    "Photos for the catalog",
    "Here are the twelve we chose, two for each page.",
    6,
    true,
  ],
  ["Fabrikam Freight", "tracking@fabrikam.example.com", "Your pallet arrives on Monday", "Between 8 and 10.", 95, true],
  ["نور الهادي", "nour@example.org", "طلب عرض أسعار", "مرحبا، نحتاج إلى عشرين مكتبا قبل نهاية الشهر.", 320, false],
  ["Marta Oliveira", "marta@example.net", "Interview on Friday", "Does 2 in the afternoon work for you?", 1700, false],
  ["J", "j@example.org", "Re: Invoice 1042", "Paid this morning, thank you.", 2100, false],
] as const;

/** Why an email is held, each reason once, and who it says it is from. */
const HELD = [
  ["phishing", "Acme Bank"],
  ["injection", null],
  ["virus", "Lin Zhou"],
  ["risky_attachment", "نور الهادي"],
  ["failed_auth", "Fabrikam Freight"],
  ["unauthenticated_sender", "J"],
  ["not_allowlisted", null],
  ["unscreened", "Acme Bank"],
  ["screening_cap", "Billing"],
  ["person", null],
] as const;

/**
 * Ada's mailbox (`/agent-email/<Ada>`, and in `?folder=spam` or `sent`): the web stories' conversations, one in each
 * state, more of them in the inbox, and one in Spam that holds ten emails.
 */
export function adasEmail(api: ApiClient, approvalId = "") {
  const mail = fakeAgentEmailOf.get(api);
  if (!mail) return;
  mail.on();
  mail.approvalId = approvalId;
  sampleAgentEmail(mail, ADA_ID);
  const add = (row: Pick<AgentEmailThread, "id" | "subject"> & Partial<AgentEmailThread>, items: AgentEmailItem[]) => {
    const { fromName: name, fromAddress: address, at, text } = items.at(-1) as AgentEmailItem;
    const thread = { name, address, at, snippet: text ?? "", lastIsOurs: false, files: 0, state: null, reason: null };
    mail.threads.get(ADA_ID)?.push({ ...thread, ...row });
    mail.conversations.set(row.id, { id: row.id, subject: row.subject, items, more: false });
  };
  const item = (id: string, over: Partial<AgentEmailItem>): AgentEmailItem => ({
    id,
    direction: "in",
    fromName: null,
    fromAddress: "",
    to: [ADDRESS],
    cc: [],
    at: ago(0),
    text: null,
    state: "received",
    reason: null,
    attachments: [],
    sentBy: null,
    ...over,
  });
  for (const [i, [fromName, fromAddress, subject, text, minutes, unread]] of INBOX.entries())
    add({ id: `in-${i}`, subject, unread }, [item(`in-${i}-1`, { fromName, fromAddress, text, at: ago(minutes) })]);
  add(
    { id: "held", subject: "Your account will be closed today", state: "held", reason: "phishing" },
    HELD.map(([reason, fromName], i) => {
      const id = `held-${i}`;
      if (reason !== "virus") mail.heldTexts.set(id, "Confirm your details today: https://example.net/account");
      return item(id, {
        fromName,
        fromAddress: "account.verification.department@northwind-industries-holdings.example.com",
        state: "held",
        reason,
        releasable: reason !== "virus",
        at: ago((HELD.length - i) * 55),
      });
    }),
  );
}
