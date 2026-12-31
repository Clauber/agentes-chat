import { Text as RNText } from "react-native";
import { type ChipLine, Icon, InlineMark, MARK_GAP, type TextVariant } from "@/ui";
import { useColors } from "../shared/hooks";
import { useChipLine } from "./look";

/**
 * A link in a message the reader can't open (a message or a file out of reach, deleted, or in a place they don't
 * see): its words in the quiet tone, regular, after a lock, with no plate, so it reads as a line of the message, never
 * as a highlighted word or a pill one could tap. `ink`: over a solid bubble of mine, the bubble's words' color, where
 * the quiet tone faded into the bubble.
 */
export function UnreachableRef({
  label,
  line,
  ink,
}: {
  label: string;
  line: ChipLine | TextVariant;
  ink?: string | undefined;
}) {
  const c = useColors();
  const at = useChipLine(line);
  const color = ink ?? c.muted;
  return (
    <RNText accessibilityLabel={label} style={{ color }}>
      <InlineMark line={at}>{(size) => <Icon name="lock" size={size} color={color} />}</InlineMark>
      {MARK_GAP}
      {label}
    </RNText>
  );
}
