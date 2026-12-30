import type { WikiBacklink, WikiGraph, WikiPage, WikiPageSummary } from "@agenteschat/client";
import { plainLine } from "@agenteschat/client/lib/markdown";
import { useFocusEffect } from "expo-router/react-navigation";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { ListRow, SectionHeader, useReducedMotion, useRowSize } from "@/ui";
import { router } from "@/ui/navigation";
import { SCREEN_X, SPACE } from "@/ui/rhythm";
import { Constellation } from "../constellation/Constellation";
import { aroundStar, linksOutOf, pagesMap } from "../constellation/logic";
import { chatHref } from "../links/logic";
import { Face } from "../shared/Face";
import { useDirectory, useWhen } from "../shared/hooks";
import { Tile, useLatest } from "../shared/parts";
import { SeeMore } from "../shared/SeeMore";
import { openWikiPage } from "./open";
import { WikiRow } from "./WikiRow";
import { WikiThumb } from "./WikiThumb";

/** The small sky's height, and how many pages it takes to say more than the rows under it. */
const SKY = 168;
const STARS = 3;
/** A star's lines light up before its page opens over them. */
const LIGHTS_MS = 260;
/** As many of the pages it links to, and of the places that mention it, as stand there at first. */
const FIRST = 5;
/** What a mention says, in letters: two lines of a row. */
const SAID = 140;

/** What is around a page: a small sky of it and the pages it touches, the ones it links to, and where it is mentioned. */
export function WikiAround({
  page: p,
  pages,
  graph,
}: {
  page: WikiPage;
  pages: WikiPageSummary[];
  graph: WikiGraph | undefined;
}) {
  const { t } = useTranslation();
  const bySlug = useMemo(() => new Map(pages.map((x) => [x.slug, x])), [pages]);
  const sky = useMemo(() => {
    const near = graph ? aroundStar(pagesMap(graph), p.slug) : null;
    return near && near.stars.length >= STARS ? near : null;
  }, [graph, p.slug]);
  const linked = useMemo(
    () => (graph ? linksOutOf(graph, p.slug).flatMap((slug) => bySlug.get(slug) ?? []) : []),
    [graph, p.slug, bySlug],
  );
  const { at, go } = useStarPress(p.slug);
  const open = useLatest((x: WikiPageSummary) => openWikiPage(x.slug));
  return (
    <>
      {sky ? (
        <>
          <SectionHeader title={t("mobile.wiki.graph")} />
          <View style={styles.sky}>
            <Constellation map={sky} selected={at} height={SKY} explore={false} onSelect={go} />
          </View>
        </>
      ) : null}
      <FirstOf title={t("mobile.wiki.linksOut")} items={linked}>
        {(x) => <WikiRow key={x.id} page={x} at={p.folder} onOpen={open} />}
      </FirstOf>
      <FirstOf title={t("wiki.backlinks")} items={p.backlinks}>
        {(b) => <Mention key={mentionKey(b)} of={b} page={b.kind === "page" ? bySlug.get(b.slug) : undefined} />}
      </FirstOf>
    </>
  );
}

/** The star in the middle, and a press on another: its lines light up, then its page opens. Back here, all is as it was. */
function useStarPress(slug: string) {
  const reduced = useReducedMotion();
  const [next, setNext] = useState<string | null>(null);
  const opening = useRef<ReturnType<typeof setTimeout> | null>(null);
  useFocusEffect(useCallback(() => setNext(null), []));
  useEffect(
    () => () => {
      if (opening.current) clearTimeout(opening.current);
    },
    [],
  );
  const go = (id: string) => {
    if (id === slug || next) return;
    setNext(id);
    opening.current = setTimeout(() => openWikiPage(id), reduced ? 0 : LIGHTS_MS);
  };
  return { at: next ?? slug, go };
}

/** A list under its name, a few of it at first. */
function FirstOf<T>({
  title,
  items,
  children,
}: {
  title: string;
  items: readonly T[];
  children: (item: T) => ReactNode;
}) {
  const [all, setAll] = useState(false);
  if (items.length === 0) return null;
  const shown = all ? items : items.slice(0, FIRST);
  return (
    <>
      <SectionHeader title={title} />
      {shown.map(children)}
      {shown.length < items.length ? <SeeMore of={title} onPress={() => setAll(true)} /> : null}
    </>
  );
}

const mentionKey = (b: WikiBacklink) =>
  b.kind === "page" ? `page:${b.slug}` : b.kind === "message" ? `message:${b.messageId}` : `task:${b.number}`;

/** Where it is mentioned: another page, by itself made small, a conversation (a direct one by who it is with) or a task. */
function Mention({ of: b, page }: { of: WikiBacklink; page: WikiPageSummary | undefined }) {
  const { t } = useTranslation();
  const dir = useDirectory();
  const when = useWhen();
  const { avatar, portrait } = useRowSize();
  const says = () => {
    switch (b.kind) {
      case "page":
        return {
          leading: <WikiThumb title={b.title} excerpt={page?.excerpt} size={avatar} radius={portrait.borderRadius} />,
          title: b.title,
          time: "",
          line: plainLine(b.excerpt ?? "", SAID),
          open: () => openWikiPage(b.slug),
        };
      case "issue":
        return {
          leading: <Tile icon="checkc" size={avatar} />,
          title: plainLine(b.title, SAID),
          time: "",
          line: `#${b.number}`,
          open: () => router.push(`/issues/${b.number}`),
        };
      default:
        return {
          leading: b.dm ? <Face who={b.dm} size={avatar} live={false} /> : <Tile icon="chat" size={avatar} />,
          title: b.dm
            ? t("wiki.backlinkDm", { name: dir.nameOf(b.dm) || t("wiki.backlinkDmSomeone") })
            : `#${b.channelName}`,
          time: when.short(b.at),
          line: plainLine(b.excerpt, SAID),
          open: () => router.push(chatHref(b.channelId) as never),
        };
    }
  };
  const { leading, title, time, line, open } = says();
  return (
    <ListRow
      leading={leading}
      title={title}
      titleLines={2}
      {...(time ? { time } : {})}
      {...(line ? { sub: line } : {})}
      accessibilityRole="button"
      accessibilityLabel={[title, time, line].filter(Boolean).join(", ")}
      onPress={open}
    />
  );
}

const styles = StyleSheet.create({
  sky: { marginHorizontal: SCREEN_X, borderRadius: SPACE[6], overflow: "hidden" },
});
