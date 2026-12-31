import { expect, test } from "bun:test";
import { messagePages } from "../src/lib/message-pages";

test("a message's pages: what it is about, then where, and only web addresses", () => {
  const url = "https://shop.example.com/kettle";
  expect(
    messagePages({
      pages: [
        { url, title: "Kettle" },
        { url, title: "Kettle", selection: "Free\n shipping" },
        { url, title: "Kettle", element: { label: "Total", html: "<b>9</b>" } },
        { url: "javascript:alert(1)", title: "No" },
        "no",
      ],
    }).map((p) => [p.what, p.where]),
  ).toEqual([
    ["Kettle", "shop.example.com"],
    ["Free shipping", "Kettle"],
    ["Total", "Kettle"],
  ]);
  expect(messagePages({ pages: "x" })).toEqual([]);
});
