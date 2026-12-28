import { keys, useApi, useChannels, useRoles } from "@agenteschat/client";
import {
  accessInput,
  accessValid,
  type ChannelAccess,
  type ChannelAccessMode,
} from "@agenteschat/client/lib/channel-access";
import { takesGroupNames } from "@agenteschat/client/lib/group-conversations";
import { rolePicksInSight } from "@agenteschat/client/lib/personal-view";
import { isEveryone, sortRoles } from "@agenteschat/client/lib/roles";
import { isPersonal, modeKey } from "@agenteschat/client/lib/workspace-mode";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, TextInput, View } from "react-native";
import { useOrg } from "@/providers/org";
import {
  Button,
  fieldText,
  GROUPED_ROW,
  GroupedFooter,
  GroupedHeader,
  GroupedList,
  GroupedRow,
  GroupedTextField,
  Icon,
  type IconName,
  Locked,
  RoleMark,
  SheetFoot,
  SheetScreen,
  SheetTitle,
} from "@/ui";
import { chatHref } from "../links/logic";
import { usePersonalView } from "../settings/hooks";
import { NEXT_FIELD } from "../settings/parts";
import { LoadFailed } from "../shared/FirstUse";
import { useColors, useErrorToast, useOrgId } from "../shared/hooks";
import { closeSheetsAndOpen } from "./parts";

/** A team's words for who sees a channel, as the web's new channel says them. */
const TEAM_ACCESS = {
  public: "rolesPage.everyoneName",
  roles: "rolesPage.who.some",
  private: "rolesPage.sees.private",
} as const;
const ACCESS: { mode: ChannelAccessMode; icon: IconName }[] = [
  { mode: "public", icon: "globe" },
  { mode: "roles", icon: "shield" },
  { mode: "private", icon: "lock" },
];

/**
 * "New channel", the web's dialog on the phone: its name, what is talked about there and who can join; people and
 * agents are called in later, by name. A personal workspace's channels are its group conversations (ADR 0159), and
 * alone in it nobody is asked who joins. The sheet comes up with the keyboard down (the person taps the name), and a
 * channel that couldn't be made says why. A group conversation takes its name as written ("Viagem pra Lisboa", ADR
 * 0159, amendment of 2026-11-26) where the server keeps it so: no #, the keyboard's capitals and corrections on. An
 * older server lowers the name and refuses spaces, so the field stays a channel's there.
 */
export function NewChannelForm() {
  const { t } = useTranslation();
  const api = useApi();
  const orgId = useOrgId();
  const { org } = useOrg();
  const personal = isPersonal(org);
  const { solo } = usePersonalView();
  const title = personal ? t("shell.sidebarMenu.newChannelPersonal") : t("mobile.chats.newChannel");
  const qc = useQueryClient();
  const failed = useErrorToast();
  const c = useColors();
  const [name, setName] = useState("");
  const [topic, setTopic] = useState("");
  const [access, setAccess] = useState<ChannelAccess>({ mode: "public", roleIds: [] });
  const [busy, setBusy] = useState(false);
  const channels = useChannels(orgId).data;
  const rolesQ = useRoles(orgId);
  const roles = sortRoles((rolesQ.data?.roles ?? []).filter((r) => !isEveryone(r)));
  const modes = ACCESS.filter((a) => a.mode !== "roles" || rolePicksInSight(org, rolesQ.data?.roles ?? []));
  const grouped = personal && takesGroupNames(channels);
  const clean = grouped
    ? name
        .replace(/\s+/g, " ")
        .trim()
        .replace(/^#+\s*/, "")
    : name.trim().replace(/^#/, "");
  const ready = Boolean(clean) && accessValid(access);
  const submit = () => {
    if (!ready || busy) return;
    setBusy(true);
    api.chat
      .createChannel(orgId, {
        name: clean,
        ...(topic.trim() ? { topic: topic.trim() } : {}),
        ...accessInput(access),
      })
      .then((ch) => {
        void qc.invalidateQueries({ queryKey: keys.channels(orgId) });
        closeSheetsAndOpen(chatHref(ch.id));
      })
      .catch(failed)
      .finally(() => setBusy(false));
  };
  const accessLabel = (mode: ChannelAccessMode) =>
    !personal
      ? t(TEAM_ACCESS[mode])
      : mode === "roles"
        ? t("newChannel.roles")
        : t(modeKey(org, `newChannel.${mode}` as const));
  const accessText =
    access.mode === "roles"
      ? t("common.joinSentences", { a: t("newChannel.rolesDesc"), b: t("newChannel.rolesLeave") })
      : !personal && access.mode === "private"
        ? t("rolesPage.sees.privateDesc")
        : t(modeKey(org, `newChannel.${access.mode}Desc` as const));
  const flip = (id: string) =>
    setAccess((a) => ({
      ...a,
      roleIds: a.roleIds.includes(id) ? a.roleIds.filter((r) => r !== id) : [...a.roleIds, id],
    }));
  return (
    <SheetScreen fit>
      <SheetTitle title={title} />
      {/* The name in a group of its own, on the grouped rows' ruler, the fine print under it as every group's. */}
      <Locked when={busy}>
        <GroupedList>
          <View style={styles.field}>
            <Icon name={grouped ? "members" : "hash"} size={20} color={c.faint} />
            <TextInput
              value={name}
              onChangeText={setName}
              placeholder={t(modeKey(org, "mobile.chats.channelPlaceholder"))}
              placeholderTextColor={c.faint}
              accessibilityLabel={title}
              autoCapitalize={grouped ? "sentences" : "none"}
              autoCorrect={grouped}
              maxLength={grouped ? 80 : undefined}
              {...NEXT_FIELD}
              style={[styles.input, { color: c.ink }]}
            />
          </View>
          <GroupedTextField
            stacked
            label={t("newChannel.topic")}
            value={topic}
            onChangeText={setTopic}
            placeholder={t("newChannel.topicPlaceholder")}
            returnKeyType="done"
            onSubmitEditing={submit}
          />
        </GroupedList>
        <GroupedFooter>{t(modeKey(org, "mobile.new.channelFine"))}</GroupedFooter>
        {solo ? null : (
          <>
            <GroupedHeader>{t("newChannel.visibility")}</GroupedHeader>
            <GroupedList>
              {modes.map((a) => (
                <GroupedRow
                  key={a.mode}
                  icon={a.icon}
                  label={accessLabel(a.mode)}
                  checked={access.mode === a.mode}
                  onPress={() => setAccess((now) => ({ ...now, mode: a.mode }))}
                />
              ))}
            </GroupedList>
            <GroupedFooter>{accessText}</GroupedFooter>
          </>
        )}
        {access.mode !== "roles" ? null : rolesQ.isError && !rolesQ.data ? (
          <LoadFailed error={rolesQ.error} onRetry={() => void rolesQ.refetch()} />
        ) : (
          <>
            <GroupedHeader>{t("newChannel.rolesPick")}</GroupedHeader>
            <GroupedList>
              {roles.map((r) => (
                <GroupedRow
                  key={r.id}
                  leading={<RoleMark color={r.color} icon={r.icon} />}
                  label={r.name}
                  checked={access.roleIds.includes(r.id)}
                  many
                  onPress={() => flip(r.id)}
                />
              ))}
            </GroupedList>
            {rolesQ.data && roles.length === 0 ? <GroupedFooter>{t("newChannel.rolesNone")}</GroupedFooter> : null}
          </>
        )}
      </Locked>
      <SheetFoot>
        <Button
          variant="primary"
          wide
          label={t(modeKey(org, "mobile.chats.createChannel"))}
          loading={busy}
          disabled={!ready}
          onPress={submit}
        />
      </SheetFoot>
    </SheetScreen>
  );
}

const styles = StyleSheet.create({
  field: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    minHeight: GROUPED_ROW.minHeight,
    paddingHorizontal: GROUPED_ROW.padX,
  },
  input: { flex: 1, paddingVertical: 12, ...fieldText("body") },
});
