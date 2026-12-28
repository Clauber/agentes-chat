import type { ComputerDevice, DeviceStatus, PhoneDevice } from "@agenteschat/client";
import { useRoles } from "@agenteschat/client";
import {
  cleanDescription,
  DEVICE_DESCRIPTION_MAX,
  joinLends,
  permissionWaitLines,
  workFailedLines,
} from "@agenteschat/client/lib/devices";
import { errorText } from "@agenteschat/client/lib/errors";
import { computerShape } from "@agenteschat/client/lib/machines";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, TextInput, View } from "react-native";
import { ComputerIcon, ComputerPortrait } from "@/computer/ComputerPortrait";
import { useOrg } from "@/providers/org";
import {
  Button,
  Chip,
  CodeWords,
  DecisionRow,
  fieldText,
  GroupedField,
  GroupedList,
  GroupedRow,
  Icon,
  InkOrbit,
  Text,
  useToast,
} from "@/ui";
import { AgentFace } from "../shared/Face";
import { useColors, useDirectory, useMeId, useSince, useWhen } from "../shared/hooks";
import { PromptForm } from "../shared/PromptForm";
import { successHaptic, Tile } from "../shared/parts";
import { SheetHostProvider, useSheet } from "../shared/SheetHost";
import { WAITING_FACE, WaitingCard } from "../shared/WaitingCard";
import { audienceText, computerPortrait, type DeviceJoin, joinFacts, phonePortrait, statusView } from "./logic";
import { useDeviceMutation, useDevices } from "./queries";

/** A device's state: its chip (with its icon, the agent's face, or amber when it needs you) and the words after it. */
export function StatusLine({
  status,
  hostName,
  center = false,
  text,
}: {
  status: DeviceStatus;
  hostName?: string | null;
  /** On a device's page, under its portrait. */
  center?: boolean;
  /**
   * In place of the status's own words, its `code` as code (the offline cause's way out). The status's own words carry
   * typed names, so they show as typed.
   */
  text?: string | null;
}) {
  const { t } = useTranslation();
  const when = useWhen();
  const v = statusView(t, status, when, hostName);
  const words = text ?? v.line;
  const leading =
    v.icon === "spin" ? (
      <InkOrbit size={12} />
    ) : v.icon === "face" ? (
      <AgentFace agentId={v.agentId} size={14} live={false} />
    ) : undefined;
  return (
    <View style={[styles.status, center ? styles.centered : null]}>
      <Chip
        label={v.label}
        tone={v.wait ? "wait" : "neutral"}
        {...(leading ? { leading } : v.icon && v.icon !== "face" && v.icon !== "spin" ? { icon: v.icon } : {})}
      />
      {words ? (
        <Text variant="footnote" tone="faint" style={center ? styles.centerText : undefined}>
          {text ? <CodeWords text={text} /> : v.line}
        </Text>
      ) : null}
    </View>
  );
}

/** A computer's or a phone's portrait (48 in rows, 96 on its page). */
export function DevicePortrait({
  computer,
  phone,
  size = 48,
}: {
  computer?: Pick<ComputerDevice, "os" | "status">;
  phone?: Pick<PhoneDevice, "platform" | "status">;
  size?: 48 | 96;
}) {
  const p = phone ? phonePortrait(phone) : computer ? computerPortrait(computer) : null;
  return p ? <ComputerPortrait kind={p.kind} state={p.state} size={size} /> : null;
}

/** Names for a device's rule: people by id, roles by id. */
export function useAudienceText() {
  const { t } = useTranslation();
  const { orgId } = useOrg();
  const dir = useDirectory();
  const meId = useMeId();
  const roles = useRoles(orgId).data?.roles ?? [];
  return (audience: Parameters<typeof audienceText>[1], ownerId: string | null, hostName?: string | null) =>
    audienceText(t, audience, {
      ownerId,
      meId,
      hostName: hostName ?? null,
      nameOf: (id) => dir.memberById.get(id)?.name ?? "",
      roleName: (id) => roles.find((r) => r.id === id)?.name ?? "",
    });
}

/**
 * A computer that ran a connect link, waiting for the link's maker: "build-box wants to join Acme", its facts (system,
 * address, rough place) and Let it join / Refuse. Answered here, it leaves the list by itself. The same card among the
 * devices and in the inbox, whose notice is over once it is answered (`onDone`).
 */
export function JoinRequestCard({ request: r, onDone }: { request: DeviceJoin; onDone?: (joined: boolean) => void }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const c = useColors();
  const since = useSince();
  const name = r.name || r.hostname;
  return (
    <WaitingCard
      leading={
        <Tile size={WAITING_FACE}>
          <ComputerIcon kind={computerShape(r)} size={18} color={c.muted} />
        </Tile>
      }
      name={name}
      from={since(r.createdAt)}
      title={t("mobile.devices.join.title", { name, org: org?.name ?? "" })}
      decision={<JoinButtons request={r} {...(onDone ? { onDone } : {})} />}
    >
      <Text variant="subhead" tone="muted">
        {joinFacts(t, r)}
      </Text>
      <JoinInternetLine os={r.os} />
    </WaitingCard>
  );
}

/** Over Let it join, where computers lend their internet: this one will too, but a server box (ADR 0237). */
function JoinInternetLine({ os }: { os: string }) {
  const { t } = useTranslation();
  const lends = joinLends(useDevices().data, os);
  return lends ? (
    <Text variant="subhead" tone="muted">
      {t("devices.shareInternetJoin")}
    </Text>
  ) : null;
}

/** Let it join / Refuse, at the foot of the card of a computer asking to join. */
function JoinButtons({ request: r, onDone }: { request: DeviceJoin; onDone?: (joined: boolean) => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const approve = useDeviceMutation((api, orgId, id: string) => api.devices.approveRequest(orgId, id, {}));
  const deny = useDeviceMutation((api, orgId, id: string) => api.devices.denyRequest(orgId, id));
  const busy = approve.isPending || deny.isPending;
  const failed = (err: unknown) => toast({ title: errorText(t, err), icon: "x" });
  return (
    <DecisionRow
      main={
        <Button
          variant="primary"
          size="ask"
          wide
          label={t("mobile.devices.join.allow")}
          disabled={busy}
          onPress={() =>
            approve.mutate(r.id, {
              onSuccess: () => {
                successHaptic();
                toast({ title: t("mobile.devices.join.joined", { name: r.name || r.hostname }), icon: "check" });
                onDone?.(true);
              },
              onError: failed,
            })
          }
        />
      }
      other={
        <Button
          size="ask"
          variant="secondary"
          wide
          label={t("mobile.devices.join.deny")}
          disabled={busy}
          onPress={() =>
            deny.mutate(r.id, {
              onSuccess: () => {
                toast({ title: t("mobile.devices.join.denied", { name: r.name || r.hostname }), icon: "x" });
                onDone?.(false);
              },
              onError: failed,
            })
          }
        />
      }
    />
  );
}

/** A device that just got ready: its portrait, the check with "Pixel 8 is connected", and what it is and where. */
export function ConnectedHero({ portrait, title, line }: { portrait: ReactNode; title: string; line: string }) {
  const c = useColors();
  return (
    <GroupedList>
      <View style={styles.hero} accessibilityLiveRegion="polite">
        {portrait}
        <View style={styles.heroTitle}>
          <View style={[styles.tick, { backgroundColor: c.ok }]}>
            <Icon name="check" size={12} color={c.bg} />
          </View>
          <Text variant="title2" tone="ink" style={styles.shrink}>
            {title}
          </Text>
        </View>
        <Text variant="small" tone="muted" style={styles.center}>
          {line}
        </Text>
      </View>
    </GroupedList>
  );
}

/** A phone's name on its page: a row that opens its own form (who may change it only), as a file's name in the Drive. */
export function PhoneNameField({ phone }: { phone: Pick<PhoneDevice, "id" | "name" | "mayManage"> }) {
  return (
    <SheetHostProvider>
      <PhoneName phone={phone} />
    </SheetHostProvider>
  );
}

/**
 * What a device is for, in a few words: agents read it to pick the right one (as a description, never as
 * instructions). Typed in place and saved when the keyboard closes, if it changed; read-only to who may not change it.
 */
export function DeviceDescriptionField({
  description,
  mayManage,
  onSave,
}: {
  description: string;
  mayManage: boolean;
  onSave: (description: string, done: { onError: (err: unknown) => void }) => void;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const c = useColors();
  const [text, setText] = useState(description);
  const label = t("devices.description.title");
  if (!mayManage)
    return (
      <GroupedField label={label} stacked>
        <Text variant="callout" tone={description ? "ink" : "muted"}>
          {description || t("devices.description.none")}
        </Text>
      </GroupedField>
    );
  const save = () => {
    const clean = cleanDescription(text);
    setText(clean);
    if (clean === description) return;
    onSave(clean, {
      onError: (err) => {
        setText(description);
        toast({ title: errorText(t, err), icon: "x" });
      },
    });
  };
  return (
    <GroupedField
      label={label}
      hint={{ name: t("common.about", { label }), text: t("devices.description.hint") }}
      stacked
    >
      <TextInput
        value={text}
        onChangeText={setText}
        onEndEditing={save}
        maxLength={DEVICE_DESCRIPTION_MAX}
        multiline
        placeholder={t("devices.description.placeholder")}
        placeholderTextColor={c.faint}
        accessibilityLabel={label}
        style={[fieldText("callout"), styles.input, { color: c.ink }]}
      />
    </GroupedField>
  );
}

function PhoneName({ phone }: { phone: Pick<PhoneDevice, "id" | "name" | "mayManage"> }) {
  const { t } = useTranslation();
  const toast = useToast();
  const sheet = useSheet();
  const rename = useDeviceMutation((api, orgId, v: string) => api.devices.updatePhone(orgId, phone.id, { name: v }));
  const label = t("mobile.devices.page.name");
  const change = () =>
    sheet.open(
      <PromptForm
        title={label}
        placeholder={label}
        submitLabel={t("common.save")}
        initial={phone.name}
        onSubmit={async (name) => {
          try {
            if (name !== phone.name) await rename.mutateAsync(name);
            successHaptic();
            sheet.close();
          } catch (err) {
            toast({ title: errorText(t, err), icon: "x" });
          }
        }}
      />,
    );
  return (
    <GroupedRow label={label} value={phone.name} {...(phone.mayManage ? { chevron: true, onPress: change } : {})} />
  );
}

const styles = StyleSheet.create({
  input: { flex: 1, paddingVertical: 12, paddingHorizontal: 0 },
  hero: { alignItems: "center", gap: 8, paddingTop: 24, paddingBottom: 24, paddingHorizontal: 16 },
  heroTitle: { flexDirection: "row", alignItems: "center", gap: 8, maxWidth: "100%" },
  tick: { width: 24, height: 24, borderRadius: 12, alignItems: "center", justifyContent: "center" },
  shrink: { flexShrink: 1 },
  center: { textAlign: "center" },
  status: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: 8, rowGap: 4, marginTop: 4 },
  centered: { justifyContent: "center", marginTop: 0 },
  centerText: { textAlign: "center" },
});

/** Under an online computer's state: its agents that can't run anything there, what to do, and what it said. */
export function WorkFailed({ device }: { device: ComputerDevice }) {
  const { t } = useTranslation();
  if (!device.workFailed) return null;
  const words = workFailedLines(t, device.workFailed, device.name);
  return (
    <GroupedList>
      <GroupedRow
        icon="info"
        label={words.title}
        labelLines={0}
        sub={words.said ? `${words.next} ${words.said}` : words.next}
        subLines={0}
        subTone="amber"
      />
    </GroupedList>
  );
}

/**
 * The OS permissions a computer waits on, under its state: what and where, that it is allowed in the agentes.chat app
 * there (the only place it can be), and which agent asked it for what. Nothing while none waits.
 */
export function PermissionWaits({ device }: { device: ComputerDevice }) {
  const { t } = useTranslation();
  const dir = useDirectory();
  const needs = device.permissions ?? [];
  if (needs.length === 0) return null;
  return (
    <GroupedList>
      {needs.map((need) => {
        const agent = need.agentId ? dir.nameOf({ type: "agent", id: need.agentId }) : "";
        const words = permissionWaitLines(t, need, device.name, agent || undefined);
        return (
          <GroupedRow
            key={need.permission}
            icon="lock"
            label={words.title}
            labelLines={0}
            sub={words.asked ? `${words.next} ${words.asked}` : words.next}
            subLines={0}
            subTone="amber"
          />
        );
      })}
    </GroupedList>
  );
}
