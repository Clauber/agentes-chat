import { SOUND_GROUPS } from "@agenteschat/client/lib/sounds";
import { useTranslation } from "react-i18next";
import { type SoundChoice, setSoundChoice, setSoundGroupOn, useSoundChoice, useSoundPrefs } from "@/lib/sounds";
import { GroupedHeader, GroupedList, GroupedRow } from "@/ui";
import { Gap } from "../settings/parts";
import { useSoundLabel } from "./PreferencePages";
import { Page } from "./parts";
import { useMePickers } from "./pickers";

const CHOICES: readonly SoundChoice[] = ["tactile", "sky", "pixel", "off"];

/**
 * Sons, kept on this phone (ADR 0070): the style, heard as it is picked, or none; then how loud, and each kind on or
 * off, which rest while there is no sound at all.
 */
export function SoundsPage() {
  const { t } = useTranslation();
  const chosen = useSoundChoice();
  const { off } = useSoundPrefs();
  const styleLabel = useSoundLabel();
  const { pickVolume, volumeValue } = useMePickers();
  const silent = chosen === "off";
  return (
    <Page title={t("mobile.me.sounds")}>
      <Gap />
      <GroupedList>
        {CHOICES.map((choice) => (
          <GroupedRow
            key={choice}
            label={choice === "off" ? t("mobile.me.soundsOff") : styleLabel(choice)}
            checked={choice === chosen}
            onPress={() => setSoundChoice(choice)}
          />
        ))}
      </GroupedList>
      <Gap />
      <GroupedList>
        <GroupedRow
          label={t("settings.sounds.volume")}
          value={volumeValue}
          menu
          disabled={silent}
          onPress={pickVolume}
        />
      </GroupedList>
      <GroupedHeader>{t("settings.sounds.which")}</GroupedHeader>
      <GroupedList>
        {SOUND_GROUPS.map((group) => {
          const on = !silent && !off.includes(group);
          return (
            <GroupedRow
              key={group}
              label={t(`settings.sounds.group.${group}`)}
              toggle={on}
              disabled={silent}
              onPress={() => setSoundGroupOn(group, !on)}
            />
          );
        })}
      </GroupedList>
    </Page>
  );
}
