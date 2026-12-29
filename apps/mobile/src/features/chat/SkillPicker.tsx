import { useAgentSkills } from "@agenteschat/client";
import { skillLine, skillsInRun, skillTitle } from "@agenteschat/client/lib/skills";
import { useTranslation } from "react-i18next";
import { ScrollView, useWindowDimensions } from "react-native";
import { useMeId, useOrgId } from "../shared/hooks";
import { PICKER_ROOM, PickerRow } from "./ChannelPicker";
import { ComposerPopover } from "./ComposerPopover";

/**
 * The "/" picker (the "#" picker's card): the skills on for the agent spoken to, the team's and one's own, whose name
 * has the query. Tapping one starts the message with a request to use it. Nothing when none matches.
 */
export function SkillPicker({
  query,
  agentId,
  prefix,
  pick,
}: {
  query: string;
  agentId: string;
  /** Before the request: "@handle " in a channel, nothing in the agent's own conversation. */
  prefix: string;
  pick: (words: string) => void;
}) {
  const { t } = useTranslation();
  const maxHeight = useWindowDimensions().height * PICKER_ROOM;
  const meId = useMeId() ?? "";
  const skills = useAgentSkills(useOrgId(), agentId).data ?? [];
  const found = skillsInRun(skills, meId).filter((s) => s.name.toLowerCase().includes(query.toLowerCase()));
  if (found.length === 0) return null;
  return (
    <ComposerPopover label={t("skills.title")}>
      <ScrollView keyboardShouldPersistTaps="always" style={{ flexGrow: 0, maxHeight }}>
        {found.map((s, i) => (
          <PickerRow
            key={s.id}
            first={i === 0}
            icon="bolt"
            name={`/${s.name}`}
            line={skillLine(s)}
            said={[`/${s.name}`, skillLine(s)].filter(Boolean).join(", ")}
            onPress={() => pick(`${prefix}${t("composer.skillInsert", { name: skillTitle(s) })}`)}
          />
        ))}
      </ScrollView>
    </ComposerPopover>
  );
}
