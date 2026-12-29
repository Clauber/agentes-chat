import { expect, test } from "bun:test";
import { en, ptBR } from "../src/index";
import { leaves } from "./leaves";

/** What the web alone shows, or stands beside a button that does it. */
const FITS = new Set(["req.copyFailed", "errors.role.orderIncomplete"]);

const MOUSE = {
  en: /\b(click(s|ed|ing)?|refresh|reload|drop (it|the|just)|drag|this window|opens this page)\b/i,
  pt: /\b(cli(que|car|ca|cando)|atualize a página|recarregue|solte|arraste|esta janela|abre esta página)\b/i,
};

test("errors, import requests and connect guides, which the phone shows too, ask for nothing a phone can't do", () => {
  const said = (of: typeof en | typeof ptBR, words: RegExp) =>
    leaves({
      errors: of.errors,
      apps: of.apps.dialog,
      req: of.onboarding.import.request,
      read: of.onboarding.import.errors,
      ways: of.connectors.howShort,
      keys: of.connectFlow.keyGuide,
      goesOn: { line: of.plugins.flow.goesOn },
    }).filter(([key, v]) => typeof v === "string" && words.test(v) && !FITS.has(key));
  expect(said(en, MOUSE.en)).toEqual([]);
  expect(said(ptBR, MOUSE.pt)).toEqual([]);
});
