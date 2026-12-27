import { useAiSharing, useAuthConfig } from "@agenteschat/client";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { AppState, StyleSheet, View } from "react-native";
import { Button, RowAction, Sheet, Text } from "@/ui";
import { SPACE } from "@/ui/rhythm";
import { openOwnPage } from "../links/own-page";
import { SheetTitle } from "../shared/PromptForm";
import { hostSharing, type SharingAsk } from "./ask";

/** Where the privacy policy says who receives it; null on a server with no policy of its own to open. */
export function useWhoReceives(): string | null {
  const url = useAuthConfig().data?.privacyUrl;
  return url ? `${url.split("#")[0]}#agents` : null;
}

/**
 * The sheet of `askSharing`, mounted once at the app's root (ADR 0346). The yes counts once the server has it: while it
 * is being saved the sheet stays, and a save that fails says so there, with nothing sent.
 */
export function AiSharingHost() {
  const { t } = useTranslation();
  const sharing = useAiSharing();
  const [open, setOpen] = useState(false);
  const [sends, setSends] = useState(false);
  const [failed, setFailed] = useState(false);
  const current = useRef<SharingAsk | null>(null);

  useEffect(
    () =>
      hostSharing({
        show: (ask) => {
          current.current = ask;
          setSends(ask.sends);
          setFailed(false);
          setOpen(true);
        },
        inFront: () => AppState.currentState === "active",
      }),
    [],
  );
  // The app moved to another server with the sheet up: what waited there doesn't go.
  useEffect(() => () => current.current?.done(false), []);

  const finish = (allowed: boolean) => {
    const ask = current.current;
    current.current = null;
    setOpen(false);
    ask?.done(allowed);
  };
  const allow = async () => {
    setFailed(false);
    try {
      await sharing.allow();
    } catch {
      setFailed(true);
      return;
    }
    finish(true);
  };

  return (
    <Sheet open={open} onClose={() => finish(false)}>
      <SheetTitle title={t("mobile.aiSharing.title")} />
      <Text variant="body" tone="ink2">
        {t("mobile.aiSharing.text")}
      </Text>
      <WhoReceives />
      {failed ? (
        <Text variant="footnote" tone="danger" accessibilityLiveRegion="polite">
          {t("mobile.app.failed")}
        </Text>
      ) : null}
      <View style={styles.acts}>
        <Button
          variant="primary"
          wide
          loading={sharing.saving}
          label={t(sends ? "mobile.aiSharing.allowSend" : "mobile.aiSharing.allow")}
          onPress={() => void allow()}
        />
        <Button variant="secondary" wide label={t("mobile.aiSharing.notNow")} onPress={() => finish(false)} />
      </View>
    </Sheet>
  );
}

/** The way to who receives it. Read with the sheet, never as the app starts. */
function WhoReceives() {
  const { t } = useTranslation();
  const who = useWhoReceives();
  if (!who) return null;
  return (
    <View style={styles.who}>
      <RowAction label={t("mobile.aiSharing.who")} onPress={() => openOwnPage(who)} />
    </View>
  );
}

const styles = StyleSheet.create({
  who: { alignItems: "flex-start" },
  acts: { gap: SPACE[2] },
});
