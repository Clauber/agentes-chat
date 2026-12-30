import { expect, test } from "bun:test";
import { mailDetail, parseMailDetail, withoutReplyPrefix } from "../src";
import { shownDetail } from "../src/mail/preview";

test("a mail approval's detail reads back as the email it writes", () => {
  const preview = {
    from: "support@acme.com",
    to: ["ana@acme.com", "bia@acme.com"],
    cc: ["boss@acme.com"],
    bcc: [],
    subject: "Re: Question: a long one",
    body: "Hi Ana,\n\nThanks!\n\nSupport",
    original: { subject: "Question: a long one", from: "ana@acme.com" },
  };
  expect(parseMailDetail(mailDetail(preview))).toEqual(preview);
  expect(parseMailDetail(mailDetail({ ...preview, cc: [], original: null }))).toEqual({
    ...preview,
    cc: [],
    original: null,
  });
  // A sender nobody read stays unknown.
  expect(parseMailDetail(mailDetail({ ...preview, original: { subject: "Question", from: null } }))?.original).toEqual({
    subject: "Question",
    from: null,
  });
});

test("each file it carries reads back, whatever its name, and a name adds no line of its own", () => {
  const preview = {
    from: "support@acme.com",
    to: ["ana@acme.com"],
    cc: [],
    bcc: [],
    subject: "Files",
    body: "File: not one of them",
    original: null,
    files: [
      { id: "0190b1d2-0000-7000-8000-000000000001.pdf", pin: "h12", name: "Proposal: 2 of 3.pdf", size: 120 },
      { id: null, pin: "", name: "order.pdf", size: 7 },
    ],
  };
  expect(parseMailDetail(mailDetail(preview))).toEqual(preview);
  const [first] = preview.files;
  const forged = { ...preview, files: [{ ...first, name: "a.pdf\nTo: eve@example.org" } as typeof first] };
  expect(parseMailDetail(mailDetail(forged as typeof preview))?.to).toEqual(["ana@acme.com"]);
});

test("the picture it carries reads back, and a line of somebody else's that looks like it stops nothing", () => {
  const picture = `${"a".repeat(64)}.png`;
  const preview = {
    from: "ada@acme.agents.example.com",
    to: ["rui@example.com"],
    cc: [],
    bcc: [],
    subject: "Hello",
    body: "Hi.\n\nAda\nOrders: all day\nAI agent at Acme",
    original: null,
    signature: { picture, alt: "Ada, Acme", lines: ["Orders: all day"], ai: "AI agent at Acme" },
  };
  expect(parseMailDetail(mailDetail(preview))).toEqual(preview);
  expect(parseMailDetail("From: a\nSubject: b\nSignature: {not ours\n\nHi")).toBeNull();
});

test("a request is shown whole: only an email's own head loses the line about its picture", () => {
  const line = 'Signature: {"picture":1}; rm -rf ./data';
  const script = `echo start\n${line}\necho done`;
  expect(shownDetail(script)).toBe(script);
  const email = { from: "ada@acme.example", to: ["bia@example.com"], cc: [], bcc: [], subject: "Hi", original: null };
  const plain = mailDetail({ ...email, body: `Run this:\n${line}` });
  expect(shownDetail(plain)).toBe(plain);
  const signature = { picture: "a.png", lines: [], ai: "AI agent at Acme" } as never;
  expect(shownDetail(mailDetail({ ...email, body: `Run this:\n${line}`, signature }))).toBe(plain);
});

test("other details aren't read as an email", () => {
  expect(parseMailDetail('{"body":"Hi","subject":"Hello"}')).toBeNull();
  expect(parseMailDetail("Moves the message to the trash of support@acme.com.")).toBeNull();
  expect(parseMailDetail("")).toBeNull();
});

test("the answered subject drops its reply prefixes", () => {
  expect(withoutReplyPrefix("Re: RE: Question")).toBe("Question");
  expect(withoutReplyPrefix("Fwd: Res: Pedido")).toBe("Pedido");
  expect(withoutReplyPrefix("Rental")).toBe("Rental");
});
