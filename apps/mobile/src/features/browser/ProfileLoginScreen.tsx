import { useBrowserProfiles, useMachines } from "@agenteschat/client";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { EmptyState, SkeletonList, Text } from "@/ui";
import { LoadFailed } from "../shared/FirstUse";
import { useOrgId } from "../shared/hooks";
import { PaperScreen } from "../shared/PaperScreen";
import { SheetHostProvider } from "../shared/SheetHost";
import { BrowserCard } from "./BrowserCard";

/**
 * "Fazer login" from the phone (ADR 0110): a shared browser profile's live view, pushed with the opaque bar (its title),
 * the computer it runs on in a line over it, in the person's control; Devolver hands it back to its agents. The take
 * over itself happened on the computer's page.
 */
export function ProfileLoginScreen({ profileId }: { profileId: string }) {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const profiles = useBrowserProfiles(orgId);
  const profile = profiles.data?.find((p) => p.id === profileId);
  const machine = useMachines(orgId, Boolean(profile)).data?.find((m) => m.id === profile?.machineId);
  return (
    <SheetHostProvider>
      {/* On the grouped gray of every settings page, so the card's edge shows on it (white on white, it vanished). */}
      <PaperScreen
        title={profile ? t("browser.profiles.loginTitle", { name: profile.name }) : t("browser.profiles.title")}
      >
        <View style={styles.body}>
          {/* Where it runs and who waits, whole: the bar's one line would cut it. */}
          {profile ? (
            <Text variant="footnote" tone="muted" style={styles.line}>
              {machine
                ? t("browser.profiles.controlSubOn", { machine: machine.name })
                : t("browser.profiles.controlSub")}
            </Text>
          ) : null}
          {profile ? (
            <BrowserCard
              agentId={`profile:${profile.id}`}
              profile={{ id: profile.id, name: profile.name, machineId: profile.machineId }}
              surface
              style={styles.flush}
            />
          ) : profiles.isError ? (
            // A list that didn't load is not a profile that's gone: what happened, and the way to ask again.
            <LoadFailed error={profiles.error} onRetry={() => void profiles.refetch()} />
          ) : profiles.data ? (
            // Removed meanwhile (on the computer's page, or the web): said, never a blank screen.
            <EmptyState size="inline" title={t("common.gone")} />
          ) : (
            // The profiles still on their way: the shape of what comes, never a blank screen.
            <SkeletonList rows={2} />
          )}
        </View>
      </PaperScreen>
    </SheetHostProvider>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: 16, gap: 12 },
  flush: { marginTop: 0 },
  // Where the groups' footers start, 16 in from the card's side.
  line: { paddingHorizontal: 16 },
});
