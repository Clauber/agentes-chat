import { headerCase } from "@agenteschat/client/lib/format";
import { breaksAfterAt, isEmail } from "@agenteschat/client/lib/text";
import {
  Children,
  type ComponentRef,
  createContext,
  isValidElement,
  type ReactNode,
  type Ref,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  type AccessibilityActionEvent,
  Platform,
  StyleSheet,
  TextInput,
  type TextInputInstance,
  type TextInputProps,
  type TextLayoutEvent,
  View,
} from "react-native";
import Animated, { FadeIn, LayoutAnimationConfig } from "react-native-reanimated";
import { BUTTON_SIZES, Button } from "./Button";
import { CodeWords } from "./CodeWords";
import { AMONG_OTHERS, MOVES_WITH } from "./entrances";
import { haptics } from "./haptics";
import { Icon, type IconName } from "./Icon";
import { InfoHint, useInfoHint } from "./InfoHint";
import { InlineIcon } from "./InlineIcon";
import { alignToLabel, buttonUnder, fieldWordFits, valueUnder } from "./list-row";
import { MarkIcon } from "./MarkIcon";
import { MEDIA_ROW } from "./media-row";
import { OnCard } from "./on-card";
import { Pressable } from "./Pressable";
import { PRESS_DELAY, PressScale } from "./PressScale";
import { cardEdge, withAlpha } from "./palette";
import { CheckboxMark, CheckMark, Disclosure, MenuMark, ROW_MARK, SomeMark } from "./RowMarks";
import { ROW_MENU_ROOM, RowMenu, type RowMenuProps } from "./RowMenu";
import { RowPressable } from "./RowPressable";
import { SOFT_RADIUS } from "./radius";
import { GROUPED_ROW, SHEET_ROW, SPACE, TOUCH } from "./rhythm";
import { rippleOf } from "./ripple";
import { rowChoice } from "./row-choice";
import { Text, textLineOf, useFieldText } from "./Text";
import { SWITCH_H, ToggleSwitch } from "./Toggle";
import { useFontScale, useRowType } from "./text-scale";
import { motion, useTheme } from "./theme";
import { iconOverWords, inlineFigure, leadBox, listTextLayout, weights } from "./type-scale";

const ANDROID = Platform.OS === "android";

/**
 * What leads a row (ADR 0339): a line icon in the row's ink or a service's own logo, 22 in a column of its own so the
 * words start 52 in; in a list where some row leads with a face, every icon stands in the face's column, so all the
 * words of a list start on one line (64 in).
 */
const LEAD = GROUPED_ROW.lead;
const ICON = 22;
const ICON_COLUMN = 24;
const LEAD_GAP = GROUPED_ROW.gap;
/** The remove ×'s glyph, inside its finger's button: 16 on iOS, 20 in Android's larger target. */
const REMOVE_GLYPH = ANDROID ? 20 : 16;
/** The ⓘ after a label (`InfoHint`'s glyph), and the room between them. */
const INFO_GLYPH = 18;
const INFO_GAP = 6;
/** A row button's glyph (a cargo's ▲ ▼): 18 on iOS, an icon button's 24dp on Android. */
const BUTTON_GLYPH = ANDROID ? 24 : 18;
/** The ⋮ at a row's end. */
const MORE_GLYPH = 20;
/** On a sheet a pressed row lights inside the glass: a rounded box this far from its edges, with this corner. */
const LIT = { inset: 10, corner: 16 } as const;

/**
 * The row whose page stands beside the list (`selected`, ADR 0212): the ink this faint over the row, in both themes, as
 * the open conversation's row beside Conversations.
 */
const SELECTED_TINT = 0.08;
/** Android's press on a row's icon buttons: Material's 40dp circle of the state layer around the glyph. */
const ICON_RIPPLE = { borderless: true, radius: 20 } as const;

/**
 * A label sized to its words, before its ⓘ: Android measures it a pixel or two narrower than it draws it, so a label
 * that just fit wrapped its last word out of its one-line box (Ask before costly work lost "work"). A hair space after
 * the words widens the box by about 2, and the gap to the ⓘ is that much shorter, so the ⓘ stays 6 after the words.
 * Wrapped, the same: the last line's width React Native reports (Android's `getLineWidth`) counts the trailing hair
 * space. Never the line's whole room: the ⓘ then went under the switch at the row's end.
 */
const LABEL_SLACK = ANDROID ? "\u200A" : "";
const LABEL_GAP = ANDROID ? INFO_GAP - 2 : INFO_GAP;
/** The same for a value at a row's end, whose box is its words' own width: a short one lost its last letter ("Ve"). */
const VALUE_SLACK = LABEL_SLACK;

/** The lines under a row's label: 13/18 in the quiet ink, Material's 14/20 on Android. */
export const SMALL_TEXT = { variant: ANDROID ? "subhead" : "footnote", tone: "muted" } as const;

/** How far a nested row (`tree`: a phone under its computer) moves in, and where its branch line runs. */
const NEST = 24;
/** The trunk runs down the middle of the lead column, under the computer's portrait. */
const TREE_X = GROUPED_ROW.padX + LEAD / 2;
/** Where a tree row's portrait starts: its row's tall top. */
const TREE_TOP = GROUPED_ROW.tallPadY;
/** The branch meets a nested row at its 48-point portrait's middle. */
const TREE_ELBOW = TREE_TOP + 24;
/** The branch's curve into the nested row; a `mid` row's trunk carries on from where the curve leaves it. */
const TREE_CURVE = 6;

/**
 * A row that comes while the list is on screen fades in where it lands. Nothing slides: a card growing and the groups
 * under it gliding (each view on its own layout transition) jerked the whole form whenever a part of it opened, and a
 * row leaving faded over what had already taken its place. A choice among many opens its own screen instead.
 */
const ROW_IN = FadeIn.duration(motion.fast);

/** The side room of the sheet body a list lies in (`SheetLists`); null on a page. */
const SheetInset = createContext<number | null>(null);
/**
 * A list where a row leads with a face (`leading`): a line icon of another row stands in that wider column too, so every
 * row's words start at one place (the people and "Add someone").
 */
const WideLead = createContext(false);

/** How a row of a list starts: with something before its words, with a face there (`wide`), moved in under another. */
interface RowStart {
  leads: boolean;
  wide: boolean;
  nest: number;
}

/**
 * How its list takes a row to start, and how the row tells it of more than that. A list reads it off its children, and
 * one that a component of its own draws (an agent's row, in "Who uses it") says nothing there.
 */
const StartsAs = createContext<{ taken: RowStart; tell: (start: RowStart) => void } | null>(null);

/**
 * Lists inside a sheet, on both systems: no card in the tray, the rows lie straight on it. They reach past the body's
 * `inset` to the sheet's edges, so the finger and the light under it have the whole width, and their words stand on the
 * body's own margin, under its title and over its button.
 */
export function SheetLists({ inset, children }: { inset: number; children: ReactNode }) {
  return <SheetInset.Provider value={inset}>{children}</SheetInset.Provider>;
}

/** A row's side room: the sheet's margin on a sheet, the card's own on a page. */
export const useRowSides = () => useContext(SheetInset) ?? GROUPED_ROW.padX;

/**
 * Told where a row's label reads (its first line's middle, from the row's top) while the row stands what ends it on
 * that line, and null while it centres it on the row: for what a list draws at a row's end beside it rather than in it
 * (`ReorderList`'s handle), so it stands where the row's own marks do.
 */
export const RowFirstLine = createContext<((middle: number | null) => void) | null>(null);

/** A line icon or a logo leading a row, inside its lead's column. */
export const ROW_ICON = ICON;
/** The lines under a row's label. */
export const ROW_SMALL = SMALL_TEXT;

/**
 * Where a row drawn by itself stands in a list: its sides, the width of what leads it, its least height, the room over
 * a label that starts at its top, and how its press lights. The same `GroupedRow` has, on a page and on a sheet.
 */
export function useRowPlace() {
  const onSheet = useContext(SheetInset) !== null;
  const sides = useRowSides();
  const wide = useContext(WideLead);
  const row = onSheet ? SHEET_ROW : GROUPED_ROW;
  return {
    sides,
    lead: wide ? LEAD : ICON_COLUMN,
    minHeight: row.minHeight,
    tallPadY: row.tallPadY,
    lit: onSheet ? LIT : undefined,
  };
}

/** The margin that takes a list's parts to the sheet's edges; none on a page. */
function useSheetBleed() {
  const inset = useContext(SheetInset);
  return inset === null ? null : { marginHorizontal: -inset };
}

/**
 * Whether a row of the list has a leading column (an icon's tile, a face): read off the row itself, or off the row a
 * swipe (`SwipeRow`) or an opaque view wraps, so a swipeable row keeps its hairline where the others start.
 */
function leads(props: unknown, depth = 0): boolean {
  if (!props || typeof props !== "object" || depth > 2) return false;
  const p = props as { icon?: unknown; logo?: unknown; leading?: unknown; many?: unknown; children?: unknown };
  if (p.icon || p.logo || p.leading || p.many === "box") return true;
  const inner = isValidElement(p.children) ? p.children.props : null;
  return inner ? leads(inner, depth + 1) : false;
}

/** Whether a row leads with a view of its own (a face), read off it as `leads` does. */
function leadsWide(props: unknown, depth = 0): boolean {
  if (!props || typeof props !== "object" || depth > 2) return false;
  const p = props as { leading?: unknown; children?: unknown };
  if (p.leading) return true;
  const inner = isValidElement(p.children) ? p.children.props : null;
  return inner ? leadsWide(inner, depth + 1) : false;
}

/** A nested row's hairline starts at its own text, moved in with it. */
const nests = (props: unknown) => {
  const p = props as { tree?: unknown; depth?: unknown } | null;
  return (p?.tree === "mid" || p?.tree === "end" ? NEST : 0) + (typeof p?.depth === "number" ? p.depth * NEST : 0);
};

/** What is read off a row's child and what the row told, together. */
const joined = (a: RowStart, b: RowStart | undefined): RowStart =>
  b ? { leads: a.leads || b.leads, wide: a.wide || b.wide, nest: Math.max(a.nest, b.nest) } : a;

/** A row in its list, with how the list takes it to start (`StartsAs`). */
function InList({
  id,
  start: { leads: led, wide, nest },
  onTold,
  children,
}: {
  id: string;
  start: RowStart;
  onTold: (id: string, start: RowStart) => void;
  children: ReactNode;
}) {
  const value = useMemo(
    () => ({ taken: { leads: led, wide, nest }, tell: (start: RowStart) => onTold(id, start) }),
    [led, wide, nest, id, onTold],
  );
  return <StartsAs.Provider value={value}>{children}</StartsAs.Provider>;
}

/**
 * A group of rows (ADR 0339), the same on both systems: one soft card a step off the page, with no edge and no shadow,
 * its hairlines from the words' start to the card's own margin. On a sheet there is no card: the rows lie straight on it
 * (`SheetLists`). Its name stands over it (`GroupedHeader`), what needs saying under it (`GroupedFooter`). With no rows
 * it draws nothing, never an empty card. `moves`: on a page whose parts make room for each other, its rows do too.
 */
export function GroupedList({ moves = false, children }: { moves?: boolean; children?: ReactNode }) {
  const { colors: c, paper, reducedMotion, scheme } = useTheme();
  const bleed = useSheetBleed();
  const sides = useRowSides();
  const [told, setTold] = useState<Readonly<Record<string, RowStart>>>({});
  const onTold = useCallback(
    (id: string, start: RowStart) => setTold((was) => ({ ...was, [id]: joined(start, was[id]) })),
    [],
  );
  const items = Children.toArray(children)
    .filter(isValidElement)
    .map((child, i) => {
      const id = String(child.key ?? i);
      const read = { leads: leads(child.props), wide: leadsWide(child.props), nest: nests(child.props) };
      return { id, child, start: joined(read, told[id]) };
    });
  if (items.length === 0) return null;
  const wide = items.some(({ start }) => start.wide);
  const words = sides + (wide ? LEAD : ICON_COLUMN) + LEAD_GAP;
  return (
    // The rows it opens with appear with the screen, and when the whole group goes its rows go with it: neither fades.
    <LayoutAnimationConfig skipEntering skipExiting>
      <OnCard.Provider value={!bleed}>
        <WideLead.Provider value={wide}>
          <Animated.View
            layout={moves && !reducedMotion ? MOVES_WITH : undefined}
            style={bleed ?? [styles.list, { backgroundColor: c.raised }, paper ? null : cardEdge(scheme)]}
          >
            {items.map(({ id, child, start }, i) => (
              <Animated.View key={id} {...(reducedMotion ? {} : moves ? AMONG_OTHERS : { entering: ROW_IN })}>
                {i > 0 ? (
                  <View
                    style={[
                      styles.divider,
                      {
                        backgroundColor: c.separator,
                        marginLeft: (start.leads ? words : sides) + start.nest,
                        marginRight: sides,
                      },
                    ]}
                  />
                ) : null}
                <InList id={id} start={start} onTold={onTold}>
                  {child}
                </InList>
              </Animated.View>
            ))}
          </Animated.View>
        </WideLead.Provider>
      </OnCard.Provider>
    </LayoutAnimationConfig>
  );
}

/**
 * One row of a group drawn on its own, for a list too long to hold every row of (the time zones): the group's card is
 * made of its rows, the corners on the `first` and on the `last`. On a sheet the rows lie straight on it, as any
 * group's. `lead`: the room of what stands before the row's words, a face and its gap: the hairline starts at the words.
 */
export function GroupedPiece({
  first,
  last,
  lead = 0,
  children,
}: {
  first: boolean;
  last: boolean;
  lead?: number;
  children: ReactNode;
}) {
  const { colors: c } = useTheme();
  const bleed = useSheetBleed();
  const sides = useRowSides();
  return (
    <OnCard.Provider value={!bleed}>
      <View
        style={
          bleed ?? [
            styles.piece,
            { backgroundColor: c.raised },
            first ? styles.pieceFirst : null,
            last ? styles.pieceLast : null,
          ]
        }
      >
        {first ? null : (
          <View
            style={[styles.divider, { backgroundColor: c.separator, marginLeft: sides + lead, marginRight: sides }]}
          />
        )}
        {children}
      </View>
    </OnCard.Provider>
  );
}

interface GroupedHeaderProps {
  children: string;
  /** A quiet word right after the header's own: how the whole group stands now ("live"). */
  note?: string | undefined;
  aside?: ReactNode;
  /** An ⓘ after the header's words with what the whole group is for; its text shows under the header. */
  hint?: { name: string; text: string };
  /** One line at any width: words that don't fit give way in their middle (a server's long address, its end kept). */
  oneLine?: boolean;
  /** The heading opens the whole of its group (who has access, to change it): a chevron ends its words. */
  onPress?: (() => void) | undefined;
}

/**
 * A group's name over it, in the page's ink and its own case, with `aside` at the end of its line: a small text action.
 * With `onPress` the name itself is what one presses, and a chevron after it says so.
 */
export function GroupedHeader({ children, note, aside, hint, oneLine = false, onPress }: GroupedHeaderProps) {
  const bleed = useSheetBleed();
  const sides = useHeadSides();
  if (hint)
    return (
      <HintedHeader note={note} aside={aside} hint={hint}>
        {children}
      </HintedHeader>
    );
  const words = (
    <Text
      variant="section"
      accessibilityRole={onPress ? undefined : "header"}
      numberOfLines={oneLine ? 1 : undefined}
      ellipsizeMode={oneLine ? "middle" : undefined}
      style={[bleed ? styles.sheetHeader : styles.header, { paddingHorizontal: sides }, styles.shrink]}
    >
      {headerCase(children)}
      <HeaderNote note={note} />
      {onPress ? <InlineIcon name="right" variant="section" after /> : null}
    </Text>
  );
  return (
    <View style={[aside ? styles.headerRow : null, bleed]}>
      {onPress ? (
        <PressScale
          fill={false}
          haptic={false}
          onPress={onPress}
          accessibilityRole="button"
          accessibilityLabel={children}
          style={styles.headerPress}
        >
          {words}
        </PressScale>
      ) : (
        words
      )}
      {aside ? (
        <View style={[bleed ? styles.sheetAside : styles.headerAside, { paddingRight: sides }]}>
          <HeaderAside>{aside}</HeaderAside>
        </View>
      ) : null}
    </View>
  );
}

/** The heading's action, on the heading's own line: a button taller than that line stands out of it above and below. */
function HeaderAside({ children }: { children: ReactNode }) {
  const { height } = textLineOf("section", useFontScale());
  return <View style={[styles.asideLine, { height }]}>{children}</View>;
}

/** In the header's own words, so it wraps with them and is heard with them; an en space (8 points) after them. */
const HeaderNote = ({ note }: { note: string | undefined }) =>
  note ? (
    <Text variant="section" tone="muted" style={styles.note}>
      {`\u2002${note}`}
    </Text>
  ) : null;

/** The header's words and ⓘ on one line, the aside at its end, the hint's text under them inside the header's room. */
function HintedHeader({ children, note, aside, hint }: GroupedHeaderProps & { hint: { name: string; text: string } }) {
  const info = useInfoHint({ ...hint, variant: SMALL_TEXT.variant });
  const bleed = useSheetBleed();
  const sides = useHeadSides();
  return (
    <View style={[bleed ? styles.sheetHeader : styles.header, { paddingHorizontal: sides }, bleed]}>
      <View style={styles.headerLine}>
        <View style={[styles.headerWords, styles.shrink]}>
          <Text variant="section" accessibilityRole="header" style={styles.shrink}>
            {headerCase(children)}
            <HeaderNote note={note} />
          </Text>
          {info.button}
        </View>
        {aside ? <HeaderAside>{aside}</HeaderAside> : null}
      </View>
      {info.text}
    </View>
  );
}

/** A group's name and its footer stand 4 in from the card's edge, on the page title's line; on a sheet, on its margin. */
const useHeadSides = () => useContext(SheetInset) ?? SPACE[1];

/**
 * The room of what stands right under a group and is more than its footer's words (a line with its icon, a quiet
 * button): its start on the footer's line, as far under the group (`UnderGroup`).
 */
export const useUnderGroup = () => (useContext(SheetInset) === null ? styles.under : styles.sheetUnder);

export function UnderGroup({ children }: { children: ReactNode }) {
  return <View style={useUnderGroup()}>{children}</View>;
}

/** The quiet explanation under a group; `wrong`, what is wrong with what it holds, in red and heard as it comes. */
export function GroupedFooter({
  children,
  hint,
  wrong = false,
}: {
  children: ReactNode;
  /** An ⓘ after the footer's one sentence, with the rest of the explanation; its text shows under the sentence. */
  hint?: { name: string; text: string };
  wrong?: boolean | undefined;
}) {
  const bleed = useSheetBleed();
  const sides = useHeadSides();
  const room = [bleed ? styles.sheetFooter : styles.footer, { paddingHorizontal: sides }, bleed];
  const words = typeof children === "string" ? <CodeWords text={children} /> : children;
  if (hint)
    return (
      <View style={room}>
        <InfoHint {...hint} variant="footnote">
          <Text variant="footnote">{words}</Text>
        </InfoHint>
      </View>
    );
  return (
    <Text variant="footnote" {...(wrong ? { tone: "danger", accessibilityLiveRegion: "polite" } : {})} style={room}>
      {words}
    </Text>
  );
}

/**
 * A row says its help once: a `sub` sentence under the label, or an ⓘ (`hint`) beside it, never both. What must stay in
 * sight beside an ⓘ (who, what is on, why it waits) is its `status`, drawn where `sub` is, as the web's SettingRow.
 */
export type GroupedRowProps = RowProps &
  (
    | { sub?: string; hint?: never; status?: never }
    | {
        /** An ⓘ right after the label: a tap on it shows the note under the row and never presses the row. */
        hint?: { name: string; text: string };
        /** The row's state under the label (a list of names, "In use now"), in the small line's place. */
        status?: string;
        sub?: never;
      }
  );

interface RowProps {
  label: string;
  /**
   * The label in parts, the ones that matched what was typed in semibold (Novo's filter); the same words as `label`,
   * which still names the row for VoiceOver.
   */
  labelParts?: readonly { text: string; mark?: boolean }[];
  /** Lines the label may take: 2, as a long language needs. 0: as many as it needs, as every label beside a switch. */
  labelLines?: number;
  /** A small line under the label: one sentence about the row, when it has no ⓘ. */
  sub?: string;
  /** Our icon before the small line's words (an agent's status, ADR 0084): in their line, in their colour. */
  subIcon?: IconName | null | undefined;
  /** Lines the small line may take (default 1). 0: as many as it needs. */
  subLines?: number;
  /** `amber`: the small line says what waits or ends soon (a link that is full, or with less than a day left). */
  subTone?: "faint" | "amber";
  /**
   * Under the small line, in the text column (a second line of facts). Beside a word button (`action`) it runs on under
   * the button to the row's end: a meter in what the button left of the column was a stub.
   */
  below?: ReactNode;
  /**
   * A line of facts under the small line, in faint, read out with the label (a `below` node is not); it runs on under a
   * word button as `below` does. Two lines at most, as many as it needs with `subLines` 0.
   */
  belowText?: string;
  /** A line icon on the left, in the row's ink. */
  icon?: IconName;
  /** In `icon`'s place: a brand's one-color logo at this address, in the icon's box and color. */
  mark?: string | null;
  /**
   * In `icon`'s place and size: a service's or a maker's own logo, bare and in its own colors (`ProviderLogo` and
   * `ConnectorIcon` at `size="row"`), so a list of apps stands on the line icons' column with no tile in it.
   */
  logo?: ReactNode;
  /** Anything else on the left: who it is (a face), an organization's mark, a file's page. */
  leading?: ReactNode;
  /** What `leading` says when it is words (an account's place in an order): VoiceOver reads it before the label. */
  leadingSaid?: string;
  /** The value on the right, quiet ("Ligadas"). */
  value?: string;
  /**
   * The value in the color of what it says (an invitation's answer: "vai" green, "não vai" red), not faint: `amber`
   * for what waits on a person first (a tool that asks for approval), `ink` for what acts on its own (a tool that
   * changes things).
   */
  valueTone?: "ok" | "danger" | "amber" | "ink";
  /** A short fact about the value, after it on its line ("Pela API"); a sentence goes in `sub`. */
  valueNote?: string;
  /** Drawn just before the value (a picked agent's face, a format's glyph). */
  valueLeading?: ReactNode;
  /**
   * The value is a name to read whole (the account an agent thinks with), in as many lines as it needs and with its
   * picture (`valueLeading`). Any value in words goes under the label where the two don't fit on one line, as in the
   * system's value cell, but takes two lines at most.
   */
  wholeValue?: boolean;
  /** The value is a figure (how many people, connectors; a share used): it stays at the row's end, whatever its label takes. */
  figure?: boolean;
  /**
   * The value changes in its row through the system's choice (an action list), not on a screen: the small up-down
   * mark after the value, where a chevron would be.
   */
  menu?: boolean;
  /** A chevron: it opens a screen. */
  chevron?: boolean;
  /**
   * A row of a split's list (ADR 0212: two panes on a regular-width window), whose page opens beside the list instead
   * of over it: lit while that page shows (true), plain otherwise (false), and never a chevron or the held light of a
   * row that opens a screen. Left out everywhere else.
   */
  selected?: boolean;
  /** Three dots: it opens a sheet of actions. */
  more?: boolean;
  /**
   * The row's actions in the system's menu, from a "…" that is a button of its own at the row's end (`RowMenu`); a tap
   * on the rest of the row does what `onPress` says (a person's row opens the conversation). VoiceOver offers each
   * action as the row's.
   */
  actions?: RowMenuProps;
  /**
   * With no three dots of its own, their room kept at the row's end: in a list where only some rows open a menu, every
   * row's buttons stay in one column (a row without the dots had its buttons pushed out to where the dots stand).
   */
  moreRoom?: boolean;
  /**
   * Whether this option is chosen: a check at the row's end, a dash when only some of what it stands for are (`"mixed"`,
   * a "Select all"). TalkBack says which kind of choice it is (`many`).
   */
  checked?: boolean | "mixed";
  /**
   * `checked` is one of several picks (a list that takes many). `"box"`: a box at the row's start, on or off, in place
   * of the check at its end: for rows that end in a button of their own, where an empty end reads as nothing to pick.
   */
  many?: boolean | "box";
  /** A switch on the right (the whole row toggles). */
  toggle?: boolean;
  danger?: boolean;
  /** The label alone in the middle of the row: a lone action in its own group ("Apagar evento"), as the system's. */
  centered?: boolean;
  /** The label in faint: something listed that won't count. */
  faint?: boolean;
  /**
   * The label in the color of the state it says (a computer's "Online" green, "Paused" amber, "Offline" in the quiet
   * secondary label), as `valueTone` does for a value.
   */
  labelTone?: "ok" | "amber" | "quiet";
  /**
   * A word button at the row's end, before its marks (an agent's "View screen" on a computer's page): the kit's small
   * secondary button, on the label's line, or under the words it would squeeze past two lines (`buttonUnder`, for words
   * asked whole). `said` names it for VoiceOver, which has it as one of the row's actions.
   * `disabled`: the button alone is off, the row stays whole (an app an agent will connect once it is named). `main`:
   * the screen's one next step, in the ink.
   */
  action?: { label: string; said?: string; onPress: () => void; disabled?: boolean; main?: boolean };
  disabled?: boolean;
  onPress?: () => void;
  /** An × at the row's end that takes it off the list; VoiceOver merges it into the row, so it is the row's action too. */
  remove?: { label: string; onPress: () => void };
  /** What a swipe on the row does (`SwipeRow` around it): VoiceOver, which can't swipe it, has it as the row's action. */
  swiped?: { label: string; onPress: () => void };
  /**
   * Buttons at the row's end in place of its value (a cargo's ▲ ▼ while the order changes), each a finger's target;
   * VoiceOver merges them into the row too, as its actions.
   */
  buttons?: readonly RowButton[];
  /**
   * The web's MediaRow: the lead, the label and what ends it on one line, `sub` and `below` under them at the row's
   * full width. For a row whose lead would otherwise sit beside three lines or more, or beside a label that may wrap:
   * the lead stays on the label's middle, never above a one-line label.
   */
  media?: boolean;
  /**
   * A tree of rows (phones under the computer they're plugged into): `host` draws the trunk down from its portrait,
   * `mid` and `end` move in and branch off it (`end` closes the trunk).
   */
  tree?: "host" | "mid" | "end";
  /** A level in a tree of any depth (a folder picker): moved in a step per level, a thin guide line per level. */
  depth?: number;
  onLongPress?: () => void;
  /** What `below` says in words, for VoiceOver, which reads the row as one element. */
  said?: string;
}

export interface RowButton {
  icon: IconName;
  label: string;
  onPress: () => void;
  disabled?: boolean;
}

/** One row of a group: a line icon or a face, the label, its value, a chevron, a check or a switch. */
export function GroupedRow({ hint, status, ...props }: GroupedRowProps) {
  const row = status ? { ...props, sub: status } : props;
  return hint ? <HintedRow {...row} hint={hint} /> : <Row {...row} />;
}

/** A row's line icon, or the one-color logo that stands in its place. */
const iconOf = (icon: IconName, mark: string | null | undefined, color: string) =>
  mark ? (
    <MarkIcon uri={mark} fallback={icon} size={ICON} color={color} />
  ) : (
    <Icon name={icon} size={ICON} color={color} />
  );

/** VoiceOver merges a button inside the row's button into it: the row reads the note out with its label. */
function HintedRow({ hint, ...props }: RowProps & { hint: { name: string; text: string } }) {
  // Follows the label, or shares the controls' line when accessibility text needs the whole width.
  const info = useInfoHint({ ...hint, variant: "body" });
  const sides = useRowSides();
  const { width, fontScale } = useRowType();
  // From where the row's words start, unless they go under what leads it (a media row, the largest letters).
  const under = props.media || iconOverWords(width, fontScale);
  const wide = useContext(WideLead);
  const lead = leads(props) && !under ? (wide ? LEAD : ICON_COLUMN) + LEAD_GAP : 0;
  return (
    <View>
      <Row {...props} said={hint.text} labelAfter={info.button} />
      <View style={[{ paddingLeft: sides + lead, paddingRight: sides }, info.open ? styles.hintOpen : null]}>
        {info.text}
      </View>
    </View>
  );
}

function Row({
  label,
  labelParts,
  labelLines: requestedLabelLines = 2,
  sub,
  subIcon,
  subLines: requestedSubLines,
  subTone = "faint",
  below,
  belowText,
  icon,
  mark,
  logo,
  leading,
  leadingSaid,
  value,
  valueTone,
  valueNote,
  valueLeading,
  wholeValue = false,
  figure = false,
  chevron: opensScreen = false,
  selected,
  menu = false,
  more = false,
  moreRoom = false,
  actions,
  checked,
  many = false,
  toggle,
  danger = false,
  centered = false,
  faint = false,
  labelTone,
  action,
  disabled = false,
  onPress,
  remove,
  swiped,
  buttons,
  media = false,
  tree,
  depth = 0,
  onLongPress,
  said,
  labelAfter,
}: RowProps & { labelAfter?: ReactNode }) {
  const { colors: c } = useTheme();
  const { width, fontScale, fullWidth } = useRowType();
  const layout = listTextLayout(fontScale, requestedLabelLines, requestedSubLines, toggle !== undefined);
  const { labelLines, subLines } = layout;
  const summaryLines = wholeValue ? 0 : layout.summaryLines;
  const valueMeasured = [width, fontScale, label, value].join("\n");
  const [valueWrapped, setValueWrapped] = useState<string | null>(null);
  const dropsUnder = wholeValue || (!valueLeading && !valueNote && !figure);
  const stacked = layout.stacked || (dropsUnder && valueWrapped === valueMeasured);
  // iOS: the row keeps the "…"'s room in its line and the menu is drawn over that room from outside the row's press,
  // where Android's "…" (an icon button of ours, which takes its own touch) stands in the line itself.
  const menuOver = !ANDROID && Boolean(actions?.items.length);
  const rowBox = useRef<ComponentRef<typeof View>>(null);
  const menuRoom = useRef<ComponentRef<typeof View>>(null);
  const [menuAt, setMenuAt] = useState<{ left: number; top: number } | null>(null);
  const placeMenu = () => {
    const box = rowBox.current;
    if (!box) return;
    menuRoom.current?.measureLayout(box, (left, top) =>
      setMenuAt((was) => (was?.left === left && was.top === top ? was : { left, top })),
    );
  };
  const onSheet = useContext(SheetInset) !== null;
  const sides = useRowSides();
  const wideLead = useContext(WideLead);
  // A split's row opens its page beside the list: no chevron, it isn't a screen over this one (ADR 0212).
  const chevron = opensScreen && selected === undefined;
  const quiet = c.muted;
  // Off, the row's marks fade and its words go faint, never fainter: what says why it is off stays readable.
  const dim = disabled ? styles.off : null;
  const underTone = disabled ? "faint" : SMALL_TEXT.tone;
  const tone = disabled
    ? c.faint
    : danger
      ? c.danger
      : faint
        ? c.faint
        : labelTone === "ok"
          ? c.ok
          : labelTone === "amber"
            ? c.amberInk
            : labelTone === "quiet"
              ? quiet
              : c.ink;
  const valueColor =
    valueTone === "ok"
      ? c.ok
      : valueTone === "danger"
        ? c.danger
        : valueTone === "amber"
          ? c.amberInk
          : valueTone === "ink"
            ? c.ink2
            : quiet;
  // At accessibility sizes, stack a setting and its note under the label. Keep short counts at the end.
  const trailing = (valueLeading && !wholeValue) || (figure && inlineFigure(fullWidth, value));
  const summary = stacked && !trailing ? [value, valueNote].filter(Boolean).join(" · ") : "";
  const boxed = many === "box";
  const choice = rowChoice(ANDROID ? "android" : "ios", checked, Boolean(many));
  // A switch answers the finger as it flips, as `Toggle` does: the system's switch feel for where it lands (Android's
  // on or off, iOS's selection tick). An option not yet chosen (`checked` false) ticks as it is chosen on iOS, as the
  // app's pickers do (`PickerSheet`), where Android's lists give a pick none. The chosen one and a plain row give none.
  const press =
    (toggle !== undefined || ((checked === false || checked === "mixed") && !ANDROID)) && onPress
      ? () => {
          if (toggle !== undefined) haptics.toggle(!toggle);
          else haptics.selection();
          onPress();
        }
      : onPress;
  // A line icon or a logo: one column, one size.
  const glyph = boxed ? (
    <View style={styles.box}>
      <CheckboxMark on={checked ?? false} />
    </View>
  ) : (
    (logo ?? (icon ? iconOf(icon, mark, danger ? c.danger : c.ink2) : null))
  );
  // What goes under the label goes under the lead too: the lead, the label and the end share one centred line.
  const flat = media && Boolean(glyph || leading);
  // At the largest letters a switch goes under the words. Where a word would break beside its icon, the icon goes over
  // them, a row's that ends in a mark too: one list reads one way.
  const plain = !tree && !depth && !action && !actions && !buttons && !remove;
  const leadOver =
    plain &&
    iconOverWords(width, fontScale) &&
    (toggle !== undefined ? Boolean(glyph || leading) : (chevron || menu) && Boolean(glyph));
  const switchUnder = plain && fullWidth && toggle !== undefined && !leadOver;
  const separate = leadOver || switchUnder;
  const hasUnder = Boolean(summary || sub || below || belowText);
  // How many lines the label, the value under it and the small line took as laid out: one each until their text says
  // otherwise.
  const [laid, setLaid] = useState({ label: 1, sub: 1 });
  const measured = [width, fontScale, label, sub, action?.label].join("\n");
  const [squeezed, setSqueezed] = useState<string | null>(null);
  const actionUnder = action !== undefined && squeezed === measured;
  const lineCounts = useRef({ label: 1, sub: 1 });
  const linesOf = (part: "label" | "sub") => (e: TextLayoutEvent) => {
    const n = Math.max(1, e.nativeEvent.lines.length);
    setLaid((was) => (was[part] === n ? was : { ...was, [part]: n }));
    // A media row's small line has the row's width already: only its label stands beside the button.
    lineCounts.current[part] = flat && part === "sub" ? 1 : n;
    if (part === "label" && value && dropsUnder && !stacked)
      setValueWrapped((was) => valueUnder(was, valueMeasured, n));
    if (action) setSqueezed((was) => buttonUnder(was, measured, lineCounts.current));
  };
  // Where a wrapped label's last line ends, for the ⓘ after it (`labelAfter`): beside the first line it stood far from
  // the words that end the label, as if it were the switch's.
  const [tail, setTail] = useState<{ x: number; y: number } | null>(null);
  const tailOf = (e: TextLayoutEvent) => {
    const { lines } = e.nativeEvent;
    const last = lines.length > 1 ? lines[lines.length - 1] : undefined;
    const next = last ? { x: last.x + last.width, y: last.y } : null;
    setTail((was) => (was?.x === next?.x && was?.y === next?.y ? was : next));
    if (labelLines !== 1) linesOf("label")(e);
  };
  // Past two lines of text, or with more under them (`below`, a button that went under): the row is tall, its label
  // starting where a one-line row's does, and what leads and ends it on the label's first line. Up to two (a label and
  // its small line, or a label that wraps once) everything is centred on the row: on the label's first line the icon
  // stood above the words and the small line read as hanging under it.
  const wraps = laid.label + (sub ? laid.sub : 0) + (summary ? 1 : 0) > 2;
  const tall =
    !flat && (Boolean(below) || Boolean(belowText) || actionUnder || ((labelLines !== 1 || subLines !== 1) && wraps));
  // A media row's head (its lead, its label and its end) with a label that wraps: on the label's first line.
  const headFirst = flat && laid.label > 1;
  const line = alignToLabel(tall || headFirst, separate) ? textLineOf("body", fontScale) : null;
  const leadLine = alignToLabel(tall || headFirst, leadOver) ? textLineOf("body", fontScale) : null;
  const onLine = (size: number) => (line ? [leadBox(line, size), styles.onLine] : null);
  // The switch is taller than the label's line: its middle on the line's, overhanging it into the row's padding, so it
  // sits level with a one-line label and the row stays a one-line row's height (from the line's top it hung 3 points
  // low and made the row 6 taller).
  const switchOnLine = line
    ? { marginTop: line.middle - SWITCH_H / 2, marginBottom: line.height - line.middle - SWITCH_H / 2 }
    : null;
  // Words that may wrap: the icon stays centred on the label's first line, as on a one-line row, and takes no more
  // than that line's height.
  const iconOnLine = leadLine
    ? { marginTop: leadLine.middle - ICON / 2, marginBottom: leadLine.height - leadLine.middle - ICON / 2 }
    : null;
  // The ×'s and the row buttons' finger circles likewise: the glyph in each circle's middle, so on the label's line with
  // the row's own marks (from the line's top the circles left the × 4 points over the label and a button 3 under it).
  const buttonOnLine = line
    ? { marginTop: line.middle - TOUCH / 2, marginBottom: line.height - line.middle - TOUCH / 2 }
    : null;
  // Where the label's first line reads from the row's top, for a handle a list draws beside the row (`RowFirstLine`):
  // while the row stands what ends it on that line, or null.
  const tellLine = useContext(RowFirstLine);
  const tallPad = onSheet ? SHEET_ROW.tallPadY : GROUPED_ROW.tallPadY;
  const lineMiddle =
    tellLine && (tall || headFirst || switchUnder)
      ? (tall && !switchUnder ? tallPad : GROUPED_ROW.padY) + textLineOf("body", fontScale).middle
      : null;
  useLayoutEffect(() => {
    tellLine?.(lineMiddle);
  }, [tellLine, lineMiddle]);
  const startsAs = useContext(StartsAs);
  const led = Boolean(glyph || leading);
  const faced = Boolean(leading);
  const nest = nests({ tree, depth });
  useLayoutEffect(() => {
    if (!startsAs) return;
    const { taken, tell } = startsAs;
    if ((led && !taken.leads) || (faced && !taken.wide) || nest > taken.nest) tell({ leads: led, wide: faced, nest });
  }, [startsAs, led, faced, nest]);
  // A pressed row button: the sunken fill on iOS; Android's press is its ripple.
  const pressedFill = ANDROID ? null : { backgroundColor: c.sunken };
  // A level's guide runs down the middle of its row's lead.
  const guideX = sides + (leading || wideLead ? LEAD : ICON_COLUMN) / 2;
  const lead = (
    <>
      {/* A lone action's words stand alone in the middle of its row: no icon beside them. */}
      {glyph && !centered ? <View style={[wideLead ? styles.lead : styles.icon, iconOnLine, dim]}>{glyph}</View> : null}
      {leading ? <View style={[styles.lead, dim]}>{leading}</View> : null}
    </>
  );
  // An address alone beside a button took its last letters to a second line ("marina@exampl" over "e.com").
  const wordsOf = (text: string) => (isEmail(label) ? breaksAfterAt(text) : text);
  const words = wordsOf(label);
  const labelText = (
    <>
      {labelAfter && !separate ? (
        <View style={styles.labelLine}>
          <Text
            variant="body"
            numberOfLines={labelLines}
            onTextLayout={tailOf}
            style={[styles.shrink, { color: tone }]}
          >
            {labelParts
              ? labelParts.map((part, i) =>
                  part.mark ? (
                    // biome-ignore lint/suspicious/noArrayIndexKey: segments of one fixed text
                    <Text key={i} variant="body" style={[{ color: tone }, styles.marked]}>
                      {wordsOf(part.text)}
                    </Text>
                  ) : (
                    wordsOf(part.text)
                  ),
                )
              : words}
            {LABEL_SLACK}
          </Text>
          {/* Wrapped: its room stays in the line, so the words keep their breaks, and the ⓘ follows the last word as
              far as on one line (`LABEL_SLACK`). */}
          {tail ? <View style={styles.tailRoom} /> : null}
          {tail ? (
            <View style={[styles.tail, { left: tail.x + LABEL_GAP, top: tail.y }]}>{labelAfter}</View>
          ) : (
            labelAfter
          )}
        </View>
      ) : (
        <Text
          variant="body"
          numberOfLines={labelLines}
          {...(labelLines !== 1 ? { onTextLayout: linesOf("label") } : {})}
          style={[{ color: tone }, centered ? styles.centered : null]}
        >
          {labelParts
            ? labelParts.map((part, i) =>
                part.mark ? (
                  // biome-ignore lint/suspicious/noArrayIndexKey: segments of one fixed text
                  <Text key={i} variant="body" style={[{ color: tone }, styles.marked]}>
                    {wordsOf(part.text)}
                  </Text>
                ) : (
                  wordsOf(part.text)
                ),
              )
            : words}
        </Text>
      )}
    </>
  );
  const summaryText = summary ? (
    // A long value (a person's whole name) wraps onto a second line rather than being cut.
    <Text variant={SMALL_TEXT.variant} numberOfLines={summaryLines} style={{ color: disabled ? c.faint : valueColor }}>
      {isEmail(summary) ? breaksAfterAt(summary) : summary}
    </Text>
  ) : null;
  const lines = (
    <>
      {summaryText && wholeValue && valueLeading ? (
        // Its picture on the name's first line, the name's lines in a column of their own.
        <View style={styles.wholeValue}>
          <View style={[{ height: 2 * textLineOf(SMALL_TEXT.variant, fontScale).middle }, styles.onLine, dim]}>
            {valueLeading}
          </View>
          <View style={styles.shrink}>{summaryText}</View>
        </View>
      ) : (
        summaryText
      )}
      {sub ? (
        <Text
          variant={SMALL_TEXT.variant}
          tone={underTone}
          numberOfLines={subLines}
          {...(subLines !== 1 ? { onTextLayout: linesOf("sub") } : {})}
          style={!disabled && subTone === "amber" ? { color: c.amberInk } : null}
        >
          {subIcon ? (
            <InlineIcon
              name={subIcon}
              variant={SMALL_TEXT.variant}
              color={!disabled && subTone === "amber" ? c.amberInk : c[underTone]}
            />
          ) : null}
          {sub}
        </Text>
      ) : null}
    </>
  );
  const beneath = (
    <>
      {below}
      {belowText ? (
        <Text variant={SMALL_TEXT.variant} tone={underTone} numberOfLines={subLines === 0 ? 0 : summaryLines}>
          {belowText}
        </Text>
      ) : null}
    </>
  );
  const under = (
    <>
      {lines}
      {beneath}
    </>
  );
  // Beside the words the small button's middle is on the label's line, as the switch's: it overhangs the line into the
  // row's padding.
  const button = action ? (
    <View
      style={
        actionUnder
          ? styles.buttonUnder
          : line
            ? {
                marginTop: line.middle - BUTTON_SIZES.sm.height / 2,
                marginBottom: line.height - line.middle - BUTTON_SIZES.sm.height / 2,
              }
            : null
      }
      importantForAccessibility="no-hide-descendants"
      accessibilityElementsHidden
    >
      <Button
        variant={action.main ? "primary" : "secondary"}
        size="sm"
        label={action.label}
        onPress={action.onPress}
        disabled={disabled || Boolean(action.disabled)}
      />
    </View>
  ) : null;
  const endLines = dropsUnder
    ? {
        numberOfLines: 0,
        onTextLayout: (e: TextLayoutEvent) => {
          const n = e.nativeEvent.lines.length;
          setValueWrapped((was) => valueUnder(was, valueMeasured, n));
        },
      }
    : { numberOfLines: 1 };
  const end = (
    <>
      {summary ? null : valueLeading || valueNote ? (
        <View
          style={[
            styles.value,
            styles.valued,
            valueNote ? styles.noted : null,
            line ? { minHeight: line.height } : null,
          ]}
        >
          {valueLeading}
          {value ? (
            <Text variant="subhead" {...endLines} style={[styles.shrink, { color: valueColor }]}>
              {value}
              {VALUE_SLACK}
            </Text>
          ) : null}
          {valueNote ? (
            <Text variant="footnote" numberOfLines={1} style={{ color: quiet }}>
              {valueNote}
            </Text>
          ) : null}
        </View>
      ) : value ? (
        <View style={[styles.value, line ? { minHeight: line.height, justifyContent: "center" } : null]}>
          <Text variant="subhead" {...endLines} style={[styles.shrink, { color: valueColor }]}>
            {value}
            {VALUE_SLACK}
          </Text>
        </View>
      ) : null}
      {actionUnder ? null : button}
      {menu ? (
        <View style={[onLine(ROW_MARK.menu), dim]}>
          <MenuMark />
        </View>
      ) : null}
      {checked && !boxed ? (
        <View style={[onLine(ROW_MARK.check), dim]}>{checked === "mixed" ? <SomeMark /> : <CheckMark />}</View>
      ) : null}
      {toggle !== undefined ? (
        <View style={[switchOnLine, dim]}>
          <ToggleSwitch value={toggle} />
        </View>
      ) : null}
      {remove ? (
        // A finger's target around the glyph, lit under the finger as the row's other buttons are (Android: Material's
        // ripple around it); it takes the glyph's place in the row (the circle reaches into the row's padding), so the
        // row keeps its height.
        <Pressable
          onPress={remove.onPress}
          disabled={disabled}
          unstable_pressDelay={PRESS_DELAY}
          android_ripple={rippleOf(c.ripple, ICON_RIPPLE)}
          accessibilityRole="button"
          accessibilityLabel={remove.label}
          style={({ pressed }) => [styles.button, styles.remove, buttonOnLine, pressed ? pressedFill : null]}
        >
          <View style={dim}>
            <Icon name="x" size={REMOVE_GLYPH} color={c.muted} />
          </View>
        </Pressable>
      ) : null}
      {buttons?.length ? (
        <View style={[styles.buttons, buttonOnLine]}>
          {buttons.map((b) => (
            <Pressable
              key={b.label}
              onPress={b.onPress}
              disabled={disabled || b.disabled}
              unstable_pressDelay={PRESS_DELAY}
              android_ripple={rippleOf(c.ripple, ICON_RIPPLE)}
              accessibilityRole="button"
              accessibilityLabel={b.label}
              accessibilityState={{ disabled: disabled || Boolean(b.disabled) }}
              style={({ pressed }) => [
                styles.button,
                disabled || b.disabled ? styles.buttonOff : pressed ? pressedFill : null,
              ]}
            >
              <Icon name={b.icon} size={BUTTON_GLYPH} color={c.ink2} />
            </Pressable>
          ))}
        </View>
      ) : null}
      {actions?.items.length ? (
        menuOver ? (
          // Only the "…"'s room: the menu is drawn over it from outside the row (below).
          <View ref={menuRoom} onLayout={placeMenu} style={[styles.menu, buttonOnLine, ROW_MENU_ROOM]} />
        ) : (
          // The menu's own touch: its icon button takes the finger, so a tap on the "…" never presses the row as
          // well; as the finger lands, what an action will need starts to load (`onOpen`). A row that is off takes no
          // touch there.
          <View
            style={[styles.menu, buttonOnLine, dim]}
            pointerEvents={disabled ? "none" : "auto"}
            onStartShouldSetResponder={() => true}
            {...(actions.onOpen ? { onTouchStart: actions.onOpen } : {})}
          >
            <RowMenu label={actions.label} items={actions.items} {...(actions.title ? { title: actions.title } : {})} />
          </View>
        )
      ) : null}
      {/* After the row's own buttons: the mark says what a tap on the rest of the row opens. */}
      {chevron ? (
        <View style={[onLine(ROW_MARK.disclosure), dim]}>
          <Disclosure />
        </View>
      ) : null}
      {more ? (
        <View style={[onLine(MORE_GLYPH), dim]}>
          <Icon name="more" size={MORE_GLYPH} color={quiet} />
        </View>
      ) : moreRoom ? (
        <View style={[onLine(MORE_GLYPH), styles.moreRoom]} />
      ) : null}
    </>
  );
  // VoiceOver reads the row as one: its ×, its buttons and its menu's actions are its actions (none while it is off,
  // as none of them takes a touch then).
  const a11y = disabled
    ? []
    : [
        ...(remove ? [{ name: "delete", label: remove.label, run: remove.onPress }] : []),
        ...(swiped ? [{ name: "swiped", label: swiped.label, run: swiped.onPress }] : []),
        ...(action && !action.disabled
          ? [{ name: "action", label: action.said ?? action.label, run: action.onPress }]
          : []),
        ...(buttons ?? []).filter((b) => !b.disabled).map((b) => ({ name: b.label, label: b.label, run: b.onPress })),
        ...(actions?.items ?? []).map((a) => ({ name: a.label, label: a.label, run: a.onPress })),
      ];
  const row = (
    <RowPressable
      onPress={press}
      {...(onLongPress ? { onLongPress } : {})}
      android_ripple={rippleOf(c.ripple)}
      // iOS: a row that opens a screen stays lit until that screen covers it; a switch's row answers with its switch,
      // and a row a tap does nothing on (one's own, among people) doesn't light as if it did.
      // Android: every row ripples under the finger, a switch's too (the whole row toggles), and none stays lit.
      hold={chevron}
      light={ANDROID || (toggle === undefined && press !== undefined)}
      {...(onSheet ? { lit: LIT } : {})}
      // A row of buttons stays enabled with nothing to press itself: VoiceOver still offers its actions.
      disabled={disabled || (!onPress && !a11y.length)}
      accessibilityRole={toggle !== undefined ? "switch" : (choice?.role ?? "button")}
      // The row is one element to VoiceOver: its own label stands for every word inside, its small line too.
      accessibilityLabel={[leadingSaid, label, sub, belowText, said, value, valueNote].filter(Boolean).join(", ")}
      {...(a11y.length
        ? {
            accessibilityActions: a11y.map(({ name, label }) => ({ name, label })),
            onAccessibilityAction: (e: AccessibilityActionEvent) =>
              a11y.find((a) => a.name === e.nativeEvent.actionName)?.run(),
          }
        : {})}
      accessibilityState={{
        disabled,
        ...(choice?.state ?? (selected !== undefined ? { selected } : {})),
        ...(toggle !== undefined ? { checked: toggle } : {}),
      }}
      style={[
        styles.row,
        onSheet ? styles.sheetRow : null,
        { paddingHorizontal: sides },
        flat || separate ? styles.media : tall ? [styles.tall, { paddingVertical: tallPad }] : null,
        tree === "mid" || tree === "end" ? styles.nested : null,
        depth > 0 ? { paddingLeft: sides + depth * NEST } : null,
        // The open page's row: the ink faint over it.
        selected ? { backgroundColor: withAlpha(c.ink, SELECTED_TINT) } : null,
      ]}
    >
      {tree ? <TreeLines tree={tree} color={c.line2} /> : null}
      {Array.from({ length: depth }, (_, i) => (
        <View
          // biome-ignore lint/suspicious/noArrayIndexKey: one guide per level, never reordered
          key={i}
          pointerEvents="none"
          style={[styles.guide, { left: guideX + i * NEST, backgroundColor: c.line2 }]}
        />
      ))}
      {leadOver ? (
        <>
          <View style={styles.mediaHead}>
            {lead}
            <View style={styles.grow} />
            {labelAfter}
            {end}
          </View>
          {labelText}
          {under}
        </>
      ) : separate ? (
        <>
          <View style={[styles.mediaHead, leadLine ? styles.firstLine : null]}>
            {lead}
            <View style={styles.grow}>
              {labelText}
              {flat ? null : under}
            </View>
          </View>
          {flat ? under : null}
          <View style={styles.separateEnd}>
            {labelAfter}
            {end}
          </View>
        </>
      ) : flat ? (
        <>
          <View style={[styles.mediaHead, headFirst ? styles.firstLine : null]}>
            {lead}
            <View style={styles.grow}>{labelText}</View>
            {end}
          </View>
          {hasUnder ? <View>{under}</View> : null}
          {actionUnder ? button : null}
        </>
      ) : action && (below || belowText || actionUnder) ? (
        <>
          {lead}
          <View style={styles.grow}>
            <View style={[styles.buttonHead, tall ? styles.firstLine : null]}>
              <View style={styles.grow}>
                {labelText}
                {lines}
              </View>
              {end}
            </View>
            {beneath}
            {actionUnder ? button : null}
          </View>
        </>
      ) : (
        <>
          {lead}
          <View style={styles.grow}>
            {labelText}
            {under}
          </View>
          {end}
        </>
      )}
    </RowPressable>
  );
  if (!menuOver || !actions) return row;
  // iOS: the system's menu is a SwiftUI view, and inside the row's press a tap on the "…" also pressed the row (a
  // person's conversation opened under the menu). Over the row, a sibling of its press, the touch is the menu's alone:
  // nothing it lands on is inside the row. It stands where the row keeps its room (measured once laid out, hidden until
  // then); VoiceOver has its actions as the row's own, so the "…" is not a second element to it. As the finger lands,
  // what an action will need starts to load (`onOpen`); a row that is off takes no touch there.
  return (
    <View ref={rowBox} onLayout={placeMenu}>
      {row}
      <View
        style={[styles.menuOver, menuAt ?? styles.menuUnplaced, dim]}
        pointerEvents={disabled || !menuAt ? "none" : "auto"}
        onStartShouldSetResponder={() => true}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        {...(actions.onOpen ? { onTouchStart: actions.onOpen } : {})}
      >
        <RowMenu label={actions.label} items={actions.items} {...(actions.title ? { title: actions.title } : {})} />
      </View>
    </View>
  );
}

/** The trunk and the branch beside a nested row: hairlines in the list's divider color. */
function TreeLines({ tree, color }: { tree: NonNullable<RowProps["tree"]>; color: string }) {
  if (tree === "host") return <View pointerEvents="none" style={[styles.trunkHost, { backgroundColor: color }]} />;
  return (
    <>
      {tree === "mid" ? <View pointerEvents="none" style={[styles.trunk, { backgroundColor: color }]} /> : null}
      <View pointerEvents="none" style={[styles.branch, { borderColor: color }]} />
    </>
  );
}

interface GroupedFieldProps {
  label: string;
  /** An ⓘ right after the label, with the field's explanation. */
  hint?: { name: string; text: string };
  children: ReactNode;
  onPress?: () => void;
  /**
   * The label and its ⓘ on a line of their own, the value under them at the row's whole width (a form whose values
   * are lists of tokens, as the web's forms put labels over their fields).
   */
  stacked?: boolean;
  /** Under its label, the value brings the room between them and down to the row's foot: an input, to take the finger. */
  fills?: boolean;
}

/** Whether a field's value goes under its label: asked for, a label too wide for its column, or large letters. */
const useStacks = (label: string, asked: boolean) =>
  listTextLayout(useFontScale()).stacked || asked || !fieldWordFits(label);

/**
 * A labeled field row ("Nome", "Seu @"): the label in a fixed column, the value or an input after it;
 * with `onPress`, the whole row opens a screen (a chevron on the right).
 */
export function GroupedField({ label, hint, children, onPress, stacked = false, fills }: GroupedFieldProps) {
  const room = [styles.field, { paddingHorizontal: useRowSides() }];
  if (useStacks(label, stacked))
    return (
      <StackedField
        label={label}
        {...(hint ? { hint } : {})}
        {...(onPress ? { onPress } : {})}
        {...(fills ? { fills } : {})}
      >
        {children}
      </StackedField>
    );
  if (hint)
    return (
      <HintedField label={label} hint={hint} onPress={onPress}>
        {children}
      </HintedField>
    );
  const body = (
    <>
      <Text variant="callout" tone="muted" style={styles.key}>
        {label}
      </Text>
      <View style={styles.grow}>{children}</View>
      {onPress ? <Disclosure /> : null}
    </>
  );
  if (!onPress) return <View style={room}>{body}</View>;
  return (
    <RowPressable onPress={onPress} hold accessibilityRole="button" accessibilityLabel={label} style={room}>
      {body}
    </RowPressable>
  );
}

/**
 * A field whose label has an ⓘ, at the row's end (after the value, before the chevron). With `onPress` the row's button lies under the label and the value rather than
 * around them: inside another button the ⓘ would be part of it to VoiceOver, never a button of its own.
 */
function HintedField({ label, hint, children, onPress }: GroupedFieldProps & { hint: { name: string; text: string } }) {
  const info = useInfoHint({ ...hint, variant: "callout" });
  const passive = onPress ? "none" : "auto";
  const sides = useRowSides();
  return (
    <View>
      <View style={[styles.field, { paddingHorizontal: sides }]}>
        {onPress ? (
          <RowPressable
            onPress={onPress}
            hold
            accessibilityRole="button"
            accessibilityLabel={label}
            style={StyleSheet.absoluteFill}
          />
        ) : null}
        {/* The label has its whole column, as a field's with no ⓘ: sharing it with the ⓘ broke a two-word label in
            two lines. The ⓘ goes after the value, before the chevron. */}
        <View
          pointerEvents={passive}
          style={styles.key}
          accessibilityElementsHidden={Boolean(onPress)}
          importantForAccessibility={onPress ? "no-hide-descendants" : "auto"}
        >
          <Text variant="callout" tone="muted">
            {label}
          </Text>
        </View>
        <View style={styles.grow} pointerEvents={passive}>
          {children}
        </View>
        {info.button}
        {onPress ? (
          <View pointerEvents="none">
            <Disclosure />
          </View>
        ) : null}
      </View>
      <View style={[{ paddingHorizontal: sides }, info.open ? styles.hintOpen : null]}>{info.text}</View>
    </View>
  );
}

/**
 * `GroupedField stacked`: the label (and its ⓘ, on the label's line) over the value, the value at the row's whole
 * width; with `onPress` the row's button lies under them, as `HintedField`'s, and a chevron ends the row.
 */
function StackedField({ label, hint, children, onPress, fills = false }: Omit<GroupedFieldProps, "stacked">) {
  const { colors: c } = useTheme();
  const info = useInfoHint({ name: hint?.name ?? "", text: hint?.text ?? "", variant: "footnote" });
  const sides = useRowSides();
  const passive = onPress ? "none" : "auto";
  return (
    <View>
      <View style={[styles.stack, fills && styles.stackFilled, { paddingHorizontal: sides }]}>
        {onPress ? (
          <RowPressable
            onPress={onPress}
            android_ripple={rippleOf(c.ripple)}
            hold
            accessibilityRole="button"
            accessibilityLabel={label}
            style={StyleSheet.absoluteFill}
          />
        ) : null}
        <View style={styles.grow} pointerEvents="box-none">
          <View style={styles.keyLine} pointerEvents="box-none">
            <View
              pointerEvents={passive}
              style={styles.shrink}
              accessibilityElementsHidden={Boolean(onPress)}
              importantForAccessibility={onPress ? "no-hide-descendants" : "auto"}
            >
              <Text variant="footnote">{label}</Text>
            </View>
            {hint ? info.button : null}
          </View>
          <View style={fills ? null : styles.stackValue} pointerEvents={passive}>
            {children}
          </View>
        </View>
        {onPress ? (
          <View pointerEvents="none">
            <Disclosure />
          </View>
        ) : null}
      </View>
      {hint ? (
        <View style={[{ paddingHorizontal: sides }, info.open ? styles.hintOpen : null]}>{info.text}</View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  off: { opacity: 0.4 },
  box: { height: ICON, justifyContent: "center" },
  marked: { fontWeight: "600" },
  list: { borderRadius: SOFT_RADIUS, borderCurve: "continuous", overflow: "hidden" },
  piece: { overflow: "hidden", borderCurve: "continuous" },
  pieceFirst: { borderTopLeftRadius: SOFT_RADIUS, borderTopRightRadius: SOFT_RADIUS },
  pieceLast: { borderBottomLeftRadius: SOFT_RADIUS, borderBottomRightRadius: SOFT_RADIUS },
  divider: { height: StyleSheet.hairlineWidth },
  // Over its list as far as a page's groups stand apart.
  header: { paddingTop: SPACE[6] + SPACE[1], paddingBottom: SPACE[2] },
  // On a sheet the body's own gap (`SHEET_GAP`) is part of the same room, over the name and under it.
  sheetHeader: { paddingTop: SPACE[4], paddingBottom: SPACE[1] },
  headerPress: { alignSelf: "flex-start", flexShrink: 1, minWidth: 0 },
  headerLine: { flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: 8 },
  headerWords: { flexDirection: "row", alignItems: "flex-start", gap: 6 },
  headerRow: { flexDirection: "row", alignItems: "flex-end", justifyContent: "space-between" },
  headerAside: { paddingBottom: SPACE[2] },
  asideLine: { justifyContent: "center" },
  note: { fontWeight: weights.regular },
  sheetAside: { paddingBottom: SPACE[1] },
  footer: { paddingTop: SPACE[2] },
  sheetFooter: { paddingTop: SPACE[1] },
  under: { paddingTop: SPACE[2], paddingHorizontal: SPACE[1] },
  // The body's own margin is the footer's line there.
  sheetUnder: { paddingTop: SPACE[1], paddingHorizontal: 0 },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: LEAD_GAP,
    minHeight: GROUPED_ROW.minHeight,
    paddingVertical: GROUPED_ROW.padY,
  },
  sheetRow: { minHeight: SHEET_ROW.minHeight },
  nested: { paddingLeft: GROUPED_ROW.padX + NEST },
  // A tree level's guide: under the middle of the parent's lead, the row's whole height, so levels read as lines.
  guide: { position: "absolute", top: 0, bottom: 0, width: 1 },
  // From just under the drawing (a laptop's base, a tower's foot), not the bottom of its 48-point box.
  trunkHost: { position: "absolute", left: TREE_X, top: TREE_TOP + 45, bottom: 0, width: 1 },
  trunk: { position: "absolute", left: TREE_X, top: TREE_ELBOW - TREE_CURVE, bottom: 0, width: 1 },
  branch: {
    position: "absolute",
    left: TREE_X,
    top: 0,
    width: 8,
    height: TREE_ELBOW,
    borderLeftWidth: 1,
    borderBottomWidth: 1,
    borderBottomLeftRadius: TREE_CURVE,
  },
  // Wrapping text starts where a one-line row's label does, not 8 from the top.
  tall: { alignItems: "flex-start" },
  // A media row's head whose label wraps: what leads and ends it on the label's first line (`line`).
  firstLine: { alignItems: "flex-start" },
  media: { flexDirection: "column", alignItems: "stretch", gap: MEDIA_ROW.under },
  mediaHead: { flexDirection: "row", alignItems: "center", gap: 12 },
  // The label's lines and the button beside them, over what runs on under both (`below`, `belowText`).
  buttonHead: { flexDirection: "row", alignItems: "center", gap: 12 },
  buttonUnder: { marginTop: 8 },
  separateEnd: { flexDirection: "row", alignItems: "center", justifyContent: "flex-end", gap: 16, paddingTop: 8 },
  // A control taller than the label's line (the 28-point switch) is centred on it rather than pushed below it.
  onLine: { justifyContent: "center" },
  lead: { width: LEAD, alignItems: "center", justifyContent: "center" },
  icon: { width: ICON_COLUMN, alignItems: "center", justifyContent: "center" },
  grow: { flex: 1, minWidth: 0 },
  labelLine: { flexDirection: "row", alignItems: "flex-start", gap: LABEL_GAP },
  tailRoom: { width: INFO_GLYPH },
  tail: { position: "absolute" },
  value: { flexShrink: 1, maxWidth: "50%" },
  valued: { flexDirection: "row", alignItems: "center", gap: 6 },
  // A whole value under its label: its picture, then its words.
  wholeValue: { flexDirection: "row", alignItems: "flex-start", gap: 8 },
  // A note that doesn't fit beside its value goes under it, so the value isn't cut for it.
  noted: { flexWrap: "wrap", justifyContent: "flex-end" },
  field: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    minHeight: GROUPED_ROW.minHeight,
  },
  headed: { flex: 1, minWidth: 0, alignSelf: "stretch", paddingVertical: 8 },
  // `fieldWordFits` counts on this width.
  key: { width: 96 },
  keyLine: { flexDirection: "row", alignItems: "flex-start", gap: 4 },
  // A stacked field: its label's line, the value 4 under it, the row's own 10 above and below.
  stack: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    minHeight: GROUPED_ROW.minHeight,
    paddingVertical: GROUPED_ROW.padY,
  },
  stackValue: { marginTop: 4 },
  // An input under its label: the same room, its own, so the finger may land anywhere from the label to the row's foot.
  stackFilled: { paddingBottom: 0 },
  underLabel: { paddingTop: 4, paddingBottom: GROUPED_ROW.padY },
  shrink: { flexShrink: 1, minWidth: 0 },
  centered: { textAlign: "center" },
  // The row's own 16 at the end stays: a button's 44 overhangs its glyph by 13 on each side, 2 apart. Into the row's
  // padding it takes 7 above and below, so on the line it is a 30-point mark's height and showing it moves no row.
  buttons: { flexDirection: "row", gap: 2, marginVertical: -GROUPED_ROW.padY + 3, marginRight: -13 },
  // The "…" button's 44 target: into the row's padding as a row button's is, so showing it moves no row.
  menu: { marginVertical: -GROUPED_ROW.padY + 3 },
  // iOS: the "…" over its room in the row (`menuAt`), out of sight until the row is laid out.
  menuOver: { position: "absolute" },
  menuUnplaced: { left: 0, top: 0, opacity: 0 },
  // The three dots' box with nothing in it (`moreRoom`).
  moreRoom: { width: MORE_GLYPH, height: MORE_GLYPH },
  button: { width: TOUCH, height: TOUCH, borderRadius: TOUCH / 2, alignItems: "center", justifyContent: "center" },
  // The circle around the ×'s glyph overhangs it on each side: pulled back by as much above, below and at the end
  // (into the row's padding) and by the row's gap before it, the glyph stays where a row's mark does and the row stays
  // as tall as a glyph makes it.
  remove: { margin: -(TOUCH - REMOVE_GLYPH) / 2, marginLeft: -12 },
  buttonOff: { opacity: 0.3 },
  hintOpen: { paddingBottom: 12 },
});

/**
 * A labeled editable value in a grouped form. Longer values have the full row below their label: several lines, and an
 * address, which is read from its start and doesn't fit beside one (Android shows the end of what doesn't).
 */
export function GroupedTextField({
  label,
  stacked,
  hint,
  headed = false,
  end,
  ref,
  style,
  ...props
}: Omit<TextInputProps, "ref"> & {
  label: string;
  stacked?: boolean;
  /** An ⓘ beside the label. */
  hint?: { name: string; text: string };
  /** The group's header already names the field: the words take the whole row and `label` is only spoken. */
  headed?: boolean;
  /** At the row's end, with `headed` (a Paste button). */
  end?: ReactNode;
  ref?: Ref<TextInputInstance | null>;
}) {
  const { colors } = useTheme();
  const text = useFieldText("callout");
  const sides = useRowSides();
  const under = useStacks(label, stacked ?? (!!props.multiline || props.keyboardType === "url"));
  const input = (
    <TextInput
      ref={ref}
      accessibilityLabel={label}
      placeholderTextColor={colors.faint}
      {...props}
      style={[text, { color: colors.ink }, headed ? styles.headed : under && styles.underLabel, style]}
    />
  );
  if (headed)
    return (
      <View style={[styles.field, { paddingHorizontal: sides }]}>
        {input}
        {end}
      </View>
    );
  return (
    <GroupedField label={label} stacked={under} fills={under} {...(hint ? { hint } : {})}>
      {input}
    </GroupedField>
  );
}
