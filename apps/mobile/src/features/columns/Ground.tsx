import { rightHandOf } from "@agenteschat/client/lib/right-hand";
import { type ReactNode, useContext, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { useSharedValue } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { LivePause } from "@/agent/live";
import { PlaceSky } from "@/sky/PlaceSky";
import { SKY_HEAD } from "@/sky/pixel-sky";
import { useInList } from "@/ui/area";
import { barEnd } from "@/ui/bar-size";
import { EmptyState } from "@/ui/EmptyState";
import { os } from "@/ui/Text";
import { useTheme } from "@/ui/theme";
import { useDirectory } from "../shared/hooks";
import { agentLook } from "../shared/logic";
import { ColumnsContext } from "./context";
import { ListFocus } from "./focus";
import { hiddenToReaders } from "./Over";

/**
 * The places in the app's stack (ADR 0212): drawn there on a phone, under what is pushed over them. In columns they
 * stand in the list's own (`Columns`), under the stack, whose root is nothing at all: what is pushed over it slides over
 * them.
 */
export function PlacesSeat({ navigation, children }: { navigation: object; children: ReactNode }) {
  const inList = useInList();
  const inColumns = useContext(ColumnsContext);
  if (inList) return <ListFocus navigation={navigation}>{children}</ListFocus>;
  return inColumns ? null : children;
}

/**
 * What stands beside the list, where it is a column always, until something is opened there: the list's own sky going on
 * to the window's end, and the workspace's right hand under it, who says where what you open comes. `covered`: a page is
 * over it.
 */
export function Ground({ covered }: { covered: boolean }) {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const bar = barEnd(os, useSafeAreaInsets().top);
  const still = useSharedValue(0);
  const at = useMemo(() => ({ y: still, head: still, bar }), [still, bar]);
  const hand = rightHandOf(useDirectory().agents);
  const agent = useMemo(() => (hand ? agentLook(hand) : true), [hand]);
  return (
    <View style={[styles.fill, { backgroundColor: colors.bg }]} {...hiddenToReaders(covered)}>
      <LivePause paused={covered}>
        <View pointerEvents="none" style={[styles.bar, { height: bar }]}>
          <PlaceSky at={at} under={SKY_HEAD} />
        </View>
        <EmptyState size="page" agent={agent} title={t("mobile.columns.empty")} />
      </LivePause>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, overflow: "hidden" },
  bar: { position: "absolute", top: 0, left: 0, right: 0 },
});
