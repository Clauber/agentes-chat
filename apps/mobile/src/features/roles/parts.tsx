import type { OrgRole, Person } from "@agenteschat/client";
import { ApiError, useApi, usePeople, useRoles, useSetMemberRoles } from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import { everyoneOf } from "@agenteschat/client/lib/roles";
import i18n from "i18next";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert, StyleSheet, View } from "react-native";
import { useOrg } from "@/providers/org";
import { GroupedHeader, GroupedList, ROLE_MARK, RoleMark, RowBones, useToast } from "@/ui";
import { Note } from "../ai/parts";
import { SettingsPage } from "../settings/parts";
import { LoadFailed } from "../shared/FirstUse";
import { useMeId } from "../shared/hooks";
import { errorHaptic } from "../shared/parts";
import { mailLossQuestion, OWNER_MARK, OWNER_ROLE, type Viewer } from "./logic";

/** The cargos' screens (`app/(app)/settings/roles/*`): a cargo's id, or `owner` for the owners'. */
export const rolesHref = {
  role: (roleId: string) => `/settings/roles/${roleId}`,
  tab: (tab: "permissions" | "channels" | "agents" | "people" | "look" | "add" | "rename", roleId: string) => ({
    pathname: `/settings/roles/${tab}`,
    params: { roleId },
  }),
  who: (roleId: string, row: string, step?: number) => ({
    pathname: "/settings/roles/who",
    params: { roleId, row, ...(step !== undefined ? { step: String(step) } : {}) },
  }),
  channel: (roleId: string, channelId: string) => ({
    pathname: "/settings/roles/channel",
    params: { roleId, channelId },
  }),
  agent: (roleId: string, agentId: string) => ({ pathname: "/settings/roles/agent", params: { roleId, agentId } }),
  person: (userId: string) => ({ pathname: "/settings/roles/person", params: { userId } }),
  create: "/settings/roles/new",
} as const;

/** The roles and the people, and who looks: what every cargo screen reads. */
export function useRolesData() {
  const { orgId, org } = useOrg();
  const roles = useRoles(orgId);
  const people = usePeople(orgId);
  const meId = useMeId();
  const viewer: Viewer = {
    role: org?.role ?? "member",
    rank: org?.rank,
    userId: meId ?? "",
    permissions: org?.permissions,
  };
  const everyone = roles.data ? everyoneOf(roles.data.roles) : undefined;
  return {
    orgId,
    org,
    data: roles.data,
    everyone,
    people: people.data,
    failed: roles.isError || people.isError,
    error: roles.error ?? people.error,
    retry: () => {
      void roles.refetch();
      void people.refetch();
    },
    viewer,
  };
}

/** A failed save, said in a toast with its cause; the control it came from is back where it was. */
export function useFail() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  return (e: unknown) => {
    errorHaptic();
    toast({ title: errorText(t, e, i18n.language), icon: "x" });
  };
}

/** The system's alert as a question: true on `action`, false on Cancel or when it is dismissed. */
export function ask(question: { title: string; text?: string }, action: string, destructive = false) {
  return new Promise<boolean>((answer) =>
    Alert.alert(
      question.title,
      question.text,
      [
        { text: i18n.t("common.cancel"), style: "cancel", onPress: () => answer(false) },
        { text: action, style: destructive ? "destructive" : "default", onPress: () => answer(true) },
      ],
      { cancelable: true, onDismiss: () => answer(false) },
    ),
  );
}

/**
 * Giving people a cargo asks first when agents would lose a mailbox (only a mailbox's owner gives one), and
 * sends what was asked (`mailLossSeen`): one given meanwhile makes the server refuse rather than take it unasked.
 * Resolves with the mailboxes agreed to (empty: none at stake), or null when the person went back.
 */
export function useMailLossAsk() {
  const { t } = useTranslation();
  const { orgId } = useRolesData();
  const api = useApi();
  return async (roleId: string, userIds: string[], anyway: string): Promise<string[] | null> => {
    const losses = await api.roles.mailLoss(orgId, roleId, userIds).catch((e: unknown) => {
      // An older server without the question: nothing to ask, as before it.
      if (e instanceof ApiError && e.status === 404) return [];
      throw e;
    });
    if (losses.length === 0) return [];
    return (await ask(mailLossQuestion(t, losses), anyway)) ? losses.map((l) => l.accountId) : null;
  };
}

/**
 * Gives or takes one cargo of one person, the mailbox question first when giving; false when they went back or one is
 * running. Busy from the tap, the question included: a second save meanwhile would start from the same cargos and,
 * written last, drop the first one.
 */
export function useSetCargo() {
  const { t } = useTranslation();
  const { orgId } = useRolesData();
  const set = useSetMemberRoles(orgId);
  const askMail = useMailLossAsk();
  const [running, setRunning] = useState(false);
  const inFlight = useRef(false);
  const save = async (person: Pick<Person, "userId" | "roleIds">, roleId: string, on: boolean, anyway?: string) => {
    const now = person.roleIds ?? [];
    if (!on) {
      await set.mutateAsync({ userId: person.userId, roleIds: now.filter((id) => id !== roleId) });
      return true;
    }
    const seen = await askMail(roleId, [person.userId], anyway ?? t("mobile.roles.mail.giveAnyway"));
    if (seen === null) return false;
    await set.mutateAsync({ userId: person.userId, roleIds: [...new Set([...now, roleId])], mailLossSeen: seen });
    return true;
  };
  const run: typeof save = async (...args) => {
    if (inFlight.current) return false;
    inFlight.current = true;
    setRunning(true);
    try {
      return await save(...args);
    } finally {
      inFlight.current = false;
      setRunning(false);
    }
  };
  return { run, busy: running || set.isPending };
}

/** A cargo's mark: its color and icon (Todos' are its own), the owners' violet. */
export function CargoMark({
  role,
  size = ROLE_MARK,
}: {
  role: Pick<OrgRole, "color" | "icon"> | "owner";
  size?: number;
}) {
  const look = role === OWNER_ROLE ? OWNER_MARK : role;
  return <RoleMark color={look.color} icon={look.icon} size={size} />;
}

/**
 * A cargo screen while the roles load (rows of the list's shape, never a spinner), or why they didn't, with the
 * cause and Tentar de novo.
 */
export function Waiting({
  title,
  failed,
  error,
  retry,
}: {
  title: string;
  failed: boolean;
  error?: unknown;
  retry: () => void;
}) {
  const { t } = useTranslation();
  return (
    <SettingsPage title={title}>
      {failed ? (
        <LoadFailed error={error} onRetry={retry} size="page" />
      ) : (
        <>
          <GroupedHeader>{t("rolesPage.base")}</GroupedHeader>
          <GroupedList>
            <RowBones />
          </GroupedList>
          <GroupedHeader>{t("settings.section.roles")}</GroupedHeader>
          <GroupedList>
            <RowBones />
            <RowBones name={56} />
            <RowBones name={34} />
          </GroupedList>
        </>
      )}
    </SettingsPage>
  );
}

/**
 * A cargo that is gone (someone deleted it, or a link to one that never was): it says so, and the bar's back is the way
 * out, as on any pushed screen; never a row drawn as a second back.
 */
export function Gone({ title }: { title: string }) {
  const { t } = useTranslation();
  return (
    <SettingsPage title={title}>
      <View style={styles.note}>
        <Note icon="x">{t("errors.role.unknown")}</Note>
      </View>
    </SettingsPage>
  );
}

const styles = StyleSheet.create({
  note: { paddingHorizontal: 4, paddingVertical: 10 },
});
