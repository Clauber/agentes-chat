import {
  type Channel,
  type SidebarView,
  useChannels,
  useDms,
  useSetSidebarView,
  useSidebarView,
} from "@agenteschat/client";
import { dmHoldsMessages, startsDm } from "@agenteschat/client/lib/audience";
import {
  addSection,
  favoriteKey,
  moveChannelBy,
  parseFavorite,
  placeInSection,
  SIDEBAR_SECTION_NAME_MAX,
  sectionOfChannel,
  showAgent,
} from "@agenteschat/client/lib/sidebar-view";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/providers/org";
import { GroupedFooter, GroupedHeader, GroupedList, GroupedRow, PageChip, SkeletonList } from "@/ui";
import { router } from "@/ui/navigation";
import { Gap, SettingsPage } from "../settings/parts";
import { AgentFace } from "../shared/Face";
import { LoadFailed } from "../shared/FirstUse";
import { useDirectory, useErrorToast, useOrgId } from "../shared/hooks";
import { PromptForm } from "../shared/PromptForm";
import { successHaptic, Tile } from "../shared/parts";
import { SheetHostProvider, useSheet } from "../shared/SheetHost";

/** What the screen places: a channel, or an agent. */
type Placed = { channelId: string; agentId?: undefined } | { agentId: string; channelId?: undefined };

/**
 * "Seção" of a channel or an agent (ADR 0260), from its ⋯ sheet or a long press on the home, as the web's "Mover para
 * a seção": the person's own sections, each with what it holds, and "Sem seção", the current one checked; a tap moves it
 * and goes back. "Nova seção" names one in a sheet and takes it along. Below, its place in its section, one step up or
 * down among the ones the home shows there. An agent the person had taken off their list is back on it once in a
 * section. Each person's own: nobody else's list changes.
 */
export function PickSectorScreen(of: Placed) {
  return (
    <SheetHostProvider>
      <PickSector {...of} />
    </SheetHostProvider>
  );
}

function PickSector({ channelId, agentId }: Placed) {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const sheet = useSheet();
  const channels = useChannels(orgId);
  const view = useSidebarView(orgId);
  const setView = useSetSidebarView(orgId);
  const failed = useErrorToast();
  const { org } = useOrg();
  const dir = useDirectory();
  const dms = useDms(orgId).data;
  const sections = view.sections ?? [];
  // A section holds a channel by its id, an agent by its favorite's key.
  const entry = channelId ?? favoriteKey("agent", agentId ?? "");
  const channelOf = (id: string): Channel | undefined => channels.data?.find((c) => c.id === id);
  const agentOf = (id: string) => {
    const f = parseFavorite(id);
    return f?.kind === "agent" ? dir.agentById.get(f.id) : undefined;
  };
  const nameOf = (id: string) => {
    const c = channelOf(id);
    return c ? `#${c.name}` : agentOf(id)?.name;
  };
  // What the home shows in a section: a step beside anything else there would look like nothing happened.
  const shows = (id: string) => {
    const a = agentOf(id);
    if (!a) return channelOf(id)?.isMember === true;
    if (view.hiddenAgents?.includes(a.id)) return false;
    return startsDm(org, a) || dmHoldsMessages(dms?.find((d) => d.with.type === "agent" && d.with.id === a.id) ?? {});
  };
  const name = nameOf(entry);
  const inIt = (ids: readonly string[]) =>
    ids
      .filter((id) => id !== entry && shows(id))
      .flatMap((id) => nameOf(id) ?? [])
      .join(", ");
  const current = sectionOfChannel(sections, entry);
  const mine = (sections.find((s) => s.id === current)?.channelIds ?? []).filter((id) => id === entry || shows(id));
  const at = mine.indexOf(entry);
  const where = agentId
    ? t("mobile.sections.whereAgent", { name: name ?? "" })
    : t("mobile.sections.where", { channel: name?.slice(1) ?? "" });
  /** The view with an agent placed in a section back on the list. */
  const seen = (now: SidebarView) => (agentId ? showAgent(now, agentId) : now);
  const pick = (sectionId: string | null) => {
    if (sectionId !== current) {
      setView(
        (now) => ({
          ...(sectionId ? seen(now) : now),
          sections: placeInSection(now.sections ?? [], entry, sectionId),
        }),
        failed,
      );
      successHaptic();
    }
    router.back();
  };
  const step = (delta: -1 | 1) =>
    setView((now) => ({ ...now, sections: moveChannelBy(now.sections ?? [], entry, delta, shows) }), failed);
  const create = () =>
    sheet.open(
      <PromptForm
        leading={<Tile icon="list" size={40} />}
        title={t("sidebarSections.new")}
        placeholder={t("sidebarSections.nameLabel")}
        submitLabel={t("sidebarSections.new")}
        limit={{ max: SIDEBAR_SECTION_NAME_MAX, fix: t("mobile.sections.tooLong") }}
        onSubmit={(name) => {
          setView(
            (now) => ({ ...seen(now), sections: addSection(now.sections ?? [], name, [entry]).sections }),
            failed,
          );
          successHaptic();
          sheet.close();
          router.back();
        }}
      />,
    );
  const head =
    agentId && name
      ? { chips: <PageChip leading={<AgentFace agentId={agentId} size={24} live={false} />} label={name} /> }
      : name
        ? { subtitle: name }
        : {};
  return (
    <SettingsPage title={t("mobile.sections.title")} {...head}>
      <GroupedHeader
        hint={{
          name: t("common.about", { label: where }),
          text: t("mobile.sections.whereHelp"),
        }}
      >
        {where}
      </GroupedHeader>
      {channels.data ? (
        <GroupedList>
          <GroupedRow label={t("mobile.sections.none")} checked={current === null} onPress={() => pick(null)} />
          {sections.map((s) => (
            <GroupedRow
              key={s.id}
              label={s.name}
              {...(inIt(s.channelIds) ? { sub: inIt(s.channelIds) } : {})}
              checked={current === s.id}
              onPress={() => pick(s.id)}
            />
          ))}
        </GroupedList>
      ) : channels.isError ? (
        <LoadFailed error={channels.error} onRetry={() => void channels.refetch()} />
      ) : (
        <SkeletonList rows={3} />
      )}
      {name ? (
        <>
          <Gap />
          <GroupedList>
            <GroupedRow icon="plus" label={t("sidebarSections.new")} chevron onPress={create} />
          </GroupedList>
        </>
      ) : null}
      {name && current ? (
        <>
          <GroupedHeader>{t("mobile.sections.order")}</GroupedHeader>
          <GroupedList>
            <GroupedRow label={t("mobile.categories.up")} disabled={at <= 0} onPress={() => step(-1)} />
            <GroupedRow label={t("mobile.categories.down")} disabled={at >= mine.length - 1} onPress={() => step(1)} />
          </GroupedList>
          <GroupedFooter>{t("mobile.categories.channelPosition", { at: at + 1, count: mine.length })}</GroupedFooter>
        </>
      ) : null}
    </SettingsPage>
  );
}
