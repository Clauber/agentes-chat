import { type Issue, useChannels, useDms } from "@agenteschat/client";
import { upperFirst } from "@agenteschat/client/lib/format";
import { githubLinkLabel } from "@agenteschat/client/lib/github-link";
import { webUrl } from "@agenteschat/client/lib/guards";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Linking, View } from "react-native";
import { GroupedHeader, GroupedList, GroupedRow, ROW_ICON, SCREEN_X } from "@/ui";
import { SocialMark } from "@/ui/auth/SocialMarks";
import { router } from "@/ui/navigation";
import { GROUPED_ROW } from "@/ui/rhythm";
import { FileThumb } from "../files/FileThumb";
import { fileRowOf, wrappingName } from "../files/file-row";
import { openFile } from "../files/open";
import { useArtifacts } from "../files/source";
import { chatHref } from "../links/logic";
import { useColors, useOrgId } from "../shared/hooks";
import { Tile } from "../shared/parts";
import { taskTitleText } from "./logic";
import { StateMark } from "./StateMark";
import { useRemoveFile } from "./useTaskEdits";

function Part({ title, note, children }: { title: string; note?: string | undefined; children: ReactNode }) {
  return (
    <View style={{ paddingHorizontal: SCREEN_X }}>
      <GroupedHeader note={note}>{title}</GroupedHeader>
      {children}
    </View>
  );
}

/** The files on the task, each as in the Drive, with an × that takes it off the task. Whoever sees the task may. */
export function TaskFiles({ issue: i }: { issue: Issue }) {
  const { t, i18n } = useTranslation();
  const files = i.artifacts;
  const details = useArtifacts(useOrgId(), files);
  const remove = useRemoveFile(i);
  if (files.length === 0) return null;
  return (
    <Part title={t("issues.files.title")}>
      <GroupedList moves>
        {files.map((file, k) => {
          const detail = details[k]?.data;
          const row = fileRowOf(t, i18n.language, file, detail, details[k]?.isError);
          return (
            <GroupedRow
              key={file.id}
              leading={
                detail ? (
                  <FileThumb artifact={detail} size={GROUPED_ROW.lead} radius={10} />
                ) : (
                  <Tile icon={row.icon} size={GROUPED_ROW.lead} />
                )
              }
              label={row.name}
              labelParts={[{ text: wrappingName(row.name) }]}
              sub={row.meta}
              onPress={() => openFile(file, files)}
              remove={{ label: t("issues.files.removeShort"), onPress: remove(file) }}
            />
          );
        })}
      </GroupedList>
    </Part>
  );
}

/** The steps the task was divided into, each a task of its own. */
export function SubTasks({ issue: i }: { issue: Issue }) {
  const { t } = useTranslation();
  const subs = i.subIssues ?? [];
  if (subs.length === 0) return null;
  const done = subs.filter((s) => s.status === "done").length;
  return (
    <Part title={t("mobile.issues.subIssues")} note={t("mobile.issues.criteriaOf", { done, total: subs.length })}>
      <GroupedList>
        {subs.map((s) => (
          <GroupedRow
            key={s.id}
            logo={<StateMark status={s.status} />}
            label={taskTitleText(s.title)}
            labelLines={0}
            sub={`#${s.number} · ${t(`issues.status.${s.status}`)}`}
            chevron
            onPress={() => router.push(`/issues/${s.number}`)}
          />
        ))}
      </GroupedList>
    </Part>
  );
}

/** Only a web address opens: anything else the task holds stays inert. */
const openWeb = (address: string) => () => {
  const url = webUrl(address);
  if (url) void Linking.openURL(url).catch(() => undefined);
};

/** Ligados: where it came from, the task it waits for, its GitHub link and its pull requests. */
export function TaskLinks({ issue: i }: { issue: Issue }) {
  const { t, i18n } = useTranslation();
  const c = useColors();
  const orgId = useOrgId();
  const channels = useChannels(orgId);
  const dms = useDms(orgId);
  const { source, after } = i;
  const dm =
    source.type === "agent"
      ? dms.data?.find((d) => d.channelId === source.channelId && d.with.type === "agent")
      : undefined;
  if (!dm && source.type !== "message" && !after && !i.githubUrl && i.pullRequests.length === 0) return null;
  const channel = source.type === "message" ? channels.data?.find((x) => x.id === source.channelId) : undefined;
  const github = <SocialMark provider="github" color={c.ink2} size={ROW_ICON} />;
  return (
    <Part title={t("issues.links")}>
      <GroupedList>
        {dm && source.type === "agent" ? (
          <GroupedRow
            icon="chat"
            label={upperFirst(t("issues.fromDmText", { name: dm.with.name }), i18n.language)}
            chevron
            onPress={() => router.push(chatHref(dm.channelId, null, source.messageId ?? null))}
          />
        ) : null}
        {source.type === "message" ? (
          <GroupedRow
            icon="chat"
            label={
              channel ? t("mobile.issues.linkMessage", { channel: channel.name }) : t("mobile.issues.linkMessagePlain")
            }
            chevron
            onPress={() => router.push(chatHref(source.channelId, null, source.messageId))}
          />
        ) : null}
        {after ? (
          <GroupedRow
            logo={<StateMark status={after.status} />}
            label={t("issues.after.value", { number: after.number })}
            {...(after.title ? { sub: taskTitleText(after.title) } : {})}
            chevron
            onPress={() => router.push(`/issues/${after.number}`)}
          />
        ) : null}
        {i.githubUrl ? (
          <GroupedRow logo={github} label={githubLinkLabel(i.githubUrl)} chevron onPress={openWeb(i.githubUrl)} />
        ) : null}
        {i.pullRequests.map((pr) => (
          <GroupedRow
            key={pr.number}
            logo={github}
            label={t("issues.pr", { number: pr.number })}
            chevron
            onPress={openWeb(pr.url)}
          />
        ))}
      </GroupedList>
    </Part>
  );
}
