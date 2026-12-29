import { useTranslation } from "react-i18next";
import { AgentAvatar, GroupedList, GroupedRow } from "@/ui";
import { Gap } from "../settings/parts";
import { useSheet } from "../shared/SheetHost";
import type { FullLook } from "./edit";
import { LookTray } from "./LookTray";

/** The agent at its row's end: the look itself, larger than a face that stands beside a name. */
const FACE = 28;

/**
 * An agent's look in a form ("Create agent", "Edit agent"): one row with the agent as it looks now, which opens the
 * same tray as its page does. Each look is worn at once, on the row and on the agent that heads the form: `onOpen`
 * brings that one into sight, over the tray.
 */
export function LookRow({
  look,
  onChange,
  onOpen,
}: {
  look: FullLook;
  onChange: (next: FullLook) => void;
  onOpen: () => void;
}) {
  const { t } = useTranslation();
  const sheet = useSheet();
  const open = () => {
    onOpen();
    sheet.open(<LookTray look={look} onChange={onChange} />);
  };
  return (
    <>
      <Gap />
      <GroupedList>
        <GroupedRow
          icon="palette"
          label={t("newAgentCard.look")}
          valueLeading={<AgentAvatar agent={look} size={FACE} live={false} />}
          chevron
          onPress={open}
        />
      </GroupedList>
    </>
  );
}
