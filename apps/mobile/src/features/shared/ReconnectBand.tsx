import { type ReconnectCause, reconnectCause, useApi, useReconnectCause } from "@agenteschat/client";
import { useNetworkState } from "expo-network";
import { type ReactNode, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useRealtime } from "@/providers/realtime";
import { InlineIcon, Pressable, Text, TextCap } from "@/ui";
import { router } from "@/ui/navigation";
import { withAlpha } from "@/ui/palette";
import { SCREEN_X, SPACE, TOUCH } from "@/ui/rhythm";
import { rippleOf } from "@/ui/ripple";
import { os } from "@/ui/Text";
import { CONTENT_MAX_SCALE, typeStyle } from "@/ui/type-scale";
import { holdTopRoom, useTopBarOff } from "../calls/bar";
import { useColors } from "./hooks";
import { UnderBar } from "./UnderBar";

const ICON = { device: "wifi", server: "cloud", signedOut: "lock" } as const;

/**
 * The pages, under a band across the window while the live connection is down: nothing for its first two minutes (it
 * retries by itself), then why (no internet on the phone, the server not answering, signed out) and one way out. It
 * leaves once it reconnects. In a call it stands under the call's bar.
 */
export function ReconnectTop({ children }: { children: ReactNode }) {
  const api = useApi();
  const { connection, status } = useRealtime();
  const network = useNetworkState();
  const offline = network.isConnected === false || network.isInternetReachable === false;
  const { cause, recheck } = useReconnectCause(status, () => reconnectCause(offline, () => api.account.me()));
  const off = useTopBarOff();
  const retry = () => {
    connection?.checkAlive();
    recheck();
  };
  return <UnderBar bar={cause && !off ? <ReconnectBand cause={cause} onRetry={retry} /> : null}>{children}</UnderBar>;
}

/** The room above and below the words: with one line of them, a finger's height, and the same however many there are. */
const PAD_Y = (TOUCH - typeStyle(os, "footnote").lineHeight) / 2;

function ReconnectBand({ cause, onRetry }: { cause: ReconnectCause; onRetry: () => void }) {
  const { t } = useTranslation();
  const c = useColors();
  const insets = useSafeAreaInsets();
  const [height, setHeight] = useState<number>(TOUCH);
  useEffect(() => holdTopRoom(height), [height]);
  const out = cause === "signedOut";
  return (
    <View
      accessibilityRole="alert"
      onLayout={(e) => setHeight(e.nativeEvent.layout.height - insets.top)}
      style={[
        styles.band,
        { backgroundColor: c.warnSoft, paddingTop: insets.top + PAD_Y },
        { paddingLeft: insets.left + SCREEN_X, paddingRight: insets.right + SCREEN_X },
      ]}
    >
      <TextCap max={CONTENT_MAX_SCALE}>
        <Text variant="footnote" style={[styles.words, { color: c.amberInk }]}>
          <InlineIcon name={ICON[cause]} variant="footnote" color={c.amberInk} />
          {t(`reconnect.${cause}`)}
        </Text>
        <Pressable
          accessibilityRole="button"
          onPress={out ? () => router.replace("/sign-in") : onRetry}
          android_ripple={rippleOf(withAlpha(c.amberInk, 0.2))}
          style={({ pressed }) => [styles.way, pressed && styles.pressed]}
        >
          <Text variant="footnote" style={[styles.link, { color: c.amberInk }]}>
            {t(out ? "reconnect.signIn" : "reconnect.retry")}
          </Text>
        </Pressable>
      </TextCap>
    </View>
  );
}

const styles = StyleSheet.create({
  // The link goes on a line of its own where both don't fit on one.
  band: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "center",
    columnGap: SPACE[2],
    rowGap: SPACE[1],
    paddingBottom: PAD_Y,
  },
  words: { maxWidth: "100%", textAlign: "center" },
  // A finger's target over the band's own room, which adds nothing to its line.
  way: {
    maxWidth: "100%",
    paddingVertical: PAD_Y,
    marginVertical: -PAD_Y,
    paddingHorizontal: SPACE[2],
    marginHorizontal: -SPACE[2],
  },
  link: { textAlign: "center", textDecorationLine: "underline" },
  pressed: { opacity: 0.7 },
});
