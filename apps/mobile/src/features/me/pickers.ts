import { SOUND_VOLUMES, type SoundVolume } from "@agenteschat/client/lib/sounds";
import { useTranslation } from "react-i18next";
import { setSoundVolume, useSoundPrefs } from "@/lib/sounds";
import { type ThemePreference, useTheme } from "@/ui";
import { pickOne } from "../shared/PickerSheet";

/**
 * A few fixed choices that change in the app's menu, the one in use checked: how loud the sounds are, from their page,
 * and the app's theme from a setting found by its name (Você draws the three, `ThemeCards`).
 */
export function useMePickers() {
  const { t } = useTranslation();
  const theme = useTheme();
  const { volume } = useSoundPrefs();
  const pickVolume = () => {
    void pickOne({
      title: t("settings.sounds.volume"),
      value: volume,
      options: SOUND_VOLUMES.map((v) => ({ key: v, label: t(VOLUME_LABEL[v]) })),
    }).then((key) => {
      if (key) setSoundVolume(key as SoundVolume);
    });
  };
  const pickTheme = () => {
    const choices: ThemePreference[] = ["system", "light", "dark"];
    void pickOne({
      title: t("shell.theme"),
      value: theme.preference,
      options: choices.map((choice) => ({ key: choice, label: t(`mobile.theme.${choice}`) })),
    }).then((key) => {
      if (key) theme.setPreference(key as ThemePreference);
    });
  };
  return { pickVolume, pickTheme, volumeValue: t(VOLUME_LABEL[volume]) };
}

const VOLUME_LABEL = {
  quiet: "settings.sounds.volumeQuiet",
  normal: "settings.sounds.volumeNormal",
  loud: "settings.sounds.volumeLoud",
} as const satisfies Record<SoundVolume, string>;
