import { useLocalSearchParams } from "expo-router";
import { SetupStepScreen } from "@/features/agents/setup/SetupStepScreen";

/**
 * One step of a setup checklist (`?step=apps|where|who|how`, the right hand's `apps`, and `about` in a personal
 * workspace), from the card in its DM or on its screen; `who` from the agent's page too. `text`: what the person
 * already typed or tapped on the card, row 1's sentence filled in. `mode`: the choice `who` opens at.
 */
export default function AgentStepRoute() {
  const { id, step, text, mode } = useLocalSearchParams<{ id: string; step?: string; text?: string; mode?: string }>();
  return <SetupStepScreen key={`${id}-${step}`} agentId={id ?? ""} step={step} text={text} mode={mode} />;
}
