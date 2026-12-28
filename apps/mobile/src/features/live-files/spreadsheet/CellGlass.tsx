import type { SheetLocale } from "@agenteschat/live/spreadsheet";
import { memo, type ReactNode, type Ref, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { AccessibilityInfo, StyleSheet, type TextInputInstance } from "react-native";
import { DOCK, type DockShape, Icon, IconButton, PressScale, SideScroll, Text, useTheme } from "@/ui";
import { FIELD_COLUMNS } from "@/ui/Composer";
import { SPACE } from "@/ui/rhythm";
import { os } from "@/ui/Text";
import { CHROME_MAX_SCALE } from "@/ui/type-scale";
import { FIELD_LEAST, GlassField } from "../../shared/GlassField";
import { letKeysGo } from "../../shared/KeepsKeys";
import { errorHaptic, useLatest } from "../../shared/parts";
import { CHOSEN_H, ChosenGlass, type ChosenWords } from "../shared/ChosenGlass";
import { type GlassAsk, GlassDone, GlassInk } from "../shared/GlassTools";
import { caretAt, useFieldWords } from "../shared/useFieldWords";
import type { Caret } from "../shared/words";
import type { CellProblem } from "./edit";
import { addressInto, formulaKeys, keyInto, sumInto, sumName, type Typing } from "./typing";

/*
 * A sheet's glass (ADR 0196, ADR 0339) with cells in one's hands: what they say and what to do with them, and the
 * place to write what one of them holds.
 */

/** With cells chosen. */
export const chosenShape = (content: ReactNode): DockShape => ({ key: "cell", height: CHOSEN_H, content });

/** What is chosen: which cells, what they show or come to, and what may be done to them. */
export function CellsGlass({
  name,
  words,
  ask,
  onWrite,
  onWhole,
  onMore,
}: {
  /** What is chosen, by name ("C3"). */
  name: string;
  words: ChosenWords;
  ask: GlassAsk | null;
  /** Writes in it; none with several chosen, nor for who only reads. */
  onWrite: (() => void) | null;
  /** Shows all of its words to who only reads them. */
  onWhole: (() => void) | null;
  onMore: () => void;
}) {
  const { t } = useTranslation();
  return (
    <ChosenGlass
      words={words}
      ask={ask}
      onPress={onWrite ?? onWhole}
      hint={onWrite ? t("mobile.live.sheet.editHint") : undefined}
    >
      <IconButton soft icon="more" label={t("drive.folderMore", { name })} onPress={onMore} />
      {onWrite ? <GlassInk icon="pen" label={t("mobile.live.sheet.edit")} onPress={onWrite} /> : null}
    </ChosenGlass>
  );
}

const KEY_H = 36;
const KEY_CORNER = 12;
/** One line of words, and the keys under it. */
const WRITING_LEAST = FIELD_LEAST + SPACE[2] + KEY_H;

/** The glass while one writes in a cell, `height` tall with the words in it. */
export const writingShape = (height: number, content: ReactNode): DockShape => ({
  key: "cell-write",
  height: Math.max(WRITING_LEAST, height),
  side: DOCK.keys.side,
  content,
});

/** Takes the page on to another cell and answers what that one holds, null when there is none to go to. */
export type GoesTo = () => string | null;

/** What the page tells the cell being written, whose words stand in the glass alone. */
export interface CellWriter {
  /** A tapped cell's address goes into its formula. False: it waits for none there. */
  takes: (address: string) => boolean;
  /** What was typed goes in, and one goes on writing in another cell. False: it can't go in, and the glass says why. */
  goes: (to: GoesTo) => boolean;
  /** The keyboard goes, then what was typed is in the cell, and then that. Not when it can't go in, which it says. */
  leaves: (then: () => void) => void;
}

/**
 * The place to write what a cell holds, over the keyboard, as one would type it in a spreadsheet in one's own language:
 * Return writes it and goes on to the cell under it, as a tap on another does to that one; ✓ and the keyboard going away
 * write it and end, the × by its address leaves the cell as it was. A formula that can't be read stays, with its reason.
 * The page isn't drawn again as one types.
 */
export function WritingGlass({
  ref,
  cell,
  words: first,
  number,
  locale,
  sums,
  write,
  next,
  onHeight,
  onClose,
}: {
  ref: Ref<CellWriter>;
  /** Its address ("C3"). */
  cell: string;
  /** What it holds as the writing begins. */
  words: string;
  /** A number is what one writes there. */
  number: boolean;
  locale: SheetLocale;
  /** The numbers by it, where there are some: what a sum there starts with. */
  sums: () => string | null;
  /** Puts them in the cell. Why they can't be, null once they are. `dry`: only says whether they could. */
  write: (words: string, dry?: boolean) => CellProblem | null;
  /** On to the cell under it. */
  next: GoesTo;
  onHeight: (height: number) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { colors: c } = useTheme();
  const input = useRef<TextInputInstance | null>(null);
  const [problem, setProblem] = useState<CellProblem | null>(null);
  const typed = useRef(first);
  const held = useRef(first);
  /** The address put in last, which the next one takes the place of. */
  const put = useRef<Caret | null>(null);
  const over = useRef(false);
  const after = useRef<(() => void) | null>(null);
  // An iPhone's keyboard opens on its numbers for one, and stays so from cell to cell.
  const [numbers] = useState(number && os === "ios");

  const { field, caret, give } = useFieldWords({
    input,
    read: () => typed.current,
    write: (words) => {
      typed.current = words;
      put.current = null;
      setProblem(null);
      return true;
    },
  });
  const at = () => caret() ?? caretAt(typed.current.length);
  const holds = (typing: Typing) => {
    typed.current = typing.text;
    put.current = typing.put;
    setProblem(null);
    give(typing.text, caretAt(typing.caret));
  };
  const key = useLatest((pressed: string) =>
    holds(
      pressed === sumName(locale)
        ? sumInto(typed.current, at(), sums(), locale)
        : keyInto(typed.current, at(), pressed),
    ),
  );

  const writes = (dry = false): boolean => {
    if (typed.current === held.current) return true;
    const why = write(typed.current, dry);
    if (!why) {
      if (!dry) held.current = typed.current;
      return true;
    }
    errorHaptic();
    setProblem(why);
    return false;
  };
  /** However the keyboard went. */
  const ends = useLatest(() => {
    if (over.current) return;
    const then = after.current;
    after.current = null;
    if (!writes()) return;
    over.current = true;
    onClose();
    then?.();
  });
  const leaves = useLatest((then: () => void) => {
    // Read before the keyboard goes, and in the cell once it does: what the sheet draws anew waits for the glass.
    if (!writes(true)) return;
    after.current = then;
    letKeysGo(input, ends);
  });
  const goes = useLatest((to: GoesTo) => {
    if (!writes()) return false;
    const words = to();
    if (words === null) return true;
    held.current = words;
    holds({ text: words, caret: words.length, put: null });
    return true;
  });
  const takes = useLatest((address: string) => {
    const typing = addressInto(typed.current, at(), address, put.current, locale);
    if (typing) holds(typing);
    return typing !== null;
  });
  useImperativeHandle(ref, () => ({ takes, goes, leaves }), [takes, goes, leaves]);
  // The page was left with words that were never confirmed: they go in, as a confirmed one's would.
  const left = useLatest(() => {
    if (!over.current && typed.current !== held.current) write(typed.current);
  });
  useEffect(() => left, [left]);

  return (
    <GlassField
      {...field}
      input={input}
      hint={t("mobile.live.sheet.placeholder")}
      label={t("mobile.live.sheet.editing", { cell })}
      {...(numbers ? { keyboardType: "numbers-and-punctuation" } : {})}
      autoCorrect={false}
      spellCheck={false}
      returnKeyType="next"
      // The keyboard stays for the next cell.
      submitBehavior="submit"
      onSubmitEditing={() => goes(next)}
      onHeight={onHeight}
      onClose={ends}
      over={problem ? <Problem says={t(`mobile.live.sheet.problem.${problem.key}`, problem.params ?? {})} /> : null}
      start={
        <PressScale
          to={0.94}
          haptic={false}
          unstable_pressDelay={0}
          onPress={() => {
            typed.current = held.current;
            leaves(nothing);
          }}
          accessibilityRole="button"
          accessibilityLabel={t("mobile.live.sheet.cancel")}
          hitSlop={ADDRESS_SLOP}
          style={[styles.address, { backgroundColor: c.tonal }]}
          contentStyle={styles.addressIn}
        >
          <Text variant="label" tone="ink" maxFontSizeMultiplier={CHROME_MAX_SCALE} style={styles.tabular}>
            {cell}
          </Text>
          <Icon name="x" size={14} color={c.muted} />
        </PressScale>
      }
      end={
        <GlassDone size={FIELD_COLUMNS.button} label={t("mobile.live.sheet.done")} onPress={() => leaves(nothing)} />
      }
      under={<Keys locale={locale} onKey={key} />}
    />
  );
}

const nothing = () => {};

/** Why what was typed isn't in the cell. */
function Problem({ says }: { says: string }) {
  useEffect(() => AccessibilityInfo.announceForAccessibility(says), [says]);
  return (
    <Text variant="footnote" tone="danger" maxFontSizeMultiplier={CHROME_MAX_SCALE} style={styles.problem}>
      {says}
    </Text>
  );
}

/** The keys a formula needs, which a phone's keyboard keeps two pages away. */
const Keys = memo(function Keys({ locale, onKey }: { locale: SheetLocale; onKey: (key: string) => void }) {
  const { t } = useTranslation();
  const { colors: c } = useTheme();
  const keys = useMemo(() => formulaKeys(locale), [locale]);
  return (
    <SideScroll fade={null} keyboardShouldPersistTaps="always" style={styles.strip} contentContainerStyle={styles.keys}>
      {keys.map((key) => (
        <PressScale
          key={key}
          to={0.92}
          haptic={false}
          onPress={() => onKey(key)}
          accessibilityRole="button"
          accessibilityLabel={t("mobile.live.sheet.typeKey", { key })}
          style={[styles.key, { backgroundColor: c.tonal }]}
          contentStyle={styles.keyIn}
        >
          <Text variant="body" maxFontSizeMultiplier={1} style={styles.sign}>
            {key === "-" ? MINUS : key}
          </Text>
        </PressScale>
      ))}
    </SideScroll>
  );
});
/** A hyphen alone on a key reads as a dot. */
const MINUS = "−";

const ADDRESS_H = 30;
const ADDRESS_SLOP = (FIELD_LEAST - ADDRESS_H) / 2;
const styles = StyleSheet.create({
  address: { height: ADDRESS_H, borderRadius: ADDRESS_H / 2 },
  addressIn: { flexDirection: "row", alignItems: "center", gap: SPACE[1], paddingHorizontal: SPACE[3] },
  tabular: { fontVariant: ["tabular-nums"] },
  problem: { paddingHorizontal: SPACE[2], paddingBottom: SPACE[1] },
  // To the glass's own sides, which cut it.
  strip: { marginTop: SPACE[2], marginHorizontal: -FIELD_COLUMNS.inset },
  keys: { gap: SPACE[2], paddingHorizontal: FIELD_COLUMNS.inset },
  key: { height: KEY_H, minWidth: KEY_H, borderRadius: KEY_CORNER },
  keyIn: { alignItems: "center", justifyContent: "center", paddingHorizontal: SPACE[3] },
  sign: { fontWeight: "500", fontVariant: ["tabular-nums"] },
});
