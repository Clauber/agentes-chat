import type { BrainSpeed } from "@agenteschat/client";
import { SPEEDS } from "@agenteschat/client/lib/brain-advanced";
import { useTranslation } from "react-i18next";
import { GroupedRow } from "@/ui";
import { pickOne } from "../shared/PickerSheet";

/** Velocidade (ADR 0149): Padrão or Rápida, a row like Esforço's; what Rápida costs is behind its ⓘ. */
export function SpeedRow({
  value,
  onChange,
  disabled = false,
}: {
  value: BrainSpeed;
  onChange: (speed: BrainSpeed) => void;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const label = t("agentPage.work.brain.speed");
  const name = (s: BrainSpeed) => t(`agentPage.work.brain.speeds.${s}`);
  const open = async () => {
    const picked = await pickOne({
      title: label,
      options: SPEEDS.map((s) => ({ key: s, label: name(s) })),
      value,
      lit: true,
    });
    const speed = SPEEDS.find((s) => s === picked);
    if (speed && speed !== value) onChange(speed);
  };
  return (
    <GroupedRow
      label={label}
      value={name(value)}
      hint={{ name: t("common.about", { label }), text: t("agentPage.work.brain.speedText") }}
      menu
      disabled={disabled}
      onPress={() => void open()}
    />
  );
}
