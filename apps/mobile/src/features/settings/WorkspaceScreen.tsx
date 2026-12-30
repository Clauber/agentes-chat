import {
  useComputerSetup,
  useConnections,
  useInvitations,
  useJoinRequests,
  useMachines,
  useOverview,
  useSkills,
  useStorage,
  useWorkspaceUsesApi,
} from "@agenteschat/client";
import { computerEdition } from "@agenteschat/client/lib/computer";
import { can } from "@agenteschat/client/lib/permissions";
import { settingsSectionNameKey } from "@agenteschat/client/lib/personal-view";
import type { TFunction } from "i18next";
import { Fragment, useRef } from "react";
import { useTranslation } from "react-i18next";
import type { KeyboardAwareScrollViewRef } from "react-native-keyboard-controller";
import { useOrg } from "@/providers/org";
import { confirmAction, DOCK, Dock, GroupedFooter, GroupedHeader, GroupedList, GroupedRow, haptics } from "@/ui";
import { router } from "@/ui/navigation";
import { SPACE } from "@/ui/rhythm";
import { OrgAvatar } from "../shared/OrgAvatar";
import { useSearchDock } from "../shared/SearchDock";
import { useLitPage, useOpenPage } from "../shared/SplitPanes";
import { useBillingShown } from "./BillingScreen";
import { FoundSettings } from "./found";
import { usePersonalView } from "./hooks";
import {
  areaValues,
  groupLabel,
  PERSONAL_ICON,
  personalSections,
  SECTION_SHORT,
  SETTINGS_GROUPS,
  type SettingsEntry,
  type SettingsGroup,
  visibleSections,
} from "./logic";
import { Gap, SettingsPage } from "./parts";

/**
 * The workspace's settings (ADR 0339), a page named after it: the web's entries in the phone's groups, each thing once,
 * with a neutral tile and one short value (a count or a state); the area's own screen says the rest. Its glass finds
 * any of them by name, and the person's own too, in the place of the rows. A personal workspace gets its short list
 * instead (ADR 0159 §3, `PersonalRows`). On a large screen (ADR 0212) this is the left pane of `SettingsScreen`: a row
 * opens its screen beside the list (`useOpenPage`) and stays lit while it shows (`useLitPage`).
 */
export function WorkspaceScreen() {
  const { t } = useTranslation();
  const { org } = useOrg();
  const { personal, others } = usePersonalView();
  const page = useRef<KeyboardAwareScrollViewRef>(null);
  const search = useSearchDock(t("mobile.settingsSearch.placeholder"), () => page.current?.scrollTo({ y: 0 }));
  return (
    <SettingsPage
      title={personal ? t("settings.title") : (org?.name ?? "")}
      scroll={page}
      dock={<Dock shape={search.shape} />}
      dockHeight={DOCK.height}
    >
      {search.q.trim() ? (
        <FoundSettings q={search.q} onClear={search.clear} />
      ) : personal ? (
        <PersonalRows others={others} />
      ) : (
        <TeamRows />
      )}
    </SettingsPage>
  );
}

/** A team's: every section this person opens, in the phone's groups, then deleting it. */
function TeamRows() {
  const { org } = useOrg();
  const billing = useBillingShown();
  return (
    <>
      <SectionGroups areas={visibleSections(org, billing)} />
      <DeleteWorkspaceRow />
    </>
  );
}

/**
 * A personal workspace's settings (ADR 0159 §3): one list with no group names. Your account, then About you, AI and
 * apps, Plan and usage, Vault and Computers (and People once someone else is a member), each opening the same screen
 * as in a team's; then Advanced, a screen of its own with every other section, delegated approvals and deleting the
 * workspace. Nothing here changes what anyone may open.
 */
function PersonalRows({ others }: { others: number | undefined }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const { main } = personalSections(org, others, useBillingShown());
  const values = useAreaValues(main);
  // Pushed as always; beside the list on a large screen (ADR 0212), lit while it shows.
  const open = useOpenPage();
  const lit = useLitPage();
  return (
    <>
      <Gap />
      <GroupedList>
        <GroupedRow
          key="account"
          icon="person"
          label={t("settings.section.account")}
          {...lit("/me/account")}
          chevron
          onPress={() => open("/me/account")}
        />
        {main.map((s) => (
          <GroupedRow
            key={s.id}
            icon={PERSONAL_ICON[s.id] ?? s.icon}
            label={t(settingsSectionNameKey(org, s.id))}
            {...(values[s.id] ? { value: values[s.id], figure: FIGURE(s.id) } : {})}
            {...lit(s.href)}
            chevron
            onPress={() => open(s.href)}
          />
        ))}
      </GroupedList>
      <Gap />
      <GroupedList>
        <GroupedRow
          key="advanced"
          icon="list"
          label={t("settings.advanced")}
          {...lit("/settings/advanced")}
          chevron
          onPress={() => open("/settings/advanced")}
        />
      </GroupedList>
    </>
  );
}

/**
 * Sections in the phone's groups, each with its name: Geral by the workspace's mark, the rest by a neutral tile, with a
 * short name and one value. A group with no rows draws nothing.
 */
export function SectionGroups({
  areas,
  untitled,
}: {
  areas: readonly SettingsEntry[];
  /** The group the screen's own title already names (Advanced on the Advanced screen): its rows, no header. */
  untitled?: SettingsGroup;
}) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const values = useAreaValues(areas);
  // Pushed as always (Advanced's own rows too); beside the settings' list on a large screen (ADR 0212), lit while it
  // shows.
  const open = useOpenPage();
  const lit = useLitPage();
  return (
    <>
      {SETTINGS_GROUPS.map((group) => {
        const rows = areas.filter((s) => s.group === group);
        if (rows.length === 0) return null;
        const title = group === untitled ? null : groupLabel(group);
        return (
          <Fragment key={group}>
            {title ? <GroupedHeader>{t(title)}</GroupedHeader> : <Gap />}
            <GroupedList>
              {rows.map((s) => (
                <GroupedRow
                  key={s.id}
                  // In the icons' own column, so its words start where every other card's do.
                  {...(s.id === "general"
                    ? { logo: <OrgAvatar logo={org?.logo} size={SPACE[6]} /> }
                    : { icon: s.icon })}
                  label={t(SECTION_SHORT[s.id] ?? `settings.section.${s.id}`)}
                  {...(values[s.id] ? { value: values[s.id], figure: FIGURE(s.id) } : {})}
                  {...lit(s.href)}
                  chevron
                  onPress={() => open(s.href)}
                />
              ))}
            </GroupedList>
          </Fragment>
        );
      })}
    </>
  );
}

/**
 * Deleting the workspace starts with the system's confirmation (one firm haptic as it confirms), then the proof and the
 * hold on a screen of their own: the same way from every row that offers it (here and on the owner's Account).
 */
export function confirmDeleteWorkspace(t: TFunction, name: string) {
  confirmAction({
    title: t("deleteOrg.title", { name }),
    text: t("mobile.settings.deleteAlert"),
    action: t("mobile.settings.deleteAction"),
    onConfirm: () => {
      // One firm tap as the destructive step is taken, in the same moment the next screen comes.
      haptics.medium();
      router.push("/settings/delete");
    },
  });
}

/** Resetting the workspace: the system's confirmation first, as deleting it, then its own screen. */
export function confirmResetWorkspace(t: TFunction, name: string) {
  confirmAction({
    title: t("resetOrg.title", { name }),
    text: t("resetOrg.now"),
    action: t("resetOrg.submit"),
    onConfirm: () => {
      haptics.medium();
      router.push("/settings/reset");
    },
  });
}

/**
 * Owners: "Reset workspace", then "Delete <name>" in red, each behind the system's alert (`confirmResetWorkspace`,
 * `confirmDeleteWorkspace`), then the proof and the hold on a screen of its own. Nothing for anyone else, nor while it is being deleted.
 */
export function DeleteWorkspaceRow() {
  const { t } = useTranslation();
  const { org } = useOrg();
  const name = org?.name ?? "";
  if (org?.role !== "owner" || org.deletion) return null;
  return (
    <>
      <Gap />
      <Gap />
      <GroupedList>
        <GroupedRow label={t("resetOrg.row.title")} danger onPress={() => confirmResetWorkspace(t, name)} />
      </GroupedList>
      <GroupedFooter>{t("resetOrg.row.text")}</GroupedFooter>
      <Gap />
      <GroupedList>
        <GroupedRow
          label={t("mobile.settings.deleteName", { name })}
          danger
          onPress={() => confirmDeleteWorkspace(t, name)}
        />
      </GroupedList>
      <GroupedFooter>{t("mobile.settings.deleteFoot")}</GroupedFooter>
    </>
  );
}

/** Every area's value is a figure (a count, a share used) but the computers', which says how many are online. */
const FIGURE = (id: string) => id !== "computers";

/** Each area's value, as the web's tiles count (`areaValues`): asked only for the areas shown. */
function useAreaValues(areas: readonly SettingsEntry[]) {
  const { t, i18n } = useTranslation();
  const { orgId, org } = useOrg();
  const shown = (id: string) => areas.some((s) => s.id === id);
  const overview = useOverview(orgId);
  const invitations = useInvitations(orgId, can(org, "invite_people"));
  const waiting = useJoinRequests(orgId, shown("invites"));
  const connections = useConnections(orgId);
  const skills = useSkills(orgId, shown("skills"));
  const machines = useMachines(orgId, shown("computers"));
  const storage = useStorage(orgId, shown("storage"));
  const edition = computerEdition(useComputerSetup(orgId, shown("storage")).data);
  const usesApi = useWorkspaceUsesApi(orgId);
  return areaValues(t, i18n.language, {
    overview: overview.data,
    usesApi,
    invitations: invitations.data?.length,
    waiting: waiting.data?.length,
    connectors: connections.data?.filter((x) => !x.revokedAt).map((x) => x.label),
    skills: skills.data?.length,
    computers: machines.data
      ? { count: machines.data.length, online: machines.data.filter((m) => m.online).length }
      : undefined,
    storage: storage.data && edition ? { kind: storage.data.kind, edition } : undefined,
  });
}
