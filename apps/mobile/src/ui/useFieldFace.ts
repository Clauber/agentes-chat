import { useContext } from "react";
import { OnCard } from "./on-card";
import { useTheme } from "./theme";

/**
 * The face of what people write in (a line, a paragraph, a code's box). On a screen's paper (ADR 0339) it is one soft
 * step with no line around it, and inside a soft card a plate standing on it; in a conversation, the page's white in its
 * hairline. A refused one has the danger's line, and a system that asks for more contrast a strong line everywhere.
 */
export function useFieldFace(invalid = false) {
  const { colors, paper, moreContrast } = useTheme();
  const plate = useContext(OnCard) && paper;
  const line = moreContrast ? colors.lineStrong : paper && !plate ? "transparent" : colors.line;
  return {
    backgroundColor: plate ? colors.lift : colors.raised,
    borderColor: invalid ? colors.danger : line,
    borderRadius: paper ? 18 : 14,
  };
}
