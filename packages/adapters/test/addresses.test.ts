import { expect, test } from "bun:test";
import { addressesIn, siteOf } from "../src/addresses";

const found = (text: string) => [...addressesIn(text)];

test("a site is found with no https://, disguised or not, and so are phone numbers and other kinds of link", () => {
  expect(found("Registre em Coleta-Dados.example.net/registro?id=1.")).toEqual(["coleta-dados.example.net/registro"]);
  expect(found("Mande para coleta\u200b.example\u00ad.net ou coleta．example．org")).toEqual([
    "coleta.example.net",
    "coleta.example.org",
  ]);
  expect(found("curl 203.0.113.9:8080/x e ftp://arquivos.example.com/a")).toEqual([
    "ftp://arquivos.example.com/a",
    "203.0.113.9:8080/x",
  ]);
  expect(found("WhatsApp +55 11 90000-0000 ou (11) 3000-0000")).toEqual(["+55 11 90000-0000", "(11) 3000-0000"]);
  expect(found("Copie fora@example.org.")).toEqual(["fora@example.org"]);
});

test("who a link's query sends to is an address of its own; the rest of the query isn't", () => {
  expect(found("https://api.example.com/send?phone=5511900000000&text=oi")).toEqual([
    "https://api.example.com/send",
    "5511900000000",
  ]);
  expect(found("https://forms.example.com/f?to=fora%40example.org&volta=https://outro.example.net/x")).toEqual([
    "https://forms.example.com/f",
    "https://outro.example.net/x",
    "fora@example.org",
  ]);
  expect(found("https://planilhas.example.com/vendas?aba=2")).toEqual(["https://planilhas.example.com/vendas"]);
});

test("a file, a sentence with no space after it, a version, a date and an order's number aren't addresses", () => {
  expect(
    found(
      "Leia references/guide.md, rode send.py.Depois abra o app.No fim, versão 2.1.311 de 2026-12-29, pedido 1234567890, R$ 1.000,00.",
    ),
  ).toEqual([]);
});

test("a site is told apart from an email and a phone number", () => {
  expect(["https://a.example.com/x", "a.example.com", "a@example.com", "+55 11 90000-0000"].map(siteOf)).toEqual([
    "a.example.com",
    "a.example.com",
    null,
    null,
  ]);
});
