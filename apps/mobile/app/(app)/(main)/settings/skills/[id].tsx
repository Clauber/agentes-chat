import { useLocalSearchParams } from "expo-router";
import { SkillScreen } from "@/features/skills/SkillScreen";

/** A skill of the library (`id`), pushed over Skills. `teach`: it was just installed, so it asks who will know it. */
export default function SettingsSkillRoute() {
  const { id, teach } = useLocalSearchParams<{ id: string; teach?: string }>();
  return <SkillScreen id={id ?? ""} teach={teach === "1"} />;
}
