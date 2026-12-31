import type { Agent, AgentAudience, AudienceMode } from "@agenteschat/client";
import { useNewAgentsStartPrivate, useRoles } from "@agenteschat/client";
import { audienceModeKey, audienceSummary, PRIVATE_AUDIENCE } from "@agenteschat/client/lib/audience";
import { rolePicksInSight } from "@agenteschat/client/lib/personal-view";
import { isEveryone, sortRoles } from "@agenteschat/client/lib/roles";
import { useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet } from "react-native";
import { useOrg } from "@/providers/org";
import { type GroupedRowProps, Icon, type IconName, LineIcon, Pressable, RoleMark, Text, TOUCH, useTheme } from "@/ui";
import { SPACE } from "@/ui/rhythm";
import { usePersonalView } from "../settings/hooks";
import { useDirectory, useMeId } from "../shared/hooks";
import { type PickOption, pickOne, pickSeveral } from "../shared/PickerSheet";
import { actorOption, inGroup } from "../shared/pick-options";
import { pickStore } from "./pick-store";

export const AUDIENCE_ICON: Record<AudienceMode, IconName> = {
  owner: "person",
  everyone: "audienceEveryone",
  people: "members",
};
const MODES: AudienceMode[] = ["owner", "everyone", "people"];

interface NewAudienceOf {
  value: AgentAudience;
  onChange: (next: AgentAudience) => void;
  /** Who will answer for the agent, where a proposal names someone else (`proposedOwner`); left out: me. */
  owner?: Pick<Agent, "ownerUserId" | "ownerRoleId">;
  /** Sent with the agent's own form, which every server takes; left out: only one that takes it from a card. */
  anyServer?: boolean;
}

/**
 * Who will talk to an agent I am making, or to a team's, as the web's `NewAudience`: only whoever answers for them until
 * I pick everyone, or some people and roles, each touch counting at once. Whether other agents consult them for the
 * rest starts off and is their page's. Null for someone alone in a personal workspace, who has nobody else to pick, and
 * on an older server that would drop the pick.
 */
function useNewAudience({
  value,
  onChange,
  owner,
  anyServer,
}: NewAudienceOf): { label: string; choose: () => void } | null {
  const { t } = useTranslation();
  const { orgId, org } = useOrg();
  const meId = useMeId() ?? "";
  const dir = useDirectory();
  const { solo } = usePersonalView();
  const roles = useRoles(orgId).data?.roles ?? [];
  const taken = useNewAgentsStartPrivate();
  if (!(taken || anyServer) || (solo && value.mode === "owner")) return null;
  const answers = owner ?? { ownerUserId: meId, ownerRoleId: null };
  const summaryOf = (audience: AgentAudience) =>
    audienceSummary(
      t,
      { audience, ...answers } as Agent,
      (id) => dir.memberById.get(id)?.name,
      (id) => roles.find((r) => r.id === id)?.name,
      org,
    );
  const only = answers.ownerUserId === meId ? t("audience.onlyYouForNow") : summaryOf(PRIVATE_AUDIENCE);
  const some = value.mode === "people";
  const pickSome = () => {
    const picked = some ? value : PRIVATE_AUDIENCE;
    const offered = rolePicksInSight(org, roles, picked.roleIds ?? [])
      ? sortRoles(roles.filter((r) => !isEveryone(r) && r.id !== answers.ownerRoleId))
      : [];
    const options: PickOption[] = [
      ...inGroup(
        t("settings.section.roles"),
        offered.map((r) => ({
          key: `role:${r.id}`,
          label: r.name,
          leading: { kind: "node", node: <RoleMark color={r.color} icon={r.icon} /> },
        })),
      ),
      ...inGroup(
        t("audience.people"),
        [...dir.memberById.values()]
          .filter((m) => m.userId !== answers.ownerUserId)
          .map((m) => actorOption({ type: "person", id: m.userId }, m.name, m.email)),
      ),
    ];
    const idsOf = (keys: readonly string[], kind: string) =>
      keys.flatMap((key) => (key.startsWith(kind) ? [key.slice(kind.length)] : []));
    void pickSeveral({
      title: t("audience.section"),
      options,
      values: [...(picked.roleIds ?? []).map((id) => `role:${id}`), ...picked.userIds.map((id) => `person:${id}`)],
      // With nobody checked, only whoever answers for them, as it started.
      apply: (keys) =>
        onChange(
          keys.length === 0
            ? PRIVATE_AUDIENCE
            : {
                ...PRIVATE_AUDIENCE,
                mode: "people",
                roleIds: idsOf(keys, "role:"),
                userIds: idsOf(keys, "person:"),
              },
        ),
    });
  };
  const choose = async () => {
    const key = await pickOne({
      title: t("audience.section"),
      value: value.mode,
      options: MODES.map((mode) => ({
        key: mode,
        label: mode === "owner" ? only : t(audienceModeKey(org, mode)),
        leading: { kind: "icon", name: AUDIENCE_ICON[mode] },
      })),
    });
    if (key === "people") pickSome();
    else if (key === "owner") onChange(PRIVATE_AUDIENCE);
    else if (key === "everyone") onChange({ ...PRIVATE_AUDIENCE, mode: "everyone" });
  };
  return {
    label: value.mode === "owner" ? only : summaryOf(value),
    choose: () => void choose(),
  };
}

/** The choice as a row of a page's list. */
export function useNewAudienceRow(of: NewAudienceOf): GroupedRowProps | null {
  const { t } = useTranslation();
  const who = useNewAudience(of);
  return (
    who && {
      icon: "members",
      label: t("audience.section"),
      value: who.label,
      wholeValue: true,
      menu: true,
      onPress: who.choose,
    }
  );
}

/** The same choice on the card that proposes the agent, flat as its other lines are. */
export function NewAudienceLine({ disabled = false, ...of }: NewAudienceOf & { disabled?: boolean }) {
  const { t } = useTranslation();
  const { colors: c } = useTheme();
  const who = useNewAudience(of);
  if (!who) return null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${t("audience.section")}, ${who.label}`}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={who.choose}
      style={({ pressed }) => [styles.line, pressed && styles.pressed]}
    >
      <LineIcon name="members" size={15} color={c.muted} variant="small" />
      <Text variant="small" style={styles.words}>
        <Text variant="small" style={styles.bold}>
          {t("audience.section")}
        </Text>
        {" · "}
        {who.label}
      </Text>
      <Icon name="updown" size={14} color={c.faint} />
    </Pressable>
  );
}

/**
 * What was picked on each card, by its message: a card far up the list is drawn anew when it comes back, and a
 * proposal's review starts from it.
 */
const onCards = pickStore<ReadonlyMap<string, AgentAudience>>();

export const pickedAudience = (messageId: string) => onCards.now()?.get(messageId);

export function usePickedAudience(messageId: string) {
  const picked = useSyncExternalStore(onCards.subscribe, () => pickedAudience(messageId));
  const pick = (next: AgentAudience) => onCards.open(new Map([...(onCards.now() ?? []), [messageId, next]]));
  return [picked, pick] as const;
}

const styles = StyleSheet.create({
  line: { flexDirection: "row", alignItems: "center", gap: SPACE[2], minHeight: TOUCH },
  pressed: { opacity: 0.6 },
  words: { flex: 1 },
  bold: { fontWeight: "600" },
});
