import { useMe, useSetMyStatus } from "@agenteschat/client";
import { AVAILABILITIES, presenceOfAvailability } from "@agenteschat/client/lib/presence";
import { isPersonal } from "@agenteschat/client/lib/workspace-mode";
import { recipeOfUrl } from "@agenteschat/ui/person/engine";
import { memo } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import Animated from "react-native-reanimated";
import { useOrg } from "@/providers/org";
import { useAgentSky } from "@/sky/agent-sky";
import { type SkyLook, useSkyLook } from "@/sky/PixelSky";
import {
  type ArtPlace,
  corners,
  Glass,
  PAGE_X,
  PersonAvatar,
  PresenceBadge,
  PressScale,
  Text,
  TOUCH,
  useTheme,
} from "@/ui";
import { dockSurface } from "@/ui/field-surface";
import { SPACE } from "@/ui/rhythm";
import { TextCap } from "@/ui/text-scale";
import { CHROME_MAX_SCALE } from "@/ui/type-scale";
import { useFieldGlass } from "@/ui/useFieldSurface";
import { PAGE_FACE } from "../chat/logic";
import { type ActionChoice, chooseAction, Uploading } from "../settings/parts";
import { useDirectory, useErrorToast, useMeId, useOrgId } from "../shared/hooks";
import { usePersonPhoto } from "../shared/photo";
import { FEET, useStands } from "../shared/SkyPage";
import { useOpenPage } from "../shared/SplitPanes";
import { useMyPerson } from "../status/hooks";
import { lineText } from "../status/logic";
import { ASIDE, BUBBLE, PHOTO, SHRINKS } from "./head";
import { useChangePhoto } from "./parts";

/** You as this page shows you: your name, your photo and what is said under them. */
function useMine() {
  const me = useMe().data?.user;
  const meId = useMeId();
  const mine = useDirectory().memberById.get(meId ?? "");
  const { org } = useOrg();
  return {
    name: me?.name ?? "",
    photo: mine?.avatarUrl ?? mine?.image ?? me?.image ?? null,
    // A personal workspace's name ("Personal") says nothing after your @.
    line: [mine?.handle ? `@${mine.handle}` : null, isPersonal(org) ? null : org?.name].filter(Boolean).join(" · "),
  };
}

/** The sky you stand in: your drawn portrait's own color, else the workspace's. */
export function useMySky(): SkyLook {
  const ground = recipeOfUrl(useMine().photo)?.bg;
  const mine = useAgentSky(ground ?? "sky");
  const workspace = useSkyLook();
  return ground ? mine : workspace;
}

/**
 * The head of your own page: your photo (a press changes it) large in your sky, your status beside it as if you said it,
 * your name, your @ and the workspace. It shrinks onto your name as the page goes up, and the bar takes both
 * (`MeHeadSmall`).
 */
export const MeHead = memo(function MeHead({ at }: { at: ArtPlace }) {
  const { t } = useTranslation();
  const { name, photo, line } = useMine();
  const shown = usePersonPhoto(photo);
  const { changePhoto, uploading } = useChangePhoto();
  const stands = useStands(at, SHRINKS);
  return (
    <View style={styles.head}>
      <Animated.View style={[styles.room, FEET, stands]}>
        <View style={styles.says}>
          <View style={styles.before} />
          <Status />
          <View style={styles.after} />
        </View>
        <PressScale
          onPress={changePhoto}
          disabled={uploading}
          fill={false}
          ripple={{ borderless: true, radius: PHOTO / 2 }}
          accessibilityRole="button"
          accessibilityLabel={t("mobile.me.account.changePhoto")}
          accessibilityState={{ disabled: uploading, busy: uploading }}
        >
          <PersonAvatar name={name || "?"} size={PHOTO} photo={shown} />
          {uploading ? <Uploading style={styles.busy} /> : null}
        </PressScale>
      </Animated.View>
      <View style={styles.words}>
        <Text variant="display2" accessibilityRole="header" style={styles.center}>
          {name}
        </Text>
        {line ? (
          <Text variant="small" tone="muted" style={styles.center}>
            {line}
          </Text>
        ) : null}
      </View>
    </View>
  );
});

/** You once the page took your photo: your face and your name, on the bar's middle. */
export const MeHeadSmall = memo(function MeHeadSmall() {
  const { name, photo } = useMine();
  return (
    <>
      <PersonAvatar name={name || "?"} size={PAGE_FACE} photo={usePersonPhoto(photo)} />
      <TextCap max={CHROME_MAX_SCALE}>
        <Text variant="title" numberOfLines={1} style={styles.smallName}>
          {name}
        </Text>
      </TextCap>
    </>
  );
});

/**
 * How you appear and your line, in the one bubble of your page (ADR 0084). A press offers the ways to appear, which hold
 * at once, and leads to writing a line; one that is there can be taken off without opening it.
 */
function Status() {
  const { t } = useTranslation();
  const { colors, fieldEdges } = useTheme();
  const glass = useFieldGlass();
  const orgId = useOrgId();
  const meId = useMeId();
  const me = useMyPerson();
  const open = useOpenPage();
  const failed = useErrorToast();
  const set = useSetMyStatus(orgId, meId ?? undefined);
  const presence = me?.presence ?? "offline";
  const line = me?.status ? lineText(me.status) : null;
  const words = !me
    ? t("presence.setStatus")
    : (line ?? t(`presence.${presence === "online" ? "available" : presence}`));
  const save = (input: Parameters<typeof set.mutate>[0]) => set.mutate(input, { onError: failed });
  const pick = () => {
    const ways: ActionChoice[] = AVAILABILITIES.map((way) => {
      const shows = presenceOfAvailability(way);
      return {
        label: t(`presence.${shows === "online" ? "available" : shows}`),
        checked: presence === shows,
        onPress: () => save({ availability: way }),
      };
    });
    const written: ActionChoice[] = [
      { label: t("mobile.status.write"), starts: true, onPress: () => open("/me/status") },
      ...(line ? [{ label: t("presence.clearStatus"), onPress: () => save({ status: null }) }] : []),
    ];
    chooseAction(t("mobile.me.status"), me ? [...ways, ...written] : written, t("mobile.common.cancel"));
  };
  return (
    <PressScale
      onPress={pick}
      accessibilityRole="button"
      accessibilityLabel={`${t("mobile.me.status")}, ${words}`}
      hitSlop={(TOUCH - BUBBLE) / 2}
      style={[styles.bubble, glass ? null : dockSurface(colors, fieldEdges)]}
      contentStyle={styles.bubbleIn}
    >
      {glass ? <Glass liquid interactive={false} style={[styles.glass, SAYS]} /> : null}
      {me ? <PresenceBadge presence={presence} cell={1.4} ring={null} /> : null}
      <TextCap max={CHROME_MAX_SCALE}>
        <Text variant="small" numberOfLines={2} style={styles.said}>
          {words}
        </Text>
      </TextCap>
    </PressScale>
  );
}

/** The bubble's corners: the one by your photo is where the words come from. */
const SAYS = corners(BUBBLE / 2, BUBBLE / 2, BUBBLE / 2, 6);

const styles = StyleSheet.create({
  head: { alignItems: "center", gap: SPACE[3] },
  room: { alignSelf: "stretch", alignItems: "center", gap: SPACE[3] },
  says: { alignSelf: "stretch", flexDirection: "row", paddingHorizontal: PAGE_X },
  before: { flexGrow: ASIDE.before, flexBasis: 0 },
  after: { flexGrow: ASIDE.after, flexBasis: 0 },
  bubble: { minHeight: BUBBLE, flexShrink: 1, ...SAYS },
  bubbleIn: {
    minHeight: BUBBLE,
    flexDirection: "row",
    alignItems: "center",
    gap: SPACE[2],
    paddingHorizontal: SPACE[3],
    paddingVertical: SPACE[1],
  },
  glass: { ...StyleSheet.absoluteFill, overflow: "visible" },
  said: { flexShrink: 1, fontWeight: "500" },
  busy: { width: PHOTO, height: PHOTO, borderRadius: PHOTO * 0.3 },
  words: { alignSelf: "stretch", paddingHorizontal: PAGE_X, gap: SPACE[1] },
  center: { textAlign: "center" },
  smallName: { marginLeft: SPACE[2], flexShrink: 1 },
});
