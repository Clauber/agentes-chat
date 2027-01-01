import type { WikiPageSummary } from "@agenteschat/client";
import { replacedWhen, resolveWikiLink } from "@agenteschat/client/lib/wiki";
import type { Replaced } from "@agenteschat/ui/replaced";
import { memo, type ReactElement, useMemo } from "react";
import { Trans, useTranslation } from "react-i18next";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Button, Icon, LineIcon, Text, type TextVariant, weights } from "@/ui";
import { OnCard } from "@/ui/on-card";
import { RADIUS } from "@/ui/radius";
import { SPACE } from "@/ui/rhythm";
import { TapText } from "@/ui/TapText";
import { parseInline } from "../chat/logic";
import { Spans, Table } from "../chat/MessageSpans";
import { useColors } from "../shared/hooks";
import { MONO, tapHaptic } from "../shared/parts";
import { type DocBlock, type DocRun, docBlocks } from "./logic";

/**
 * A page as it reads: headings, paragraphs, lists, quotes, code, tables and rules, with the chat's marks; a
 * `[[link]]` to a page that exists in the accent (it opens), to one that doesn't yet dashed (it creates); tasks
 * check with a tap when the person may edit (`onToggleTask`, the task's line in the text). Where it says that another
 * page replaced it, or a part of it (`Replaced`), whoever edits it may say it holds again (`onHolds`).
 */
export const WikiDoc = memo(function WikiDoc({
  body,
  pages,
  onOpenLink,
  onToggleTask,
  onHolds,
}: DocActs & {
  body: string;
  /** Every page, to tell links that exist from those that don't. */
  pages: WikiPageSummary[];
}) {
  const blocks = useMemo(() => docBlocks(body), [body]);
  return (
    <View style={styles.doc}>
      {blocks.map((b, i) => (
        <WikiBlock
          // biome-ignore lint/suspicious/noArrayIndexKey: blocks have no ids; their order is the text's
          key={i}
          block={b}
          pages={pages}
          onOpenLink={onOpenLink}
          onToggleTask={onToggleTask}
          onHolds={onHolds}
        />
      ))}
    </View>
  );
});

/** Where a `[[link]]` leads. A text outside the wiki leads nowhere: there it reads as its words. */
interface Links {
  pages?: WikiPageSummary[] | undefined;
  onOpenLink?: ((title: string, page: WikiPageSummary | undefined) => void) | undefined;
}

interface DocActs extends Links {
  onToggleTask?: ((line: number) => void) | undefined;
  onHolds?: ((replaced: Replaced) => void) | undefined;
}

/** One of its blocks, for a text too long to be drawn whole. */
export const WikiBlock = memo(function WikiBlock({
  block: b,
  pages,
  onOpenLink,
  onToggleTask,
  onHolds,
}: DocActs & {
  block: DocBlock;
}) {
  const c = useColors();
  const runs = (r: DocRun[], line: TextVariant = "body") => (
    <Runs runs={r} line={line} pages={pages} onOpenLink={onOpenLink} />
  );
  switch (b.kind) {
    case "heading": {
      const variant = b.level <= 2 ? "title2" : "title";
      return (
        <Text variant={variant} accessibilityRole="header" style={styles.heading}>
          {runs(b.runs, variant)}
        </Text>
      );
    }
    case "paragraph":
      return (
        <Text variant="body" tone="ink2" selectable>
          {runs(b.runs)}
        </Text>
      );
    case "bullet":
      return (
        <View style={[styles.item, nested(b.level)]}>
          <Text variant="body" tone="faint" style={styles.mark}>
            {b.ordinal ? `${b.ordinal}.` : "•"}
          </Text>
          <Text variant="body" tone="ink2" style={styles.grow} selectable>
            {runs(b.runs)}
          </Text>
        </View>
      );
    case "task":
      return (
        <View style={[styles.item, nested(b.level)]}>
          <LineIcon size={BOX}>
            <Pressable
              onPress={
                onToggleTask
                  ? () => {
                      tapHaptic();
                      onToggleTask(b.line);
                    }
                  : undefined
              }
              disabled={!onToggleTask}
              hitSlop={12}
              accessibilityRole="checkbox"
              accessibilityLabel={b.runs
                .flatMap((run) => (run.kind === "link" ? run.label : run.inline))
                .map((span) => span.text)
                .join("")}
              accessibilityState={{ checked: b.done, disabled: !onToggleTask }}
              // Ink, as a task's criteria check: blue is the agents' color, and a fixed white broke on dark.
              style={({ pressed }) => [
                styles.box,
                b.done ? { backgroundColor: c.ink } : { borderWidth: 1.5, borderColor: c.line2 },
                pressed && styles.pressed,
              ]}
            >
              {b.done ? <Icon name="check" size={13} color={c.bg} /> : null}
            </Pressable>
          </LineIcon>
          <Text variant="body" tone={b.done ? "muted" : "ink2"} style={styles.grow} selectable>
            {runs(b.runs)}
          </Text>
        </View>
      );
    case "quote":
      // A quote on a plate, never a bar at its left edge.
      return (
        <View style={[styles.quote, { backgroundColor: c.plate }]}>
          <Text variant="body" tone="muted" selectable>
            {runs(b.runs)}
          </Text>
        </View>
      );
    case "callout":
      // What it is, by its mark alone: color is for people, agents and files.
      return (
        <View style={[styles.quote, styles.callout, { backgroundColor: c.plate }]}>
          <LineIcon name={CALLOUTS[b.look]} color={c.ink} />
          <View style={styles.grow}>
            {b.title.length > 0 ? (
              <Text variant="body" style={styles.calloutTitle} selectable>
                {runs(b.title)}
              </Text>
            ) : null}
            {b.runs.length > 0 ? (
              <Text variant="body" tone="ink2" selectable>
                {runs(b.runs)}
              </Text>
            ) : null}
          </View>
        </View>
      );
    case "replaced":
      return (
        <ReplacedNote
          replaced={b.replaced}
          link={runs([
            {
              kind: "link",
              title: b.replaced.target,
              label: { kind: "text", text: b.replaced.title },
            } satisfies DocRun,
          ])}
          onHolds={onHolds}
        />
      );
    case "code":
      return (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={[styles.code, { backgroundColor: c.sunken }]}
        >
          <Text variant="footnote" selectable style={[styles.mono, { color: c.ink2 }]}>
            {b.text}
          </Text>
        </ScrollView>
      );
    case "table":
      return (
        <Table
          header={b.header.map((cell) => parseInline(cell))}
          rows={b.rows.map((row) => row.map((cell) => parseInline(cell)))}
          align={b.align}
          fill={b.fill}
        />
      );
    case "rule":
      return <View style={[styles.rule, { backgroundColor: c.line2 }]} />;
  }
});

const NO_PAGES: WikiPageSummary[] = [];

/** What a page says of itself, or of a part of it, once another one holds: the page to read, who confirmed it and when. */
function ReplacedNote({
  replaced,
  link,
  onHolds,
}: Pick<DocActs, "onHolds"> & {
  replaced: Replaced;
  /** The page that holds. */
  link: ReactElement;
}) {
  const { t, i18n } = useTranslation();
  const c = useColors();
  const { part } = replaced;
  const when = replacedWhen(t, i18n.language, replaced);
  return (
    <OnCard.Provider value>
      <View style={[styles.quote, styles.callout, { backgroundColor: c.plate }]}>
        <LineIcon name="alert" color={c.amber} />
        <View style={[styles.grow, styles.replaced]}>
          <View>
            <Text variant="body" style={styles.calloutTitle} selectable>
              <Trans
                i18nKey={part ? "wiki.replaced.part" : "wiki.replaced.page"}
                values={{ part }}
                components={{ page: link }}
              />
            </Text>
            {when ? (
              <Text variant="footnote" tone="muted">
                {when}
              </Text>
            ) : null}
          </View>
          {onHolds ? (
            <Button variant="secondary" size="sm" label={t("wiki.replaced.undo")} onPress={() => onHolds(replaced)} />
          ) : null}
        </View>
      </View>
    </OnCard.Provider>
  );
}

const CALLOUTS = { note: "info", tip: "checkc", warning: "alert" } as const;

/** An item nested under the ones above it: its marker under their words. */
const nested = (level: number) => (level > 0 ? { marginLeft: level * NEST } : undefined);
/** A level's step in: a marker's width and its gap. */
const NEST = 24;
/** A task's box, on the first line of its words at any text size. */
const BOX = 20;

/** A line's runs: words with the chat's marks, links pressable inline. */
function Runs({
  runs,
  line,
  pages = NO_PAGES,
  onOpenLink,
}: Links & {
  runs: DocRun[];
  /** The variant their `Text` is set in. */
  line: TextVariant;
}) {
  const c = useColors();
  return (
    <>
      {runs.map((r, i) => {
        // biome-ignore lint/suspicious/noArrayIndexKey: runs are positional
        if (r.kind === "text") return <Spans key={i} inline={r.inline} line={line} />;
        // biome-ignore lint/suspicious/noArrayIndexKey: runs are positional
        if (!onOpenLink) return <Spans key={i} inline={[r.label]} line={line} />;
        const page = resolveWikiLink(pages, r.title);
        return (
          <TapText
            // biome-ignore lint/suspicious/noArrayIndexKey: runs are positional
            key={i}
            accessibilityRole="link"
            onPress={() => onOpenLink(r.title, page)}
            style={
              page
                ? [styles.link, { color: c.agent }]
                : [styles.missing, { color: c.faint, textDecorationColor: c.faint }]
            }
          >
            <Spans inline={[r.label]} line={line} />
          </TapText>
        );
      })}
    </>
  );
}

/** Between two blocks. A heading has as much of its own over it, so a section starts as one group with its text. */
export const BLOCK_GAP = SPACE[3];

const styles = StyleSheet.create({
  doc: { gap: BLOCK_GAP },
  heading: { marginTop: 12 },
  item: { flexDirection: "row", alignItems: "flex-start", gap: 10 },
  mark: { minWidth: 14 },
  grow: { flex: 1, minWidth: 0 },
  box: { width: BOX, height: BOX, borderRadius: 6, alignItems: "center", justifyContent: "center" },
  // A plate, as a quote in the conversation: the plates' room and the scale's item corner.
  quote: { paddingHorizontal: 12, paddingVertical: 10, borderRadius: RADIUS.md },
  callout: { flexDirection: "row", gap: SPACE[2] },
  calloutTitle: { fontWeight: weights.semibold },
  replaced: { gap: SPACE[2], alignItems: "flex-start" },
  // As a diff's block (`DiffView`).
  code: { borderRadius: 14, padding: 12 },
  rule: { height: StyleSheet.hairlineWidth, marginVertical: 8 },
  mono: { fontFamily: MONO },
  link: { fontWeight: "500" },
  missing: { textDecorationLine: "underline", textDecorationStyle: "dashed" },
  pressed: { opacity: 0.6 },
});
