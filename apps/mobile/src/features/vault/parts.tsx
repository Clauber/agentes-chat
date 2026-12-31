import { useRoles, type VaultAccess, type VaultScope } from "@agenteschat/client";
import { RIGHT_HAND_DEFAULT, rightHandOf } from "@agenteschat/client/lib/right-hand";
import { bytesToBase64 } from "@agenteschat/client/lib/secret-box";
import { type CertificateDraft, certificateFileProblem } from "@agenteschat/client/lib/vault";
import { type ReactNode, type Ref, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, TextInput, type TextInputInstance, type TextInputProps, View } from "react-native";
import { pickSecretFile } from "@/lib/picked-secret";
import {
  fieldText,
  GROUPED_ROW,
  GroupedField,
  GroupedHeader,
  GroupedList,
  GroupedRow,
  GroupedTextField,
  SecretInput,
  Text,
} from "@/ui";
import { SPACE } from "@/ui/rhythm";
import { Note } from "../ai/parts";
import { useColors, useDirectory, useOrgId } from "../shared/hooks";
import { pickSeveral } from "../shared/PickerSheet";
import { MONO } from "../shared/parts";
import { agentOptions } from "../shared/pick-options";
import { agentsSummary, LIMITS, type Names, peopleSummary } from "./logic";

/*
 * What the Vault's screens share (ADR 0144): names for the summaries, a field row, the scope choice, who has access,
 * and a saved value, always behind its dots.
 */

/** Agents', roles' and people's names for the summaries (unknown ones still read as someone). */
export function useVaultNames(): Names {
  const { t } = useTranslation();
  const dir = useDirectory();
  const roles = useRoles(useOrgId()).data?.roles;
  return useMemo(
    () => ({
      agent: (id: string) => dir.anyAgent(id)?.name ?? t("channel.unknownAgent"),
      person: (id: string) => dir.memberById.get(id)?.name ?? t("channel.unknownPerson"),
      role: (id: string) => roles?.find((r) => r.id === id)?.name ?? "",
    }),
    [dir, roles, t],
  );
}

/** The workspace's agents that can be picked (not archived or deleted). */
export function usePickableAgents() {
  const dir = useDirectory();
  return useMemo(() => dir.agents.filter((a) => !a.former), [dir.agents]);
}

/**
 * A labeled field row with its input (read-only as plain text when it can't change). Its return key and `ref` pass
 * through, so a form walks its fields (`NEXT_FIELD`) and focuses one.
 */
export function InputField({
  label,
  value,
  onChange,
  editable = true,
  mono = false,
  hint,
  lines = false,
  ref,
  ...input
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  editable?: boolean;
  /** Code (a variable's name). */
  mono?: boolean;
  /** What the field is for, behind an ⓘ beside its label. */
  hint?: { name: string; text: string };
  /** With `secureTextEntry`: a value that may hold several lines (`SecretInput`). */
  lines?: boolean;
  ref?: Ref<TextInputInstance | null>;
} & Pick<
  TextInputProps,
  | "placeholder"
  | "maxLength"
  | "keyboardType"
  | "autoCapitalize"
  | "secureTextEntry"
  | "textContentType"
  | "autoComplete"
  | "autoFocus"
  | "inputMode"
  | "returnKeyType"
  | "submitBehavior"
  | "onSubmitEditing"
>) {
  const c = useColors();
  const font = [fieldText(mono ? "footnote" : "callout"), mono ? styles.mono : null];
  return (
    <GroupedField label={label} {...(hint ? { hint } : {})}>
      {editable && input.secureTextEntry ? (
        <SecretInput
          ref={ref}
          value={value}
          onChangeText={onChange}
          lines={lines}
          placeholderTextColor={c.faint}
          accessibilityLabel={label}
          style={[font, styles.input, { color: c.ink }]}
          {...input}
        />
      ) : editable ? (
        <TextInput
          ref={ref}
          value={value}
          onChangeText={onChange}
          autoCorrect={false}
          spellCheck={false}
          placeholderTextColor={c.faint}
          accessibilityLabel={label}
          style={[font, styles.input, { color: c.ink }]}
          {...input}
        />
      ) : (
        <Text
          variant={mono ? "footnote" : "callout"}
          selectable
          numberOfLines={2}
          style={[mono ? styles.mono : null, styles.readOnly]}
        >
          {value}
        </Text>
      )}
    </GroupedField>
  );
}

/**
 * What an item is for, read whole: its words wrap under their label. Return closes the keyboard, as in a form's last
 * field, and the line breaks of what is pasted become spaces.
 */
export function DescriptionField({
  value,
  onChange,
  editable = true,
}: {
  value: string;
  onChange: (value: string) => void;
  editable?: boolean;
}) {
  const { t } = useTranslation();
  const label = t("mobile.vault.field.description");
  const hint = { name: t("common.about", { label }), text: t("mobile.vault.field.descriptionHelp") };
  return editable ? (
    <GroupedTextField
      label={label}
      hint={hint}
      multiline
      value={value}
      onChangeText={(text) => onChange(text.replace(/[\r\n]+/g, " "))}
      maxLength={LIMITS.description}
      autoCapitalize="sentences"
      placeholder={t("mobile.vault.field.descriptionPlaceholder")}
      returnKeyType="done"
      submitBehavior="blurAndSubmit"
    />
  ) : (
    <GroupedField label={label} hint={hint} stacked>
      <Text variant="callout" selectable>
        {value}
      </Text>
    </GroupedField>
  );
}

/** "Personal" or "Team": the team only for who manages the workspace's keys (`manage_credentials`). */
export function ScopeRows({
  scope,
  onChange,
  canTeam,
}: {
  scope: VaultScope;
  onChange: (scope: VaultScope) => void;
  canTeam: boolean;
}) {
  const { t } = useTranslation();
  return (
    <>
      {/* What each means behind the header's ⓘ: the two names and their marks say it at a glance. */}
      <GroupedHeader
        hint={{
          name: t("common.about", { label: t("mobile.vault.scope.title") }),
          text: t("common.joinSentences", {
            a: t("mobile.vault.scope.personalText"),
            b: t("mobile.vault.scope.teamText"),
          }),
        }}
      >
        {t("mobile.vault.scope.title")}
      </GroupedHeader>
      <GroupedList>
        <GroupedRow
          icon="lock"
          label={t("mobile.vault.scope.personal")}
          checked={scope === "personal"}
          onPress={() => onChange("personal")}
        />
        <GroupedRow
          icon="members"
          label={t("mobile.vault.scope.team")}
          {...(canTeam ? {} : { sub: t("mobile.vault.scope.teamLocked"), subLines: 2, media: true })}
          checked={scope === "team"}
          disabled={!canTeam}
          faint={!canTeam}
          onPress={() => onChange("team")}
        />
      </GroupedList>
    </>
  );
}

/** Who has access, in two rows that open where it is chosen: the people (a team's item only) and the agents. */
export function AccessRows({
  scope,
  access,
  onPress,
  children,
}: {
  scope: VaultScope;
  access: VaultAccess;
  /** Absent: read only. */
  onPress?: (() => void) | undefined;
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  const names = useVaultNames();
  const press = onPress ? { chevron: true, onPress } : {};
  return (
    <>
      <GroupedHeader>{t("mobile.vault.access.title")}</GroupedHeader>
      <GroupedList>
        {scope === "team" ? (
          <GroupedRow
            icon="person"
            label={t("mobile.vault.access.people")}
            value={peopleSummary(t, scope, access, names)}
            {...press}
          />
        ) : null}
        <GroupedRow
          icon="agent"
          label={t("mobile.vault.access.agents")}
          value={agentsSummary(t, access, names)}
          {...press}
        />
        {children}
      </GroupedList>
    </>
  );
}

/**
 * The agents that may use it: "All agents" (new ones included) or, with it off, the ones chosen. Personal items say
 * they're used only when their owner asks.
 */
export function AgentRows({
  scope,
  access,
  onChange,
  disabled = false,
}: {
  scope: VaultScope;
  access: VaultAccess;
  onChange: (access: VaultAccess) => void;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const agents = usePickableAgents();
  const names = useVaultNames();
  const choose = () =>
    void pickSeveral({
      title: t("mobile.vault.agents.title"),
      options: agentOptions(agents, { roles: true }),
      none: t("rolesPage.agents.none"),
      values: access.agentIds,
      apply: (agentIds) => onChange({ ...access, agentIds }),
    });
  return (
    <>
      <GroupedHeader
        hint={{
          name: t("common.about", { label: t("mobile.vault.agents.title") }),
          text: `${scope === "personal" ? t("mobile.vault.agents.personalHelp") : t("mobile.vault.agents.teamHelp")} ${t("vault.agents.rightHand", { name: rightHandOf(agents)?.name ?? RIGHT_HAND_DEFAULT.name })}`,
        }}
      >
        {t("mobile.vault.agents.title")}
      </GroupedHeader>
      <GroupedList>
        <GroupedRow
          icon="agent"
          label={t("mobile.vault.access.allAgents")}
          sub={t("mobile.vault.agents.allText")}
          subLines={2}
          media
          toggle={access.allAgents}
          disabled={disabled}
          onPress={() => onChange({ ...access, allAgents: !access.allAgents })}
        />
        {access.allAgents ? null : (
          <GroupedRow
            label={t("mobile.vault.access.agents")}
            value={agentsSummary(t, access, names)}
            menu
            disabled={disabled}
            onPress={choose}
          />
        )}
      </GroupedList>
    </>
  );
}

/**
 * A certificate's file and, once there is one, its password: in a new item, or in place of the saved one (`saved`: its
 * file's name). The file is read on the phone and leaves it only in the save request.
 */
export function CertificateFields({
  value,
  saved = null,
  editable = true,
  onChange,
}: {
  value: CertificateDraft;
  saved?: string | null;
  editable?: boolean;
  onChange: (value: CertificateDraft) => void;
}) {
  const { t } = useTranslation();
  const [refused, setRefused] = useState<string | null>(null);
  const pick = async () => {
    try {
      await pickSecretFile(async (copy, fileName, size) => {
        const problem = certificateFileProblem(fileName, size);
        if (problem) return setRefused(problem);
        const file = bytesToBase64(await copy.bytes());
        setRefused(null);
        onChange({ ...value, fileName, file });
      });
    } catch {
      setRefused("vault.import.unreadable");
    }
  };
  const name = value.fileName || saved;
  return (
    <>
      <GroupedList>
        <GroupedRow
          icon="file"
          label={t("vault.field.certificateFile")}
          {...(name ? { sub: name, subLines: 0 } : {})}
          {...(editable
            ? {
                action: {
                  label: t(name ? "plugins.flow.changeFile" : "plugins.flow.chooseFile"),
                  onPress: () => void pick(),
                },
                onPress: () => void pick(),
              }
            : {})}
        />
        {value.file ? (
          <InputField
            label={t("vault.field.certificatePassword")}
            value={value.password}
            onChange={(password) => onChange({ ...value, password })}
            secureTextEntry
            textContentType="none"
            autoComplete="off"
            autoCapitalize="none"
            placeholder={t("vault.field.certificatePasswordPlaceholder")}
            returnKeyType="done"
          />
        ) : null}
      </GroupedList>
      {refused ? (
        <View style={styles.refused}>
          <Note icon="x" live>
            {t(refused)}
          </Note>
        </View>
      ) : null}
    </>
  );
}

/** A saved password or key, always hidden: once saved, it never comes back to a screen (ADR 0144 §2). */
export function SavedValue({ label }: { label: string }) {
  const { t } = useTranslation();
  return (
    <GroupedField label={label}>
      <View style={styles.valueRow}>
        <Text
          variant="callout"
          numberOfLines={1}
          style={styles.grow}
          accessibilityLabel={t("mobile.vault.item.hidden")}
        >
          ••••••••••
        </Text>
        <Text variant="footnote" tone="faint">
          {t("mobile.vault.item.saved")}
        </Text>
      </View>
    </GroupedField>
  );
}

const styles = StyleSheet.create({
  // As every form's field (General's name, an address): 12 over and under its words.
  input: { flex: 1, paddingVertical: 12, paddingHorizontal: 0 },
  readOnly: { paddingVertical: 12 },
  mono: { fontFamily: MONO },
  refused: { paddingHorizontal: SPACE[1], paddingTop: SPACE[3] },
  grow: { flex: 1, minWidth: 0 },
  valueRow: { flexDirection: "row", alignItems: "center", gap: 14, minHeight: GROUPED_ROW.minHeight },
});
