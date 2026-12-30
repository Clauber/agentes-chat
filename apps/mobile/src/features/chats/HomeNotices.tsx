import { useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import Animated, { FadeIn } from "react-native-reanimated";
import { Button, PAGE_X, useReducedMotion } from "@/ui";
import { useLiveCallNotices } from "../calls/entry";
import { useSetupNotice } from "../computer/SetupWait";
import { useOutageNotices } from "../outages/OutageNotice";
import { useConfirmEmailNotice } from "./ConfirmEmailNotice";
import { useInvitedNotice } from "./InvitedNotice";
import { useTwoStepNotice } from "./TwoStepNotice";

/**
 * The notices on top of Conversas, most urgent first, as the web's: the first shows and "+2 more" opens the rest.
 */
export function HomeNotices() {
  const { t } = useTranslation();
  const reduced = useReducedMotion();
  const [open, setOpen] = useState(false);
  const calls = useLiveCallNotices();
  const twoStep = useTwoStepNotice();
  const outages = useOutageNotices();
  const setup = useSetupNotice();
  const email = useConfirmEmailNotice();
  const invited = useInvitedNotice();
  const [first, ...rest] = [...calls, twoStep, ...outages, setup, email, invited].filter((notice) => notice !== null);
  if (!first) return null;
  return (
    <>
      {first}
      {rest.length > 0 && open ? (
        <Animated.View {...(reduced ? {} : { entering: FadeIn.duration(160) })}>{rest}</Animated.View>
      ) : null}
      {rest.length > 0 ? (
        <View style={styles.more}>
          <Button
            variant="ghost"
            size="sm"
            expanded={open}
            label={open ? t("shell.fewerNotices") : t("shell.moreNotices", { count: rest.length })}
            onPress={() => setOpen(!open)}
          />
        </View>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  more: { paddingHorizontal: PAGE_X, paddingBottom: 8, alignItems: "flex-start" },
});
