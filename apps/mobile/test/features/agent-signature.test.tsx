import { beforeEach, describe, expect, test } from "bun:test";
import {
  type AgentEmailItem,
  type AgentSignature,
  type ApiClient,
  ApiError,
  type SignatureShown,
} from "@agenteschat/client";
import { isolate } from "@agenteschat/client/lib/format";
import { fakeAgentEmailOf } from "../../../web/test/fake-api";
import { emailToReadFirst } from "../../../web/test/fakes/read-first-sample";
import { library } from "../library";
import { given, pans, styleOf } from "../native";
import {
  ADA_ID,
  asked,
  controls,
  field,
  meWithRole,
  on,
  phone,
  press,
  pressable,
  seedState,
  session,
  show,
  swipeBack,
  tell,
  type,
  words,
} from "../render";

const { AgentEmailSettingsScreen } = await import("../../src/features/agents/AgentEmailSettingsScreen");
const { AgentEmailThreadScreen } = await import("../../src/features/agents/AgentEmailThreadScreen");
const { AgentSignatureScreen, WorkspaceSignatureScreen } = await import("../../src/features/agents/SignatureScreen");
const { SignaturePhotoScreen } = await import("../../src/features/agents/SignaturePhotoScreen");
const { setPickedSignaturePhoto } = await import("../../src/features/agents/signature-photo");
const { ApprovalSheet } = await import("../../src/features/approvals/ApprovalSheet");
const { EmailSettingsScreen } = await import("../../src/features/settings/EmailSettingsScreen");

const { readCookie } = await import("../../src/lib/auth");
const { serverUrl } = await import("../../src/lib/server");

// What an email left with is read with the person's session.
beforeEach(async () => {
  session.cookies[serverUrl()] = "session=made-up";
  await readCookie();
});

type Mail = NonNullable<ReturnType<typeof fakeAgentEmailOf.get>>;

const MADE: AgentSignature = { kind: "made", background: "color", logo: true, line: null };
const AI = "AI agent at Acme";
const refused = (reason: string) => new ApiError(422, "agent_mail.signature_refused", "no", { reason });
const MONEY = "This reads like a request for money or a password";
/** What the server was asked to save, the last time. */
const saved = (state: Parameters<typeof asked>[0], method = "agentEmail.update") => asked(state, method).at(-1)?.at(-1);
const drawings = (state: Parameters<typeof asked>[0]) =>
  asked(state, "agentEmail.signaturePreview").map((a) => a.at(-1));
const pictureOf = (name: string) => on().queryByRole("img", { name })?.getAttribute("data-picture") ?? null;

/** Ada's email in a workspace whose agents sign, with `own` for hers. */
const signing =
  (
    own: AgentSignature | null = null,
    { everyones = MADE, more }: { everyones?: AgentSignature; more?: ((mail: Mail) => void) | undefined } = {},
  ) =>
  (api: ApiClient) => {
    const mail = fakeAgentEmailOf.get(api) as Mail;
    mail.on();
    mail.signature = { default: everyones };
    if (own) mail.signatures.set(ADA_ID, own);
    more?.(mail);
  };

/** The server takes its time over `method`, until it is told to answer. */
function slow(method: "update" | "signaturePicture") {
  let answer = () => {};
  return {
    answer: () => tell(() => answer()),
    server: (mail: Mail) => {
      const now = mail.client[method] as (...sent: unknown[]) => Promise<unknown>;
      const later = async (...sent: unknown[]) => {
        await new Promise<void>((done) => {
          answer = done;
        });
        return now(...sent);
      };
      Object.assign(mail.client, { [method]: later });
    },
  };
}

describe("in the agent's email settings", () => {
  const open = (server: (api: ApiClient) => void) => show(<AgentEmailSettingsScreen id={ADA_ID} />, { server });

  test("a row says which one it is and opens it", async () => {
    await open(signing());
    expect(pressable("Signature")?.getAttribute("aria-label")).toBe("Signature, Made for Ada");
    expect(pictureOf("Ada, Acme")).toContain("data:image/");
    await press("Signature");
    expect(phone.opened.at(-1)).toEqual({ pathname: "/agent-email-signature/[id]", params: { id: ADA_ID } });
    await open(signing({ kind: "text", text: "Orders" }));
    expect(pressable("Signature")?.getAttribute("aria-label")).toBe("Signature, Text only");
    await open(signing(null, { everyones: { kind: "text", text: null } }));
    expect(pressable("Signature")?.getAttribute("aria-label")).toBe("Signature, The workspace's");
  });

  test("a server without signatures shows none", async () => {
    await open((api) => (fakeAgentEmailOf.get(api) as Mail).on());
    expect(words()).toContain("Who can write to the agent");
    expect(words()).not.toContain("Signature");
  });
});

describe("the editor", () => {
  const open = (server: (api: ApiClient) => void = signing(), state = seedState()) =>
    show(<AgentSignatureScreen id={ADA_ID} />, { server, state });

  test("draws each choice at the server, puts the typed words under it, and saves them together", async () => {
    const { state } = await open();
    expect(words()).toContain(`${isolate("Ada")}'s signature`);
    expect(pressable("Save")).toBeNull();
    expect(words()).toContain(AI);
    await press("Night");
    await type("Your own line", " Orders and deliveries ");
    expect(drawings(state)).toEqual([MADE, { ...MADE, background: "night" }]);
    expect(words()).toContain(`Orders and deliveries${AI}`);
    await press("Save");
    expect(saved(state)).toEqual({ signature: { ...MADE, background: "night", line: "Orders and deliveries" } });
    expect(phone.back).toBe(1);
  });

  test("leaving with a change not saved asks first", async () => {
    await open();
    await swipeBack();
    expect(phone.back).toBe(1);
    await open();
    await press("Day");
    await swipeBack();
    expect(phone.back).toBe(0);
    expect(on().getByRole("alertdialog").textContent).toContain("Discard");
  });

  test("stays while it saves, with nothing to ask, and leaves once", async () => {
    for (const own of [null, { kind: "text", text: "Orders" }] satisfies (AgentSignature | null)[]) {
      const saving = slow("update");
      await open(signing(own, { more: saving.server }));
      if (own) await press("Use the workspace's");
      else {
        await press("Day");
        await press("Save");
      }
      await swipeBack();
      expect(words()).not.toContain("Discard");
      expect(phone.back).toBe(0);
      await saving.answer();
      expect(phone.back).toBe(1);
    }
  });

  test("a failure that isn't about the words is said over the page, never at them", async () => {
    await open(
      signing(null, {
        more: (mail) => {
          mail.refuse = new ApiError(404, "agent_mail.signature_picture_gone", "no");
        },
      }),
    );
    await type("Your own line", "Accounts");
    await press("Save");
    expect(on().getByRole("alert").textContent).toContain("This isn't here anymore");
    expect(field("Your own line").value).toBe("Accounts");
    expect(pressable("Save")).not.toBeNull();
    expect(phone.back).toBe(0);
  });

  test("words the server refuses stay as typed, with why, and can't be sent again as they are", async () => {
    const { state } = await open(
      signing(null, {
        more: (mail) => {
          mail.refuse = refused("money");
        },
      }),
    );
    await press("Text only");
    await type("Your text", "Pay open invoices today");
    await press("Save");
    expect(words()).toContain(MONEY);
    expect(field("Your text").value).toBe("Pay open invoices today");
    expect(controls()).toContain("Save (off)");
    expect(phone.back).toBe(0);
    await type("Your text", "Accounts");
    expect(words()).not.toContain(MONEY);
    await press("Save");
    expect(saved(state)).toEqual({ signature: { kind: "text", text: "Accounts" } });
  });

  test("when nothing could check them they can be sent again as they are", async () => {
    await open(
      signing(null, {
        more: (mail) => {
          mail.refuse = new ApiError(503, "agent_mail.signature_unchecked", "no");
        },
      }),
    );
    await type("Your own line", "Accounts");
    await press("Save");
    expect(words()).toContain("We couldn't check this right now, so nothing changed.");
    expect(pressable("Save")).not.toBeNull();
  });

  test("a third line or a word too many holds Save and cuts nothing, and each kind keeps its own words", async () => {
    await open(signing({ kind: "made", background: "day", logo: true, line: "Orders" }));
    await type("Your own line", "a".repeat(61));
    expect(field("Your own line").value).toHaveLength(61);
    expect(controls()).toContain("Save (off)");
    await type("Your own line", "Deliveries");
    await press("Text only");
    await type("Your text", "One\nTwo\nThree");
    expect(words()).toContain("It can have two lines at most.");
    expect(field("Your text").value).toBe("One\nTwo\nThree");
    expect(controls()).toContain("Save (off)");
    await type("Your text", "One\nTwo");
    // With no picture its first line says who it is.
    expect(words()).toContain(`AdaOneTwo${AI}`);
    expect(pressable("Save")).not.toBeNull();
    await press("Made for Ada");
    expect(field("Your own line").value).toBe("Deliveries");
    expect(on().getByRole("radio", { name: "Day", checked: true })).toBeDefined();
  });

  test("the logo's switch is there only where the workspace has a logo", async () => {
    await open();
    expect(words()).not.toContain("Workspace logo");
    const state = seedState();
    for (const org of state.me?.organizations ?? []) org.logo = "/api/app/org-logos/acme";
    await open(signing(), state);
    await press("Workspace logo");
    await press("Save");
    expect(saved(state)).toEqual({ signature: { ...MADE, logo: false } });
  });

  test("a picture of one's own is taken from the library and framed on a page of its own", async () => {
    library.picks = ["banner.jpg"];
    await open();
    await press("Your picture");
    expect(words()).toContain("A wide one works best");
    expect(pressable("Save")).toBeNull();
    await press("Choose a picture");
    expect(phone.opened.at(-1)).toBe("/signature-photo");
  });

  test("a picture the phone can't hand over is said", async () => {
    library.picks = ["in-the-cloud.jpg"];
    library.fails = true;
    await open();
    await press("Your photo");
    library.fails = false;
    expect(phone.opened).toEqual([]);
    expect(words()).toContain("That didn't work. Try again.");
  });

  test("an agent with its own goes back to the workspace's, and Undo gives its own back", async () => {
    const own: AgentSignature = { kind: "text", text: "Orders" };
    await open();
    expect(pressable("Use the workspace's")).toBeNull();
    const { state } = await open(signing(own));
    await press("Use the workspace's");
    expect(saved(state)).toEqual({ signature: null });
    expect(words()).toContain(`${isolate("Ada")} signs as the workspace does`);
    await press("Undo");
    expect(saved(state)).toEqual({ signature: own });
  });

  test("is for who edits the agent alone", async () => {
    const state = seedState();
    meWithRole(state, []);
    await open(signing(), state);
    expect(words()).toContain("This isn't here anymore");
    expect(drawings(state)).toEqual([]);
  });
});

describe("the workspace's", () => {
  test("its settings show it on a few agents, open it, and say where one agent's is", async () => {
    await show(<EmailSettingsScreen />, { server: signing() });
    expect(on().getAllByRole("img", { name: /, Acme$/ }).length).toBeGreaterThan(1);
    expect(words()).not.toContain("To change just one agent's");
    await press("About Default signature");
    expect(words()).toContain("To change just one agent's signature, open Email on their page, then Email settings.");
    await press("A picture made for each agent");
    expect(phone.opened.at(-1)).toBe("/settings/email-signature");
  });

  test("its words alone stand on the row, with no picture over it to show them", async () => {
    const row = () => pressable("Text only")?.getAttribute("aria-label");
    await show(<EmailSettingsScreen />, {
      server: signing(null, { everyones: { kind: "text", text: "Orders and deliveries\nMonday to Friday" } }),
    });
    expect(row()).toBe("Text only, Orders and deliveries\nMonday to Friday");
    await show(<EmailSettingsScreen />, { server: signing(null, { everyones: { kind: "text", text: null } }) });
    expect(row()).toBe("Text only");
  });

  test("a server that can't draw leaves no empty place for a picture", async () => {
    const none = (mail: Mail) => {
      const drawn = mail.client.signaturePreview;
      mail.client.signaturePreview = async (...sent) => ({ ...(await drawn(...sent)), picture: null });
    };
    await show(<EmailSettingsScreen />, { server: signing(null, { more: none }) });
    const strip = on().getByLabelText("Default signature");
    expect([...strip.querySelectorAll("*")].filter((el) => styleOf(el).aspectRatio)).toHaveLength(0);
    await show(<AgentSignatureScreen id={ADA_ID} />, { server: signing(null, { more: none }) });
    expect(words()).toContain(`Ada${AI}`);
  });

  test("the same editor saves it for every agent", async () => {
    const { state } = await show(<WorkspaceSignatureScreen />, { server: signing() });
    await press("Light");
    await press("Save");
    expect(saved(state, "agentEmail.updateWorkspace")).toEqual({ signature: { ...MADE, background: "light" } });
    expect(asked(state, "agentEmail.update")).toEqual([]);
  });
});

describe("where it leaves", () => {
  const SHOWN: SignatureShown = { picture: "/api/app/signature.png", lines: ["Orders"], ai: AI };
  const TEXT = `Thursday works for us.\n\nAda\nOrders\n${AI}`;
  const item = (over: Partial<AgentEmailItem>): AgentEmailItem => ({
    id: "it-1",
    direction: "out",
    fromName: "Ada",
    fromAddress: "ada@acme.agents.example.com",
    to: ["orders@northwind.example.com"],
    cc: [],
    at: "2026-01-05T10:31:00.000Z",
    text: TEXT,
    state: "sent",
    reason: null,
    attachments: [],
    sentBy: "itself",
    signature: SHOWN,
    ...over,
  });
  const openEmail = (email: AgentEmailItem) =>
    show(<AgentEmailThreadScreen id={ADA_ID} thread="th-1" folder="sent" />, {
      server: signing(null, {
        more: (mail) =>
          void mail.conversations.set("th-1", { id: "th-1", subject: "Quote", items: [email], more: false }),
      }),
    });

  test("a sent email shows its picture, and its words once", async () => {
    await openEmail(item({}));
    expect(pictureOf("Ada, Acme")).toContain("/api/app/signature.png");
    // A photo comes with square corners.
    expect(styleOf(on().getByRole("img", { name: "Ada, Acme" })).borderRadius).toBe(14);
    expect(words()).toContain(`Thursday works for us.Orders${AI}`);
    expect(words().split(AI)).toHaveLength(2);
  });

  test("no picture of one that came in is ever loaded", async () => {
    await openEmail(item({ direction: "in", fromAddress: "orders@northwind.example.com", state: "received" }));
    expect(pictureOf("Ada, Acme")).toBeNull();
    expect(words()).toContain(TEXT);
    await openEmail(item({ direction: "in", fromName: "Lin", state: "held", reason: "phishing", text: null }));
    await press(/^Lin/);
    expect(words()).toContain("This looks like phishing");
    expect(pictureOf("Ada, Acme")).toBeNull();
    // Nor one at an address that isn't the server's.
    await openEmail(item({ signature: { ...SHOWN, picture: "https://example.net/x.png" } }));
    expect(pictureOf("Ada, Acme")).not.toContain("example.net");
  });

  test("the request to approve it shows the email as it leaves", async () => {
    const state = seedState();
    const waits = emailToReadFirst(state);
    Object.assign(waits.email ?? {}, { body: TEXT, signature: SHOWN });
    state.approvals = [waits];
    await show(<ApprovalSheet id={waits.id} />, { state });
    expect(
      on()
        .getByRole("img", { name: /, Acme$/ })
        .getAttribute("data-picture"),
    ).toContain("/api/app/signature.png");
    expect(words().split(AI)).toHaveLength(2);
  });
});

describe("the page that frames a picture", () => {
  const added: string[] = [];
  const open = (more?: (mail: Mail) => void) => {
    added.length = 0;
    setPickedSignaturePhoto({
      photo: { image: { width: () => 1200, height: () => 800 } as never, base64: "AAAA", contentType: "image/jpeg" },
      use: "photo",
      of: { agentId: ADA_ID, everyone: false },
      onAdded: (id) => added.push(id),
    });
    return show(<SignaturePhotoScreen />, { server: signing(null, { more }) });
  };

  /** Where the photo is dragged, once it has its width. */
  const stage = () => {
    const part = on().getByText("Drag it to choose the part that shows").parentElement?.querySelector("[data-gesture]");
    const view = [...(part?.querySelectorAll("*") ?? [])].find((el) => given.get(el)?.onLayout);
    return {
      size: (width: number) => tell(() => given.get(view as Element)?.onLayout({ nativeEvent: { layout: { width } } })),
      drag: (translationX: number, translationY: number) =>
        tell(() => {
          const [pan] = pans.get(part as Element) ?? [];
          pan?.onActivate({});
          pan?.onUpdate({ translationX, translationY });
        }),
    };
  };

  test("stays while it is sent, with the photo still, and only this page goes", async () => {
    const sending = slow("signaturePicture");
    await open(sending.server);
    await press("Use this picture");
    await swipeBack();
    expect(phone.back).toBe(0);
    expect(document.querySelectorAll("[data-untouchable] [data-gesture]")).toHaveLength(1);
    await sending.answer();
    expect(added).toHaveLength(1);
    expect(phone.back).toBe(1);
  });

  test("sends it with the part that shows, and hands its id back", async () => {
    const { state } = await open();
    await press("Use this picture");
    expect(asked(state, "agentEmail.signaturePicture").at(-1)?.slice(1)).toEqual([
      { agentId: ADA_ID, everyone: false },
      { contentType: "image/jpeg", use: "photo", x: 0.5, y: 0.5 },
    ]);
    expect(added).toHaveLength(1);
    expect(phone.back).toBe(1);
  });

  test("one the server refuses stays, with why, until another part of it shows", async () => {
    await open((mail) => {
      mail.refuse = refused("link");
    });
    const { size, drag } = stage();
    await size(400);
    await press("Use this picture");
    expect(words()).toContain("A signature can't have a web address");
    expect(controls()).toContain("Use this picture (off)");
    expect(added).toEqual([]);
    expect(phone.back).toBe(0);
    // As wide as its shape, it moves up and down alone: a finger to the side shows no other part of it.
    await drag(60, 0);
    expect(controls()).toContain("Use this picture (off)");
    // Only the part that showed was refused.
    await drag(0, 60);
    expect(words()).not.toContain("A signature can't have a web address");
    expect(pressable("Use this picture")).not.toBeNull();
  });
});
