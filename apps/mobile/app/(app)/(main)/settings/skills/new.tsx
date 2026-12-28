import { Redirect, useLocalSearchParams } from "expo-router";
import { InstallScreen } from "@/features/skills/InstallScreen";
import { routeAgent, skillSource } from "@/features/skills/install";

/**
 * Skills to install, pushed over Skills or over the conversation where an agent's card asked for them. `url`: a link on
 * GitHub; `file` and `name`: a .zip sent in a conversation (its Drive id and name); `zip`: one picked on this phone.
 * `agent`: whose card it was, kept only when that card opened this page (`routeAgent`).
 */
export default function SettingsInstallSkillRoute() {
  const { url, file, name, zip, agent } = useLocalSearchParams<{
    url?: string;
    file?: string;
    name?: string;
    zip?: string;
    agent?: string;
  }>();
  const source = skillSource({ url, file, name, zip });
  if (!source) return <Redirect href="/settings/skills" />;
  return <InstallScreen source={source} forAgentId={routeAgent(file ?? url, agent)} />;
}
