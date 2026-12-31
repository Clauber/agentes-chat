import { useLocalSearchParams } from "expo-router";
import { SkillScreen } from "@/features/skills/SkillScreen";
import { SkillVersionScreen } from "@/features/skills/VersionScreen";

/**
 * A skill of the library (`id`), pushed over Skills. `teach`: it was just installed, so it asks who will know it.
 * `change`: open on that change of it. `version`: that line of its history, pushed over its page.
 */
export default function SettingsSkillRoute() {
  const { id, teach, change, version } = useLocalSearchParams<{
    id: string;
    teach?: string;
    change?: string;
    version?: string;
  }>();
  if (version) return <SkillVersionScreen id={id ?? ""} event={version} />;
  return <SkillScreen id={id ?? ""} teach={teach === "1"} change={change} />;
}
