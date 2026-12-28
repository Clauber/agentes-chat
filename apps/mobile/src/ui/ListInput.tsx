import { continueList, type TextEdit } from "@agenteschat/ui/format";
import { type ComponentPropsWithRef, useLayoutEffect, useRef } from "react";
import { TextInput } from "react-native";

/** Work in native field coordinates. The composer may keep a quote before these words. */
export function ListInput({
  value = "",
  onChangeText,
  onSelectionChange,
  onListCaret,
  ...props
}: ComponentPropsWithRef<typeof TextInput> & { onListCaret: (tail: number) => void }) {
  const range = useRef({ start: value.length, end: value.length });
  const pending = useRef<typeof range.current | TextEdit | null>(null);
  const stale = useRef<{ caret: number | null; words: string } | null>(null);
  useLayoutEffect(() => {
    if (!props.selection) return;
    const { start, end = start } = props.selection;
    range.current = { start, end };
  }, [props.selection]);

  const apply = (edit: TextEdit) => {
    range.current = { start: edit.start, end: edit.end };
    onChangeText?.(edit.value);
    onListCaret(edit.value.length - edit.end);
  };

  const change = (next: string) => {
    // iOS can repeat the native replacement after moving the caret.
    const echo = stale.current;
    stale.current = null;
    if (echo?.words === next) return;
    const key = pending.current;
    pending.current = null;
    const entered = key && !("value" in key);
    const { start, end } = entered ? key : range.current;
    const at = next.length - (value.length - end) - 1;
    if (next[at] === "\n" && next.endsWith(value.slice(end))) {
      const before = next.slice(0, at) + value.slice(start);
      const edit = continueList(before, at, at + end - start);
      if (edit && entered) {
        if (range.current === key) stale.current = { caret: at + 1, words: next };
        apply(edit);
        return;
      }
      // Gboard can commit the newline before Enter in the same batch. A paste has no Enter.
      if (edit && at === start && before === value) {
        pending.current = edit;
        setTimeout(() => {
          if (pending.current === edit) pending.current = null;
        }, 0);
      }
    }
    onChangeText?.(next);
  };

  return (
    <TextInput
      {...props}
      value={value}
      onChangeText={change}
      onKeyPress={({ nativeEvent: { key } }) => {
        const prior = pending.current;
        pending.current = null;
        stale.current = null;
        if (key !== "Enter") return;
        if (prior && "value" in prior) apply(prior);
        else if (value[range.current.start - 1] !== "\n") pending.current = range.current;
      }}
      onSelectionChange={(event) => {
        const native = event.nativeEvent.selection;
        const echo = stale.current;
        if (echo && native.start === echo.caret && native.end === echo.caret) {
          echo.caret = null;
          return;
        }
        stale.current = null;
        range.current = native;
        onSelectionChange?.(event);
      }}
    />
  );
}
