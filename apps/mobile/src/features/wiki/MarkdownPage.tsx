import { useWikiTree, type WikiPageSummary } from "@agenteschat/client";
import { useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Keyboard, StyleSheet, type TextInputInstance, useWindowDimensions, View } from "react-native";
import type { KeyboardAwareScrollViewRef } from "react-native-keyboard-controller";
import { Dock, haptics, Locked, Text, useToast } from "@/ui";
import { PAGE_X } from "@/ui/page";
import { SPACE } from "@/ui/rhythm";
import { BackClears } from "../shared/BackClears";
import { useOrgId } from "../shared/hooks";
import { onceDrawn } from "../shared/KeepsKeys";
import { PaperScreen } from "../shared/PaperScreen";
import { useLatest } from "../shared/parts";
import { overLimit, TextArea, type TextLimit } from "../shared/TextArea";
import { withoutTitleHeading } from "./logic";
import { markdownShape } from "./MarkdownGlass";
import { linked, linksFor, type MARKS, type Span, type Written } from "./marks";
import { openWikiPage } from "./open";
import { WikiDoc } from "./WikiDoc";

const NONE: WikiPageSummary[] = [];

/**
 * A page one writes in Markdown (ADR 0339): the wiki's, a task's description. Its text is the page itself, under its
 * title, and grows with it. The glass at its foot has the marks and stands over the keys while one writes, and grows with
 * the pages a `[[link]]` being typed may lead to. The bar saves it, and shows how it will read.
 *
 * The keyboard comes up when the text is tapped, never as the page opens.
 */
export function MarkdownPage({
  title,
  line,
  label,
  placeholder,
  value,
  onChange,
  limit,
  saving,
  onSave,
}: {
  title: string;
  /** Where it is: the folder of a page of the wiki. */
  line?: string;
  /** What the text is, for a screen reader. */
  label: string;
  placeholder: string;
  value: string;
  onChange: (text: string) => void;
  limit: TextLimit;
  saving: boolean;
  /** Null: there is nothing to save. */
  onSave: (() => void) | null;
}) {
  const { t } = useTranslation();
  const { height } = useWindowDimensions();
  const pages = useWikiTree(useOrgId()).data ?? NONE;
  const page = useRef<KeyboardAwareScrollViewRef>(null);
  const input = useRef<TextInputInstance>(null);
  const [reads, setReads] = useState(false);
  const [at, setAt] = useState<Span>({ start: value.length, end: value.length });
  // What a tool left chosen: the field is told once, then what is chosen is the person's again.
  const [put, setPut] = useState<Span | null>(null);

  const make = useLatest((change: (from: Written) => Written) => {
    const { text, start, end } = change({ text: value, ...at });
    haptics.light();
    onChange(text);
    setAt({ start, end });
    setPut({ start, end });
    if (!input.current?.isFocused()) onceDrawn(() => input.current?.focus());
  });
  const mark = useLatest(({ make: marked, sample }: (typeof MARKS)[number]) =>
    make((from) => marked(from, sample ? t(sample) : "")),
  );
  const link = useLatest((to: string) => make((from) => linked(from, to)));
  const links = useMemo(() => linksFor({ text: value, ...at }, pages, title), [value, at, pages, title]);
  const glass = useMemo(
    () => (reads ? null : markdownShape({ links, saving, onMark: mark, onLink: link })),
    [reads, links, saving, mark, link],
  );
  const dock = useMemo(() => <Dock shape={glass} />, [glass]);

  const turn = (read: boolean) => {
    Keyboard.dismiss();
    onceDrawn(() => {
      page.current?.scrollTo({ y: 0, animated: false });
      setReads(read);
    });
  };
  const blank = !value.trim();
  return (
    <PaperScreen
      title={title}
      {...(line ? { subtitle: line } : {})}
      scroll={page}
      actions={[
        reads
          ? { icon: "pen", sf: "pencil", label: t("wiki.editor.modes.write"), onPress: () => turn(false) }
          : { icon: "eye", sf: "eye", label: t("mobile.wiki.view"), disabled: blank, onPress: () => turn(true) },
      ]}
      action={{
        label: t("common.save"),
        onPress: () => onSave?.(),
        disabled: saving || !onSave || overLimit(value, limit),
        busy: saving,
      }}
      dock={dock}
      dockHeight={glass?.height ?? 0}
      longField={!reads}
    >
      <BackClears filtered={reads} onWhole={() => turn(false)} />
      <View style={styles.words}>
        {reads ? (
          <Reading title={title} body={value} saved={!onSave} pages={pages} />
        ) : (
          <Locked when={saving}>
            <TextArea
              ref={input}
              plain
              scrollEnabled={false}
              value={value}
              onChangeText={onChange}
              onSelectionChange={({ nativeEvent: { selection } }) => {
                setAt(selection);
                setPut(null);
              }}
              {...(put ? { selection: put } : {})}
              placeholder={placeholder}
              accessibilityLabel={label}
              limit={limit}
              // A touch under the last line writes there.
              minHeight={Math.round(height / 2)}
            />
          </Locked>
        )}
      </View>
    </PaperScreen>
  );
}

/** How it will read. A link opens its page over the writing, and the way back returns to it. */
function Reading({
  title,
  body,
  saved,
  pages,
}: {
  title: string;
  body: string;
  saved: boolean;
  pages: WikiPageSummary[];
}) {
  const { t } = useTranslation();
  const toast = useToast();
  return (
    <>
      {saved ? null : (
        <Text variant="footnote" tone="muted" style={styles.note}>
          {t("mobile.wiki.notSaved")}
        </Text>
      )}
      <WikiDoc
        body={withoutTitleHeading(body, title)}
        pages={pages}
        onOpenLink={(_, to) => (to ? openWikiPage(to.slug) : toast({ title: t("wiki.missingTitle") }))}
      />
    </>
  );
}

const styles = StyleSheet.create({
  words: { paddingHorizontal: PAGE_X, paddingTop: SPACE[2] },
  note: { paddingBottom: SPACE[3] },
});
