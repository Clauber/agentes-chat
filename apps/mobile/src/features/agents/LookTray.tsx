import { isHexColor } from "@agenteschat/ui/agent/engine";
import { LinearGradient } from "expo-linear-gradient";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, useWindowDimensions, View } from "react-native";
import { AgentAvatar, haptics, IconButton, PressScale, SheetTitle, Shelf } from "@/ui";
import { SPACE } from "@/ui/rhythm";
import { useColors } from "../shared/hooks";
import { AGENT_ACCESSORIES, AGENT_COLORS, AGENT_EYES } from "../shared/logic";
import { useSheet } from "../shared/SheetHost";
import { ColorPage } from "./ColorSheet";
import { type FullLook, shuffleLook } from "./edit";

/** A tile and the face in it. They are smaller on a short screen, where the tray would cover who it dresses. */
const TILES = { tile: 60, face: 46 };
const SMALL = { tile: 52, face: 40 };
const SHORT = 800;
/** Every group of choices has its rows this long: the eyes take one whole. */
const ACROSS = 5;
/** The face's own corner, 30% of its side. */
const cornerOf = (face: number) => face * 0.3;

/** The custom color's tile before one is picked: the presets' tops, as a rainbow. */
export const RAINBOW = ["#f58aa6", "#f3c25c", "#5fcf8b", "#8cc3ff", "#ae8cf7"] as const;

/**
 * What an agent looks like, tried on: its colors, its eyes and what it wears, each drawn on the agent as it looks now,
 * the chosen one on a plate. A tap wears it at once (`onChange`), so whoever opens the tray shows it on the agent over
 * it. A color of one's own is the tray's next page.
 */
export function LookTray({ look: opened, onChange }: { look: FullLook; onChange: (next: FullLook) => void }) {
  const { t } = useTranslation();
  const sheet = useSheet();
  const [look, setLook] = useState(opened);
  const { tile, face } = useWindowDimensions().height < SHORT ? SMALL : TILES;
  const wear = (next: FullLook) => {
    setLook(next);
    onChange(next);
  };
  const pick = (next: FullLook) => {
    haptics.selection();
    wear(next);
  };
  const own = isHexColor(look.color);
  const drawn = (as: FullLook) => <AgentAvatar agent={as} size={face} live={false} />;
  const choice = (key: string, label: string, on: boolean, next: FullLook, as = next) => (
    <Choice key={key} label={label} on={on} tile={tile} face={face} onPress={() => pick(next)}>
      {drawn(as)}
    </Choice>
  );
  return (
    <>
      <SheetTitle
        title={t("newAgentCard.look")}
        trailing={
          <IconButton soft icon="sparkle" label={t("newAgentCard.shuffle")} onPress={() => pick(shuffleLook(look))} />
        }
      />
      <View style={styles.groups}>
        <Group label={t("look.color")} tile={tile}>
          {AGENT_COLORS.map((color) =>
            choice(color, t(`look.colors.${color}`), look.color === color, { ...look, color }),
          )}
          <Choice
            key="own"
            label={t("look.customColor")}
            on={own}
            tile={tile}
            face={face}
            onPress={() =>
              sheet.push(
                <ColorPage value={look.color} onChange={(color) => wear({ ...look, color })} onDone={sheet.back} />,
              )
            }
          >
            {own ? (
              drawn(look)
            ) : (
              <LinearGradient
                colors={RAINBOW}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
                style={{ width: face, height: face, borderRadius: cornerOf(face), borderCurve: "continuous" }}
              />
            )}
          </Choice>
        </Group>
        <Group label={t("look.eyes")} tile={tile}>
          {/* Bare: the eyes are what changes. */}
          {AGENT_EYES.map((eyes) =>
            choice(
              eyes,
              t(`look.eyesNames.${eyes}`),
              look.eyes === eyes,
              { ...look, eyes },
              { ...look, eyes, accessory: "none" },
            ),
          )}
        </Group>
        <Group label={t("look.accessory")} tile={tile}>
          {AGENT_ACCESSORIES.map((accessory) =>
            choice(accessory, t(`look.accessories.${accessory}`), look.accessory === accessory, { ...look, accessory }),
          )}
        </Group>
      </View>
    </>
  );
}

function Group({ label, tile, children }: { label: string; tile: number; children: ReactNode }) {
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label}>
      <Shelf tile={tile} gap={SPACE[1]} across={ACROSS}>
        {children}
      </Shelf>
    </View>
  );
}

function Choice({
  label,
  on,
  tile,
  face,
  onPress,
  children,
}: {
  label: string;
  on: boolean;
  tile: number;
  face: number;
  onPress: () => void;
  children: ReactNode;
}) {
  const c = useColors();
  return (
    <PressScale
      to={0.92}
      // Its own tick, felt once, from the tray.
      haptic={false}
      onPress={onPress}
      accessibilityRole="radio"
      accessibilityLabel={label}
      accessibilityState={{ checked: on }}
      style={{
        width: tile,
        height: tile,
        borderRadius: cornerOf(face) + (tile - face) / 2,
        borderCurve: "continuous",
        backgroundColor: on ? c.plate : "transparent",
      }}
      contentStyle={styles.centred}
    >
      {children}
    </PressScale>
  );
}

const styles = StyleSheet.create({
  groups: { gap: SPACE[3] },
  centred: { alignItems: "center", justifyContent: "center" },
});
