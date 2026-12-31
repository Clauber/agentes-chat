import type { TextInputProps } from "react-native";
import { GROUPED_ROW } from "@/ui";
import { SPACE } from "@/ui/rhythm";
import { NEXT_FIELD } from "../settings/parts";
import { TextArea, type TextLimit } from "./TextArea";

/**
 * What a form calls the thing it makes: a line of words that wraps and grows, so a long one is read whole. Return goes on
 * to the next field, as in a field of one line, and the line breaks of what is pasted there become spaces.
 */
export function TitleArea({
  title,
  onTitle,
  style,
  ...props
}: {
  title: string;
  onTitle: (title: string) => void;
  limit: TextLimit;
  style?: TextInputProps["style"];
} & Required<Pick<TextInputProps, "placeholder" | "accessibilityLabel">> &
  Pick<TextInputProps, "editable">) {
  return (
    <TextArea
      {...NEXT_FIELD}
      {...props}
      value={title}
      onChangeText={(text) => onTitle(text.replace(/[\r\n]+/g, " "))}
      scrollEnabled={false}
      minHeight={GROUPED_ROW.minHeight}
      style={[ROOM, style]}
    />
  );
}

/** Of one line, as tall as a row. */
const ROOM = { paddingTop: SPACE[4], paddingBottom: SPACE[4] };
