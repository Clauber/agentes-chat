import { useAgentMail, useAgentScopes, useMailAccounts, useMailFolders } from "@agenteschat/client";
import { upperFirst } from "@agenteschat/client/lib/format";
import { agentGrammar } from "@agenteschat/client/lib/grammar";
import { splitAddresses } from "@agenteschat/client/lib/mail";
import { connectionReader, mailboxReader, triggerChoices } from "@agenteschat/client/lib/routines";
import { type ReactNode, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { Button, GroupedFooter, GroupedHeader, GroupedList, GroupedRow, GroupedTextField, Text } from "@/ui";
import { router } from "@/ui/navigation";
import { GROUPED_ROW, SPACE } from "@/ui/rhythm";
import { Note } from "../ai/parts";
import { Gap } from "../settings/parts";
import { useDirectory, useOrgId } from "../shared/hooks";
import { pickOne } from "../shared/PickerSheet";
import { useMillionSends } from "./hooks";
import { type ConnectorDraft, type EmailDraft, INBOX, inboxOf, isInbox } from "./logic";

/** What a trigger's fields tell their form: what changed (`filled`: a default, not the person's), and if all is valid. */
interface TriggerProps<T> {
  agentId: string;
  value: T;
  onChange: (next: (x: T) => T, filled?: boolean) => void;
  onValid: (valid: boolean) => void;
}

/** Tells the form whether what is typed is something the trigger takes, and that it is again once these fields go. */
function useValid(valid: boolean, onValid: (valid: boolean) => void) {
  useEffect(() => {
    onValid(valid);
    return () => onValid(true);
  }, [valid, onValid]);
}

/**
 * "Quando chegar um email": the mailbox and its folder, then the filters. The first mailbox its agent reads, and its
 * inbox, until the person picks (as the web's, the mailboxes the agent can't read aren't offered: the server refuses
 * them).
 */
export function EmailTriggerFields({ agentId, value, onChange, onValid }: TriggerProps<EmailDraft>) {
  const { t, i18n } = useTranslation();
  const orgId = useOrgId();
  const mailboxes = useMailAccounts(orgId);
  const all = mailboxes.data ?? [];
  const reads = useAgentMail(orgId, agentId, Boolean(agentId) && all.length > 0);
  const pick = triggerChoices(all, agentId && reads.data ? mailboxReader(reads.data) : undefined, value.accountId);
  const list = pick.options;
  const first = agentId && all.length > 0 && reads.isPending ? undefined : list[0]?.id;
  const folders = useMailFolders(orgId, value.accountId || null);
  useEffect(() => {
    if (!value.accountId && first) onChange((x) => ({ ...x, accountId: first, folder: "" }), true);
  }, [value.accountId, first, onChange]);
  useEffect(() => {
    if (value.accountId && !value.folder && (folders.data || folders.isError))
      onChange((x) => ({ ...x, folder: inboxOf(folders.data) }), true);
  }, [value.accountId, value.folder, folders.data, folders.isError, onChange]);
  const folderName = (id: string, name?: string, role?: string) =>
    isInbox(id) || role === "inbox" ? t("mail.routine.inbox") : (name ?? id);
  const folder = value.folder || INBOX;
  const folderOptions = folders.data?.length
    ? folders.data.map((f) => ({ key: f.id, label: folderName(f.id, f.name, f.role) }))
    : [{ key: folder, label: folderName(folder) }];
  const mailbox = list.find((a) => a.id === value.accountId);
  const pickMailbox = async () => {
    const accountId = await pickOne({
      title: t("mail.routine.mailbox"),
      value: value.accountId,
      options: list.map((a) => ({ key: a.id, label: a.address })),
    });
    if (accountId) onChange((x) => ({ ...x, accountId, folder: "" }));
  };
  const pickFolder = async () => {
    const picked = await pickOne({ title: t("mail.routine.folder"), value: folder, options: folderOptions });
    if (picked) onChange((x) => ({ ...x, folder: picked }));
  };
  // "De": addresses or @domains, typed with commas or spaces; one that isn't keeps the form from saving.
  const [from, setFrom] = useState(() => (value.filter.from ?? []).join(", "));
  const bad = splitAddresses(from).invalid.length > 0;
  useValid(!bad, onValid);
  const filter = (patch: Partial<EmailDraft["filter"]>) =>
    onChange((x) => ({ ...x, filter: { ...x.filter, ...patch } }));
  if (mailboxes.isSuccess && all.length === 0)
    return (
      <View style={styles.note}>
        <Text variant="small" tone="muted">
          {t("mail.routine.noMailbox")}
        </Text>
        <Button
          variant="secondary"
          size="sm"
          label={t("mail.routine.openConnectors")}
          onPress={() => router.push("/connectors/store")}
        />
      </View>
    );
  return (
    <>
      {pick.cantRead ? (
        <AgentAccessNote
          agentId={agentId}
          words={list.length === 0 ? "mail.routine.readsNone" : "mail.routine.cantRead"}
        />
      ) : null}
      <Gap />
      <GroupedList>
        <GroupedRow
          icon="mail"
          label={t("mail.routine.mailbox")}
          value={
            mailbox?.address ??
            // Someone else's mailbox the routine already watches isn't listed to the viewer: it stays, unnamed.
            (value.accountId ? upperFirst(t("mail.routine.unknownMailbox"), i18n.language) : undefined)
          }
          {...(list.length > 1 ? { menu: true, onPress: () => void pickMailbox() } : {})}
        />
        <GroupedRow
          icon="archive"
          label={t("mail.routine.folder")}
          value={folderOptions.find((f) => f.key === folder)?.label ?? folderName(folder)}
          {...(folderOptions.length > 1 ? { menu: true, onPress: () => void pickFolder() } : {})}
        />
      </GroupedList>
      <Filters
        from={from}
        bad={bad}
        onFrom={(text) => {
          setFrom(text);
          filter({ from: splitAddresses(text).valid });
        }}
        subject={value.filter.subject ?? ""}
        onSubject={(subject) => filter({ subject })}
      >
        <GroupedTextField
          stacked
          label={t("mail.routine.text")}
          value={value.filter.text ?? ""}
          onChangeText={(text) => filter({ text })}
        />
      </Filters>
    </>
  );
}

/** "Email no MillionSend" (ADR 0130): the first connection its agent reads, its inbox's address and the same filters. */
export function MillionSendTriggerFields({ agentId, value, onChange, onValid }: TriggerProps<ConnectorDraft>) {
  const { t } = useTranslation();
  const connections = useMillionSends();
  const grants = useAgentScopes(useOrgId(), agentId, Boolean(agentId));
  const pick = triggerChoices(
    connections,
    agentId && grants.data ? connectionReader(grants.data) : undefined,
    value.connectionId,
  );
  const first = agentId && grants.isPending ? undefined : pick.options[0]?.id;
  useEffect(() => {
    if (!value.connectionId && first) onChange((x) => ({ ...x, connectionId: first }), true);
  }, [value.connectionId, first, onChange]);
  const [from, setFrom] = useState(() => (value.filter.from ?? []).join(", "));
  const bad = splitAddresses(from).invalid.length > 0;
  useValid(!bad, onValid);
  const filter = (patch: Partial<ConnectorDraft["filter"]>) =>
    onChange((x) => ({ ...x, filter: { ...x.filter, ...patch } }));
  return (
    <>
      {pick.cantRead ? (
        <AgentAccessNote
          agentId={agentId}
          words={pick.options.length === 0 ? "mail.routine.connectorReadsNone" : "mail.routine.connectorCantRead"}
          values={{
            connector: (connections.find((s) => s.id === value.connectionId) ?? connections[0])?.label ?? "",
          }}
        />
      ) : null}
      <Gap />
      <GroupedList>
        <GroupedTextField
          stacked
          label={t("mail.routine.inboxAddress")}
          value={value.filter.to ?? ""}
          onChangeText={(to) => filter({ to })}
          keyboardType="email-address"
          autoCapitalize="none"
          autoCorrect={false}
        />
      </GroupedList>
      <GroupedFooter>{t("mail.routine.inboxAddressHelp")}</GroupedFooter>
      <Filters
        from={from}
        bad={bad}
        onFrom={(text) => {
          setFrom(text);
          filter({ from: splitAddresses(text).valid });
        }}
        subject={value.filter.subject ?? ""}
        onSubject={(subject) => filter({ subject })}
      />
    </>
  );
}

/**
 * Its agent can't read what the trigger needs (none of the mailboxes, the picked one, a connection), as the web's: the
 * cause, and its page, where who connected it gives the agent access.
 */
function AgentAccessNote({
  agentId,
  words,
  values,
}: {
  agentId: string;
  words: string;
  values?: Record<string, string>;
}) {
  const { t } = useTranslation();
  const name = useDirectory().agentById.get(agentId)?.name ?? "";
  return (
    <View style={styles.note}>
      <Note icon="lock">{t(words, { ...agentGrammar(name), ...values })}</Note>
      <Button
        variant="secondary"
        size="sm"
        label={t("mail.routine.giveAccess")}
        onPress={() => router.push(`/agent/${agentId}` as never)}
      />
    </View>
  );
}

/** Who it comes from and what its subject says, with what each trigger has of its own after them. */
function Filters({
  from,
  bad,
  onFrom,
  subject,
  onSubject,
  children = null,
}: {
  from: string;
  bad: boolean;
  onFrom: (text: string) => void;
  subject: string;
  onSubject: (text: string) => void;
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <>
      <GroupedHeader>{t("mail.routine.filters")}</GroupedHeader>
      <GroupedList>
        <GroupedTextField
          key="from"
          stacked
          label={t("mail.routine.from")}
          value={from}
          onChangeText={onFrom}
          placeholder={t("mail.list.placeholder")}
          keyboardType="email-address"
          autoCapitalize="none"
          autoCorrect={false}
        />
        <GroupedTextField
          key="subject"
          stacked
          label={t("mail.routine.subject")}
          value={subject}
          onChangeText={onSubject}
        />
        {children}
      </GroupedList>
      {bad ? (
        <Text
          variant="footnote"
          tone="danger"
          style={{ paddingTop: SPACE[2], paddingHorizontal: GROUPED_ROW.padX }}
          accessibilityLiveRegion="polite"
        >
          {t("mail.list.invalid")}
        </Text>
      ) : (
        <GroupedFooter>{t("mail.routine.fromHelp")}</GroupedFooter>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  note: { gap: SPACE[2], paddingHorizontal: SPACE[1], paddingTop: SPACE[4], alignItems: "flex-start" },
});
