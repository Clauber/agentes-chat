import { describe, expect, test } from "bun:test";
import type { ArtifactDetail } from "@agenteschat/client";
import { supportsDocumentTalk } from "../../src/features/files/document-preview";
import {
  fileInfo,
  isLocalPdf,
  localPdfPath,
  PDF_PREVIEW_MAX_BYTES,
  pdfPreviewable,
} from "../../src/features/files/logic";
import { completePdf, readablePages } from "../../src/features/files/pdf";

type Input = Pick<ArtifactDetail, "kind" | "title" | "content">;
const upload = (name: string, contentType: string, size: number): Input => ({
  kind: "file",
  title: name,
  content: { kind: "file", name, contentType, size, sha256: "x" },
});

describe("a PDF's first page on its cards", () => {
  test("a PDF up to the cap draws its first page; a heavier one, another file, an unknown size keep their tile", () => {
    expect(pdfPreviewable(upload("report.pdf", "application/pdf", 2 * 1024 * 1024))).toBe(true);
    // Stored as plain bytes, it goes by its name.
    expect(pdfPreviewable(upload("report.pdf", "application/octet-stream", 1000))).toBe(true);
    expect(pdfPreviewable(upload("big.pdf", "application/pdf", PDF_PREVIEW_MAX_BYTES + 1))).toBe(false);
    expect(pdfPreviewable(upload("report.pdf", "application/pdf", PDF_PREVIEW_MAX_BYTES))).toBe(true);
    expect(pdfPreviewable(upload("empty.pdf", "application/pdf", 0))).toBe(false);
    expect(pdfPreviewable(upload("notes.txt", "text/plain", 1000))).toBe(false);
    expect(pdfPreviewable(undefined)).toBe(false);
  });

  test("a file picked on the phone is read from its own path, its escaped name as the renderer needs it", () => {
    expect(isLocalPdf({ type: "application/pdf", name: "x" })).toBe(true);
    expect(isLocalPdf({ type: "", name: "Contract.PDF" })).toBe(true);
    expect(isLocalPdf({ type: "image/png", name: "photo.png" })).toBe(false);
    expect(localPdfPath("file:///tmp/My%20Report%20%C3%A9.pdf")).toBe("/tmp/My Report é.pdf");
    expect(localPdfPath("/already/a/path.pdf")).toBe("/already/a/path.pdf");
    // A link that doesn't decode stays as it is rather than breaking the composer.
    expect(localPdfPath("file:///bad%E0.pdf")).toBe("/bad%E0.pdf");
  });
});

describe("the full PDF reader", () => {
  test("a partial cache entry needs a fresh download even when it has bytes", () => {
    expect(completePdf(null, 200)).toBe(false);
    expect(completePdf(0, 0)).toBe(false);
    expect(completePdf(120, 200)).toBe(false);
    expect(completePdf(201, 200)).toBe(false);
    expect(completePdf(200, 200)).toBe(true);
  });
  test("zero pages or broken dimensions show a failure instead of an empty list", () => {
    const first = { width: 500, height: 900 };
    expect(readablePages([first, { width: 500, height: 250 }])).toBe(true);
    expect(readablePages([])).toBe(false);
    for (const bad of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(readablePages([first, { width: bad, height: 300 }])).toBe(false);
      expect(readablePages([first, { width: 500, height: bad }])).toBe(false);
    }
  });
});

test("an extension-only PDF can be read with no conversation button or marking gesture", () => {
  const untyped = upload("report.pdf", "application/octet-stream", 1000);
  expect(fileInfo(untyped).view).toBe("pdf");
  expect(supportsDocumentTalk(fileInfo(untyped).view, untyped)).toBe(false);
  expect(supportsDocumentTalk("pdf", upload("report.pdf", "application/pdf", 1000))).toBe(true);
  expect(supportsDocumentTalk("html", upload("report.html", "text/html", 1000))).toBe(true);
  expect(supportsDocumentTalk("html", upload("report.html", "application/octet-stream", 1000))).toBe(false);
  expect(supportsDocumentTalk("pdf", upload("report.pdf", "text/html", 1000))).toBe(false);
  expect(supportsDocumentTalk("html", { kind: "html" })).toBe(true);
});
