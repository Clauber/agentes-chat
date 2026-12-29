import { keys, useApi, useWikiHistory, useWikiPage, useWikiTree, type WikiVersion } from "@agenteschat/client";
import { upperFirst, whenAt } from "@agenteschat/client/lib/format";
import { diffLines } from "@agenteschat/ui/diff";
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { ListRow, SHEET_PICTURE, SheetTitle, SkeletonList, useFontScale, useRowSize } from "@/ui";
import { RoomyPage } from "@/ui/RoomyPage";
import { textLineOf } from "@/ui/Text";
import { Face } from "../shared/Face";
import { LoadFailed } from "../shared/FirstUse";
import { useGrowingList, useOrgId, usePullRefresh, useWhen } from "../shared/hooks";
import { PaperScreen } from "../shared/PaperScreen";
import { ProseDiff } from "../shared/ProseDiff";
import { SheetHostProvider, useSheet } from "../shared/SheetHost";
import { TextBones } from "../shared/TextBones";
import { useWikiAuthor } from "./useWikiAuthor";

/** The rows drawn as the page opens, and as many more each time its end comes near. */
const FIRST = 16;

/**
 * What a page of the wiki was (ADR 0339): each time it was saved, by whom, at whose request and what was done, the last
 * one first. One opens in a tray with what it changed.
 */
export function WikiHistoryScreen({ slug }: { slug: string }) {
  return (
    <SheetHostProvider>
      <RoomyPage>
        <Versions slug={slug} />
      </RoomyPage>
    </SheetHostProvider>
  );
}

function Versions({ slug }: { slug: string }) {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const sheet = useSheet();
  const when = useWhen();
  const says = useVersionSays();
  const { avatar } = useRowSize();
  const listed = useWikiTree(orgId).data?.find((p) => p.slug === slug);
  const title = useWikiPage(orgId, slug).data?.title ?? listed?.title;
  const history = useWikiHistory(orgId, slug, true);
  const pull = usePullRefresh(history.refetch);
  const all = history.data;
  const { rows, more } = useGrowingList(slug, FIRST);
  return (
    <PaperScreen
      title={t("wiki.history")}
      {...(title ? { subtitle: title } : {})}
      pull={pull}
      {...((all?.length ?? 0) > rows ? { grows: { of: String(rows), more } } : {})}
    >
      {!all ? (
        history.isError ? (
          <LoadFailed error={history.error} onRetry={() => void history.refetch()} size="page" />
        ) : (
          <SkeletonList rows={5} />
        )
      ) : (
        all.slice(0, rows).map((v) => {
          const { who, did } = says(v);
          const time = when.short(v.at);
          return (
            <ListRow
              key={v.version}
              leading={<Face who={v.author} size={avatar} live={false} />}
              title={who}
              titleLines={0}
              time={time}
              sub={did}
              opens={false}
              accessibilityRole="button"
              accessibilityLabel={[who, time, did].join(", ")}
              onPress={() => sheet.open(<VersionTray slug={slug} version={v} />)}
            />
          );
        })
      )}
    </PaperScreen>
  );
}

/** Who saved a version, at whose request when an agent did, and what it was, as a sentence of its own. */
function useVersionSays() {
  const { t, i18n } = useTranslation();
  const author = useWikiAuthor();
  return ({ author: saved, note, noteCode, noteParams }: WikiVersion) => {
    const { name, asked, by } = author(saved);
    const did = noteCode ? t(`wiki.note.${noteCode}`, noteParams ?? {}) : (note ?? t("wiki.note.edited"));
    return { who: asked ? upperFirst(by, i18n.language) : name, did: upperFirst(did, i18n.language) };
  };
}

/** One version: who made it and when, and what it changed from the one before. */
function VersionTray({ slug, version: v }: { slug: string; version: WikiVersion }) {
  const { t, i18n } = useTranslation();
  const orgId = useOrgId();
  const api = useApi();
  const { who, did } = useVersionSays()(v);
  const line = textLineOf("small", useFontScale()).height;
  const change = useQuery({
    queryKey: [...keys.wikiHistory(orgId, slug), v.version],
    queryFn: async () => {
      const [after, before] = await Promise.all([
        api.wiki.version(orgId, slug, v.version),
        v.version > 1 ? api.wiki.version(orgId, slug, v.version - 1) : null,
      ]);
      return { before: before?.body ?? "", after: after.body };
    },
    // What a page was doesn't change.
    staleTime: Number.POSITIVE_INFINITY,
  });
  const lines = useMemo(
    () => (change.data ? diffLines(change.data.before.split("\n"), change.data.after.split("\n")) : null),
    [change.data],
  );
  return (
    <>
      <SheetTitle
        title={did}
        subtitle={t("mobile.drive.by", { name: who, when: whenAt(t, i18n.language, v.at) })}
        leading={<Face who={v.author} size={SHEET_PICTURE} live={false} />}
      />
      {lines ? (
        <ProseDiff lines={lines} />
      ) : change.isError ? (
        <LoadFailed error={change.error} onRetry={() => void change.refetch()} />
      ) : (
        <TextBones line={line} />
      )}
    </>
  );
}
