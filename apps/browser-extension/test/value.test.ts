import { expect, test } from "bun:test";
import { amountIn, isPrice, nearby, reached, written } from "../src/value";

const read = (text: string) => amountIn(text)?.value ?? null;

test("a number is read as each page writes it", () => {
  expect(read("R$ 3,10")).toBe(3.1);
  expect(read("R$ 1.234,56 à vista")).toBe(1234.56);
  expect(read("$1,299.00")).toBe(1299);
  expect(read("1 234,5 kg")).toBe(1234.5);
  expect(read("2.500 pontos")).toBe(2500);
  expect(read("1.234.567")).toBe(1234567);
  expect(read("0,125")).toBe(0.125);
  expect(read("Faltam 3 de 10")).toBe(3);
  expect(read("Nota 4.")).toBe(4);
  expect(read("-R$ 20,00")).toBe(-20);
  expect(read("Esgotado")).toBeNull();
});

test("the number to wait for starts near today's, written as the page writes", () => {
  const offer = (text: string, to: "below" | "above") => {
    const like = amountIn(text);
    return like && written(nearby(like.value, to, like.places), like);
  };
  expect(offer("R$ 3,10", "below")).toBe("2,90");
  expect(offer("R$ 3,10", "above")).toBe("3,30");
  expect(offer("$1,299.00", "below")).toBe("1,200.00");
  expect(offer("2.500", "above")).toBe("2.700");
  expect(offer("1 item", "below")).toBe("0");
  expect(offer("R$ 0,02", "below")).toBe("0,01");
});

test("only what the person asked for is news", () => {
  expect(reached({ kind: "below", value: 2.9 }, "R$ 3,10", "R$ 2,95")).toBe(false);
  expect(reached({ kind: "below", value: 2.9 }, "R$ 3,10", "R$ 2,90")).toBe(true);
  expect(reached({ kind: "above", value: 10 }, "9", "12")).toBe(true);
  // "Sold out" where a price was is no price that fell.
  expect(reached({ kind: "below", value: 2.9 }, "R$ 3,10", "Esgotado")).toBe(false);
  expect(reached({ kind: "change" }, "Em  análise", "Em análise")).toBe(false);
  expect(reached({ kind: "change" }, "Em análise", "Aprovado")).toBe(true);
  expect(isPrice("R$ 3,10")).toBe(true);
  expect(isPrice("4 dias úteis")).toBe(false);
});
