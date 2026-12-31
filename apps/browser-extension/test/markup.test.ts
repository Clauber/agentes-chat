import { afterEach, expect, test } from "bun:test";
import { domWindow, setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import { markup } from "../src/markup";

const SITE = "https://chat.example";
const goTo = (url: string) => domWindow().happyDOM.setURL(url);
let home: string | undefined;
afterEach(() => {
  document.head.innerHTML = "";
  if (home) goTo(home);
});
/** The address an agent is told of a link pointed at, of each of these. */
function addresses(page: string, links: string[], own = true) {
  home ??= location.href;
  goTo(page);
  document.head.innerHTML = own ? '<meta name="agentes-chat">' : "";
  document.body.innerHTML = `<p>${links.map((href) => `<a href="${href}">Open</a>`).join("")}</p>`;
  const told = markup(document.querySelector("p") as HTMLElement);
  return [...told.matchAll(/<a([^>]*)>/g)].map(
    ([, attributes]) => /href="([^"]*)"/.exec(attributes ?? "")?.[1] ?? null,
  );
}

test("a link pointed at in a page of the app gives away no address that lets in whoever has it", () => {
  const keys = [
    "/invite/KEY",
    `${SITE}/i/KEY/ps`,
    "/login?redirect=%2Finvite%2FKEY",
    "agenteschat://pair?server=https%3A%2F%2Fchat.example&amp;link=KEY",
    "otpauth://totp/Acme:ana?secret=KEY",
    "http://[",
  ];
  expect(addresses(`${SITE}/invite/KEY`, keys)).toEqual(keys.map(() => null));
  // Its bot takes the code from the query; a site's own page is what the person asks about.
  expect(
    addresses(`${SITE}/org/1/home`, ["https://t.me/acme_bot?start=KEY", "https://github.com/acme/site/pull/12"]),
  ).toEqual(["https://t.me/acme_bot", "https://github.com/acme/site/pull/12"]);
});

test("a workspace's page is told by its address, and so is every link of a site", () => {
  const pages = ["/org/1/issues/12", `${SITE}/org/1/c/2?m=3`];
  expect(addresses(`${SITE}/org/1/home`, pages)).toEqual(pages);
  const links = ["/invite/7", "https://t.me/acme_bot?start=7", "mailto:ana@example.com"];
  expect(addresses("https://shop.example/cart", links, false)).toEqual(links);
});
