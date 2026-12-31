import { expect, test } from "bun:test";
import { pageAddress, pageLinks, pageName } from "../src";

test("a page's address is what people paste, without what may be private in it", () => {
  expect(pageAddress("https://www.crm.example.com/deals/7/?token=secret#notes")).toBe("crm.example.com/deals/7");
  expect(pageAddress("https://crm.example.com/")).toBeNull();
  expect(pageAddress("chrome://settings")).toBeNull();
});

test("the links to a page are told from another page's that starts alike, each with what it carries after `?`", () => {
  const links = (text: string) => pageLinks(text, "crm.example.com/deals/7");
  expect(links("See https://crm.example.com/deals/7.")).toEqual([""]);
  expect(links("https://crm.example.com/deals/70 and then crm.example.com/deals/7")).toEqual([""]);
  expect(links("[the deal](https://www.CRM.example.com/deals/7/?tab=notes)")).toEqual(["tab=notes"]);
  expect(links("https://crm.example.com/deals/7?tab=notes，合同今天签好")).toEqual(["tab=notes"]);
  expect(links("**https://crm.example.com/deals/7?v=a_** or https://crm.example.com/deals/7?v=B#t.")).toEqual([
    "v=a_",
    "v=B",
  ]);
  expect(links("https://crm.example.com/deals/70")).toEqual([]);
  expect(links("https://crm.example.com/deals/7/files")).toEqual([]);
  expect(links("https://old.crm.example.com/deals/7")).toEqual([]);
  expect(links("https://oldcrm.example.com/deals/7")).toEqual([]);
});

test("a page's name is taken apart from the site's, and too little of one is none", () => {
  expect(pageName("(3) Re: Proposta de fotos - Caixa de entrada - Mail")).toBe("Proposta de fotos");
  expect(pageName("Padaria Modelo · CRM")).toBe("Padaria Modelo");
  expect(pageName("Inbox")).toBeNull();
});
