import { createsRoutinesFor } from "@agenteschat/client/lib/audience";
import { isPersonal } from "@agenteschat/client/lib/workspace-mode";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/providers/org";
import type { IconName } from "@/ui";
import { router } from "@/ui/navigation";
import { LIVE_ICON } from "../live-files/routes";
import { useCreateLive } from "../live-files/shared/useCreateLive";
import { useDirectory } from "../shared/hooks";
import { newWikiPage } from "../wiki/open";
import { type CreateItem, createItems } from "./logic";
import { WRITE_KINDS } from "./write";

/** One thing "New" may start. */
export interface Make {
  key: CreateItem;
  icon: IconName;
  label: string;
  /** What a file being made answers: it is there once this is done. */
  onPress: () => unknown;
}

/**
 * What this person may start of `wanted`, in its order: the tiles of the bar's "New" and the rows of its sheet on a wide
 * window. A personal workspace's channel is a group conversation (ADR 0159). A live file is made in the Drive at once
 * and opens on its own screen (ADR 0196 §9). `busy`: one is being made.
 */
export function useMakes(wanted: readonly CreateItem[]): { makes: Make[]; busy: boolean } {
  const { t } = useTranslation();
  const { org } = useOrg();
  const dir = useDirectory();
  const maker = useCreateLive();
  // Some agent this person may make a routine for (`createsRoutinesFor`: they set up its routines and it answers them).
  const createsRoutines = dir.agents.some((a) => createsRoutinesFor(a));
  const { task, event, routine } = WRITE_KINDS;
  // The short names reuse labels already translated in every language (a form field's or a screen's name elsewhere).
  const all: Record<CreateItem, Omit<Make, "key">> = {
    task: { icon: task.icon, label: t(task.name), onPress: () => router.push("/issues/new") },
    event: { icon: event.icon, label: t(event.name), onPress: () => router.push("/calendar/new") },
    routine: { icon: routine.icon, label: t(routine.name), onPress: () => router.push("/routines/new") },
    channel: {
      icon: "hash",
      label: isPersonal(org) ? t("mobile.new.channelPersonal") : t("missions.new.channel"),
      onPress: () => router.push("/new-channel"),
    },
    agent: { icon: "agent", label: t("missions.new.agent"), onPress: () => router.push("/new-agent") },
    wiki: { icon: "file", label: t("mobile.new.wikiPage"), onPress: () => newWikiPage() },
    document: {
      icon: LIVE_ICON.document,
      label: t("live.kinds.document"),
      onPress: () => maker.make("document"),
    },
    spreadsheet: {
      icon: LIVE_ICON.spreadsheet,
      label: t("live.kinds.spreadsheet"),
      onPress: () => maker.make("spreadsheet"),
    },
    slides: { icon: LIVE_ICON.slides, label: t("live.kinds.slides"), onPress: () => maker.make("slides") },
    canvas: { icon: LIVE_ICON.canvas, label: t("live.kinds.canvas"), onPress: () => maker.make("canvas") },
    invite: { icon: "members", label: t("members.inviteTitle"), onPress: () => router.push("/invite-people") },
  };
  return {
    makes: createItems(org, { createsRoutines }, wanted).map((key) => ({ key, ...all[key] })),
    busy: maker.busy !== null,
  };
}
