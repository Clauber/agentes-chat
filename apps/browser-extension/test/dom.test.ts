import { expect, test } from "bun:test";
import { samePage } from "../src/dom";

test("a page that keeps its state in the hash stays the same page, and a route in it is another one", () => {
  const page = "https://music.example.com/drums?kit=2";
  expect(samePage(`${page}#data=116-n-44`)).toBe(samePage(`${page}#data=90`));
  expect(samePage(`${page}#comments`)).toBe(page);
  expect(samePage("https://app.example.com/#/orders/1")).not.toBe(samePage("https://app.example.com/#/orders/2"));
  expect(samePage("https://app.example.com/#!/orders/1")).not.toBe(samePage("https://app.example.com/#!/orders/2"));
});
