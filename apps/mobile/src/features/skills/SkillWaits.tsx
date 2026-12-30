import type { useSkill } from "@agenteschat/client";
import { SheetTitle, useFontScale } from "@/ui";
import { textLineOf } from "@/ui/Text";
import { LoadFailed } from "../shared/FirstUse";
import { TextBones } from "../shared/TextBones";

/** A tray about a skill whose text is still on its way, or didn't come: opened from the list, only its name is known. */
export function SkillWaits({ title, skill }: { title: string; skill: ReturnType<typeof useSkill> }) {
  const { height } = textLineOf("body", useFontScale());
  return (
    <>
      <SheetTitle title={title} />
      {skill.isError ? (
        <LoadFailed error={skill.error} onRetry={() => void skill.refetch()} />
      ) : (
        <TextBones line={height} />
      )}
    </>
  );
}
