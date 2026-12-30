import { addSlide, deleteSlides, initSlides, SYSTEM, slideIdsOf, slidesToData } from "@agenteschat/live";
import type { Meta, StoryObj } from "@storybook/react-vite";
import type { ReactNode } from "react";
import { I18nextProvider } from "react-i18next";
import * as Y from "yjs";
import { loadI18n } from "@/i18n";
import { PublicDriveListing } from "@/public-drive/PublicDrive";
import { PublicHome, ReportForm, ReportSent } from "@/public-drive/PublicPages";

const meta = {
  title: "Web/Files/Public Drive",
  parameters: {
    layout: "fullscreen",
    covers: { files: ["public-drive/PublicDrive.tsx", "public-drive/PublicPages.tsx"] },
  },
  loaders: [async () => ({ i18n: await loadI18n("en") })],
} satisfies Meta;
export default meta;

const server = { product: "agentes.chat", report: true };
const page = (content: ReactNode): StoryObj => ({
  render: (_args, { loaded }) => <I18nextProvider i18n={loaded.i18n}>{content}</I18nextProvider>,
});
const file = { key: "example", name: "Schedule.txt", preview: false, media: null };
const story = (title: string | null, expiresAt: string | null = "2030-04-05T15:00:00.000Z") =>
  page(
    <PublicDriveListing
      code="example"
      data={title ? { single: true, files: [{ ...file, title }], expiresAt } : null}
      server={server}
    />,
  );

export const SharedFile = story("Production schedule");
export const UntilRevoked = {
  ...story("Production-schedule-for-the-international-summer-campaign-and-final-deliveries.txt", null),
  tags: ["narrow"],
};
/** A story's `beforeEach`: the link's file answers at the end of its address with `body`. */
const answers = (end: string, body: () => BodyInit) => () => {
  const real = window.fetch;
  window.fetch = (async (input: RequestInfo | URL, init?: RequestInit) =>
    String(input instanceof Request ? input.url : input).endsWith(`/api/public-drive/example/example/${end}`)
      ? new Response(body())
      : real(input, init)) as typeof fetch;
  return () => {
    window.fetch = real;
  };
};
const deck = () => {
  const doc = new Y.Doc();
  initSlides(doc, SYSTEM);
  deleteSlides(doc, slideIdsOf(doc), SYSTEM);
  addSlide(doc, { layout: "title-only", title: "Summer campaign" }, SYSTEM);
  addSlide(doc, { title: "What is left", body: "- Final cut\n- Posters for the stores\n- Launch date" }, SYSTEM);
  return JSON.stringify({ kind: "deck", deck: slidesToData(doc) });
};
const shared = (name: string, media: string | null, preview: boolean) =>
  page(
    <PublicDriveListing
      code="example"
      data={{ single: true, files: [{ ...file, name, title: name, media, preview }], expiresAt: null }}
      server={server}
    />,
  );
export const Presentation = {
  ...shared("Summer campaign", null, true),
  beforeEach: answers("preview", deck),
  tags: ["narrow"],
};
/** Two pages of a small PDF, written by hand. */
const pdf = () => {
  const text = (line: string) => `BT /F 28 Tf 72 700 Td (${line}) Tj ET`;
  const leaf = (content: number) =>
    `<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents ${content} 0 R/Resources<</Font<</F 7 0 R>>>>>>`;
  const stream = (body: string) => `<</Length ${body.length}>>stream\n${body}\nendstream`;
  const objects = [
    "<</Type/Catalog/Pages 2 0 R>>",
    "<</Type/Pages/Kids[3 0 R 4 0 R]/Count 2>>",
    leaf(5),
    leaf(6),
    stream(text("Production schedule")),
    stream(text("Final deliveries")),
    "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>",
  ];
  let out = "%PDF-1.4\n";
  const at = objects.map((object, i) => {
    const start = out.length;
    out += `${i + 1} 0 obj${object}endobj\n`;
    return `${String(start).padStart(10, "0")} 00000 n \n`;
  });
  const size = objects.length + 1;
  return `${out}xref\n0 ${size}\n0000000000 65535 f \n${at.join("")}trailer<</Size ${size}/Root 1 0 R>>\nstartxref\n${out.length}\n%%EOF`;
};
export const Pdf = {
  ...shared("Production schedule.pdf", "application/pdf", false),
  beforeEach: answers("content", pdf),
  tags: ["narrow"],
};
/** One pdf.js can't read: the file is still there to download. */
export const PdfUnreadable = {
  ...shared("Production schedule.pdf", "application/pdf", false),
  beforeEach: answers("content", () => "not a PDF"),
};
export const Loading = page(<PublicDriveListing code="example" data={undefined} server={server} />);
export const Unavailable = story(null);
/** On a server where nobody reads reports, under a registered host's own long name. */
export const WithoutReport = {
  ...page(
    <PublicDriveListing
      code="example"
      data={{ single: true, files: [{ ...file, title: "Production schedule" }], expiresAt: null }}
      server={{ product: "Northwind International Logistics Workspace", report: false }}
    />,
  ),
  tags: ["narrow"],
};
export const FirstPage = { ...page(<PublicHome server={server} />), tags: ["narrow"] };
export const Report = {
  ...page(<ReportForm link="https://files.example.com/s/Zx3kQ9vT1mLw8RbN5cYdEa" />),
  tags: ["narrow"],
};
export const ReportThanks = { ...page(<ReportSent />), tags: ["narrow"] };
