import { afterEach, expect, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import { useTypedNumber } from "@agenteschat/client/lib/use-typed-number";
import { act, cleanup, renderHook } from "@testing-library/react";

afterEach(cleanup);

const t = ((key: string) => key) as unknown as Parameters<typeof useTypedNumber>[0];

/** A number field over a value others set too. */
function field(value: string) {
  const { result, rerender } = renderHook(
    (props: { value: string }) => useTypedNumber(t, "pt-BR", props.value, (value) => rerender({ value })),
    { initialProps: { value } },
  );
  return {
    shown: () => [result.current.text, result.current.invalid],
    type: (text: string) => act(() => result.current.type(text)),
    leave: () => act(() => void result.current.leave()),
    set: (value: string) => rerender({ value }),
  };
}

test("a number field left empty or unread follows the value somebody else sets", () => {
  for (const text of ["", "abc", "1.5.0"]) {
    const f = field("100");
    f.type(text);
    f.leave();
    expect(f.shown()).toEqual([text, text !== ""]);
    f.set("250");
    expect(f.shown()).toEqual(["250", false]);
    // Cleared by somebody else: what was typed here before doesn't come back.
    f.set("");
    expect(f.shown()).toEqual(["", false]);
  }
});

test("while somebody types in it, a number field keeps their text", () => {
  const f = field("100");
  f.type("abc");
  f.set("250");
  expect(f.shown()).toEqual(["abc", true]);
  f.leave();
  expect(f.shown()).toEqual(["250", false]);
  f.type("1500,");
  expect(f.shown()).toEqual(["1500,", false]);
  f.leave();
  expect(f.shown()).toEqual(["1500", false]);
});
