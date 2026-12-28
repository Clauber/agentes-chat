import { expect, mock, test } from "bun:test";
import type { TextInputProps } from "react-native";
import { field, press, show, tell, type } from "../render";

const native = await import("react-native");
const NativeTextInput = native.TextInput;
let input: TextInputProps;
mock.module("react-native", () => ({
  ...native,
  TextInput: (props: TextInputProps) => {
    input = props;
    return <NativeTextInput {...props} />;
  },
}));
const { Composer } = await import("../../src/ui/Composer");

const select = (start: number, end = start) =>
  tell(() => input.onSelectionChange?.({ nativeEvent: { selection: { start, end } } } as never));
const key = (key: string) => tell(() => input.onKeyPress?.({ nativeEvent: { key } } as never));
const change = (text: string) => tell(() => input.onChangeText?.(text));

async function enter(value: string, start = value.length, end = start, selectionFirst = false, next?: string) {
  await type("Message", value);
  await select(start, end);
  await key("Enter");
  const nativeText = next ?? `${value.slice(0, start)}\n${value.slice(end)}`;
  const nativeCaret = nativeText.length - value.slice(end).length;
  if (selectionFirst) await select(nativeCaret);
  await change(nativeText);
  if (!selectionFirst) await select(nativeCaret);
}

test.each([
  ["1. First", "1. First\n2. "],
  ["  1) First", "  1) First\n  2) "],
  ["7. Seventh", "7. Seventh\n8. "],
  ["1. First\n2. ", "1. First\n"],
  ["```\n1. Code", "```\n1. Code\n"],
  ["ordinary text", "ordinary text\n"],
])("Return after %j leaves %j", async (value, expected) => {
  await show(<Composer placeholder="Message" onSend={() => {}} />);
  await enter(value);
  expect(field("Message").value).toBe(expected);
});

test.each([false, true])("Return in the middle preserves the suffix, selection first %s", async (selectionFirst) => {
  await show(<Composer placeholder="Message" onSend={() => {}} />);
  await enter("intro\n7. First rest\nlast", 14, 14, selectionFirst);
  expect(field("Message").value).toBe("intro\n7. First\n8.  rest\nlast");
  expect(input.selection).toEqual({ start: 18, end: 18 });
  await key("N");
  await change("intro\n7. First\n8. N rest\nlast");
  expect(field("Message").value).toBe("intro\n7. First\n8. N rest\nlast");
});

test.each([false, true])(
  "Return replaces selected words and the next key follows the marker, selection first %s",
  async (selectionFirst) => {
    await show(<Composer placeholder="Message" onSend={() => {}} />);
    await enter("1. First selected suffix", 9, 17, selectionFirst);
    expect(field("Message").value).toBe("1. First \n2.  suffix");
    expect(input.selection).toEqual({ start: 13, end: 13 });
    await key("N");
    await change("1. First \n2. N suffix");
    await select(14);
    expect(field("Message").value).toBe("1. First \n2. N suffix");
  },
);

test("iOS can repeat the unformatted change after replacing a selected item", async () => {
  await show(<Composer placeholder="Message" onSend={() => {}} />);
  await enter("1. First\n2. More", 3, 8);
  await change("1. \n\n2. More");
  expect(field("Message").value).toBe("1. \n2. \n2. More");
  expect(input.selection).toEqual({ start: 7, end: 7 });
});

test.each([
  ["1. teh", 6, "1. the\n", "1. the\n2. "],
  ["7. im suffix", 5, "7. I'm\n suffix", "7. I'm\n8.  suffix"],
])("Return keeps corrected words in %j", async (value, caret, nativeText, expected) => {
  await show(<Composer placeholder="Message" onSend={() => {}} />);
  await enter(value, caret, caret, false, nativeText);
  expect(field("Message").value).toBe(expected);
  const at = expected.length - value.slice(caret).length;
  expect(input.selection).toEqual({ start: at, end: at });
});

test("Gboard can report Enter after committing the correction and newline", async () => {
  await show(<Composer placeholder="Message" onSend={() => {}} />);
  await type("Message", "1. Teh");
  await select(6);
  await key("Backspace");
  await change("1. ");
  await select(3);
  await tell(() => {
    input.onChangeText?.("1. The");
    input.onSelectionChange?.({ nativeEvent: { selection: { start: 6, end: 6 } } } as never);
    input.onChangeText?.("1. The\n");
    input.onSelectionChange?.({ nativeEvent: { selection: { start: 7, end: 7 } } } as never);
    input.onKeyPress?.({ nativeEvent: { key: "Enter" } } as never);
  });
  expect(field("Message").value).toBe("1. The\n2. ");
  expect(input.selection).toEqual({ start: 10, end: 10 });
});

test("a pasted newline does not continue a list on the next Return", async () => {
  await show(<Composer placeholder="Message" onSend={() => {}} />);
  await type("Message", "1. First");
  await select(8);
  await change("1. First\n");
  await select(9);
  await key("Enter");
  expect(field("Message").value).toBe("1. First\n");
  await change("1. First\n\n");
  expect(field("Message").value).toBe("1. First\n\n");
});

test("a delayed Enter after a newline cannot change a later paste on the previous line", async () => {
  await show(<Composer placeholder="Message" onSend={() => {}} />);
  await type("Message", "1. Alpha");
  await select(8);
  await change("1. Alpha\n");
  await select(9);
  await key("Enter");
  await select(8);
  await change("1. Alphas\n");
  expect(field("Message").value).toBe("1. Alphas\n");
});

test("a tap before the marker after an early selection moves the caret", async () => {
  await show(<Composer placeholder="Message" onSend={() => {}} />);
  await enter("1. First", 8, 8, true);
  await select(9);
  expect(input.selection).toBeUndefined();
});

test("a multiline paste stays verbatim", async () => {
  await show(<Composer placeholder="Message" onSend={() => {}} />);
  await type("Message", "1. First");
  await select(8);
  await change("1. First\npasted\nlines");
  expect(field("Message").value).toBe("1. First\npasted\nlines");
});

test("sending keeps the continued numbers and empties the composer", async () => {
  const sent: string[] = [];
  await show(<Composer placeholder="Message" onSend={(text) => sent.push(text)} />);
  await enter("1. First");
  expect(field("Message").value).toBe("1. First\n2. ");
  await key("S");
  await change("1. First\n2. Second");
  await press("Send");
  await new Promise((r) => requestAnimationFrame(r));
  expect(sent).toEqual(["1. First\n2. Second"]);
  expect(field("Message").value).toBe("");
});
