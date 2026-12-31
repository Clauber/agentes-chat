import { expect, test } from "bun:test";
import { BARE_LINK } from "../src/link-end";

const addresses = (text: string) => [...text.matchAll(new RegExp(BARE_LINK, "g"))].map(([address]) => address);

test("a bare address ends at full-width punctuation, never at a letter of any script or an encoded mark", () => {
  for (const mark of "，。、；：！？（）「」『』【】《》〈〉〔〕［］｛｝｡､｢｣")
    expect(addresses(`看https://example.com/a${mark}b`)).toEqual(["https://example.com/a"]);
  for (const whole of [
    "https://example.com/文档/佐々木",
    "https://example.com/ページ",
    "https://example.com/문서",
    "https://example.com/a%EF%BC%8Cb%E3%80%82",
  ])
    expect(addresses(`${whole} 谢谢`)).toEqual([whole]);
});
