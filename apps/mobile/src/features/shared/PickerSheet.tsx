import { markTerms } from "@agenteschat/client/lib/search-filters";
import { ImageFormat } from "@shopify/react-native-skia";
import { Fragment, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Platform, StyleSheet, View } from "react-native";
import {
  closeFingerMenu,
  createTray,
  FingerMenuHost,
  type FingerMenuRow,
  forgetTouch,
  GROUPED_ROW,
  GroupedHeader,
  GroupedList,
  GroupedRow,
  haptics,
  Icon,
  type IconName,
  openFingerMenu,
  SearchField,
  SHEET_GAP,
  Sheet,
  SheetTitle,
  Text,
  type Touch,
  type Tray,
  takeTouch,
  trayInFront,
  useSheetWay,
  useTheme,
} from "@/ui";
import { useRowDirectory } from "../chat/row-data";
import { faceKey, stillFace } from "../live-activity/faces";
import { AgentFace, Face } from "./Face";
import { useColors } from "./hooks";
import { agentLook } from "./logic";
import { ActionList, useLatest } from "./parts";
import { menuOf } from "./picker-menu";
import { groupsMatching, pickedFirst, sectionsOf, startOf } from "./picker-sections";
import { setSheetUp } from "./sheet-up";
import { useSteadyHeight } from "./steady";

/**
 * What leads an option: a person's photo (or initial), an agent's living face, a line icon, a service's or a maker's
 * logo in the icon's place, a mark of the caller's own (a widget kind's glyph), or nothing.
 */
export type PickLeading =
  | { kind: "person"; userId: string }
  | { kind: "agent"; agentId: string }
  | { kind: "icon"; name: IconName }
  | { kind: "logo"; logo: ReactNode }
  | { kind: "node"; node: ReactNode };

export interface PickOption {
  key: string;
  label: string;
  /** A quieter line under it: a person's or an agent's role, a computer's state ("Desligado"). */
  sub?: string | undefined;
  /** Lines `sub` may take when it is a sentence that must be read whole (0: as many as it takes); one when left out. */
  subLines?: number | undefined;
  /** The same for the label: a name told from the next one by its end (an AI account's). */
  labelLines?: number | undefined;
  leading?: PickLeading | undefined;
  /** Red, for the action menus that come here ("Apagar conta"). */
  destructive?: boolean | undefined;
  /** Its level in a tree (a folder picker): a guide line per level. Flat while the person searches. */
  depth?: number | undefined;
  /** The header of the group it opens and the ones after it share (an AI account's "Suas", "Do time"), or "" for none. */
  section?: string | undefined;
  /** Listed but not pickable (an account it can't think with): faint, its `sub` saying why. */
  disabled?: boolean | undefined;
  /** A short fact on the right, faint ("88%"). */
  value?: string | undefined;
  /** More words the search finds it by, never shown (an account's maker: "Claude"). */
  keywords?: string | undefined;
}

export interface PickAsk {
  title: string;
  /** One quiet line under the title, when the choice needs saying what it changes. */
  note?: string | undefined;
  options: readonly PickOption[];
  /** The one in use: checked. */
  value?: string | null | undefined;
  /** A search field over the list; on its own from `SEARCH_FROM` options. */
  search?: boolean | undefined;
  /** What is said in the list's place while there is nothing to pick. */
  none?: string | undefined;
  /** A switch under the options that changes what a pick does ("Para todos os agentes do workspace"), off at first. */
  toggle?: { label: string; onChange: (on: boolean) => void } | undefined;
  /** The one in use lit and in semibold instead of a check (the AI choice's selects: no column of checks). */
  lit?: boolean | undefined;
  /** The title asks something of its own, more than the name of what was pressed: a sheet, never a menu, which has none. */
  question?: boolean | undefined;
  /** The options are things to do, which may open something of their own: a sheet's pick is told once that is gone. */
  acts?: boolean | undefined;
  /** What one picks from isn't a list (a month's days): drawn by the caller, its head too, with no `options`. */
  draw?: ((pick: (key: string) => void) => ReactNode) | undefined;
}

export interface SeveralAsk extends Pick<PickAsk, "title" | "note" | "options" | "search" | "none"> {
  /** The ones picked as it opens. */
  values: readonly string[];
  /**
   * A touch, which counts at once: the ones picked from now on, and the ones before it. Refused (it answers a promise
   * that fails), the touch is taken back.
   */
  apply: (keys: string[], was: string[]) => unknown;
}

const ANDROID = Platform.OS === "android";

/** From this many options the list gets its search field (people, languages, times, zones). */
const SEARCH_FROM = 9;
/** Faces stay alive in a short list; a long one draws them still, as long lists do everywhere. */
const LIVE_UP_TO = 12;
/**
 * A list with a search rests at 70% of the screen whatever matches, so it never jumps at a keystroke or collapses
 * when nothing does; while the person types it takes the whole screen, the list's room above the keyboard.
 */
const SEARCH_DETENTS = [0.7, 1];
const TYPING_DETENTS = [1];
/** The check on the action in use. */
const CHECK = 18;

/**
 * A pick, felt: iOS ticks as an option is chosen; Android's lists give a pick no vibration (its press is the row's
 * ripple). What it asks next is a sheet of its own: the row pressed is leaving.
 */
const pickMade = () => {
  if (!ANDROID) haptics.selection();
  forgetTouch();
};

/** A face in a menu: Android's row draws the app's own at this side; iOS's is a picture, drawn once for each look. */
const MENU_FACE = 28;
const MENU_FACE_PX = 84;
const facesDrawn = new Map<string, string | undefined>();

type Pending = PickAsk & {
  mode: "pick" | "actions" | "several";
  done: (key: string | null) => void;
  /** Several at once: the ones picked as it opens, and what each touch does. */
  several?: Pick<SeveralAsk, "values" | "apply"> | undefined;
};

/**
 * A pick in a sheet changes its row now. What one does waits for the sheet to be gone: it may present something, and
 * nothing shows over a sheet that is leaving. A menu holds nothing back.
 */
const waits = (ask: Pending) => ask.mode === "actions" || ask.acts === true;

let present: ((ask: Pending) => void) | null = null;

/**
 * One choice. A few short ones open as the system's menu, grown from what the finger pressed (`menuOf`). Anything else
 * is the app's own sheet: the title in the sheet's head, an optional line under it and a search field when the list is
 * long, then the options, where each shows who or what it is (a face, a photo, an icon), a quieter line, and the check
 * on the one in use. Asked from inside a sheet it is that sheet's next page, with a way back. Resolves with the chosen
 * key, or null when the person goes back or closes it. The row's value changes at once: the promise resolves on the
 * pick, while the list goes (`acts`: a sheet's, once it is gone).
 */
export function pickOne(ask: PickAsk): Promise<string | null> {
  return new Promise((resolve) => {
    if (!present) {
      resolve(null);
      return;
    }
    present({ ...ask, mode: "pick", done: resolve });
  });
}

/**
 * Several at once, on the same sheet as one choice: each touch checks an option or takes it off, and counts at once, so
 * there is nothing to confirm. A long list has its search, and opens with the ones already picked first. Resolves once
 * the person closes it.
 */
export function pickSeveral({ values, apply, ...ask }: SeveralAsk): Promise<void> {
  return new Promise((resolve) => {
    if (!present) {
      resolve();
      return;
    }
    present({ ...ask, several: { values, apply }, mode: "several", done: () => resolve() });
  });
}

/**
 * A short menu of actions, each with its icon when the caller gives one, as a conversation's "…" is: the system's menu
 * from what the finger pressed, and the app's own sheet where that doesn't fit (`menuOf`) or where no finger pressed
 * (a screen reader, an ask of the app's own); never the system's action sheet or an alert's buttons. Asked from inside
 * a sheet that sheet is its next page. The action runs as its row is pressed in a menu, and once the app's sheet is
 * gone, so what it presents next (an alert, the photo library) never lands under that one. False when no host is
 * mounted, and the caller keeps its own fallback.
 */
export function showActionSheet(
  title: string,
  actions: readonly {
    label: string;
    /** What it does, or the choice it changes as it is now, under its name, read whole. */
    sub?: string | undefined;
    icon?: IconName | undefined;
    destructive?: boolean | undefined;
    checked?: boolean | undefined;
    /** Listed but not pickable: faint, its `sub` saying why, readable. */
    disabled?: boolean | undefined;
    /** Another kind of action starts here: a menu draws its line over it. */
    starts?: boolean | undefined;
    onPress: () => void;
  }[],
  /** One quiet line under the title; whether the title asks something of its own (`PickAsk`). */
  { note, question }: Pick<PickAsk, "note" | "question"> = {},
): boolean {
  if (!present) return false;
  const options = actions.map((a, i) => ({
    key: String(i),
    label: a.label,
    sub: a.sub,
    destructive: a.destructive,
    ...(a.disabled ? { disabled: true } : {}),
    ...(a.starts ? { section: "" } : {}),
    ...(a.icon ? { leading: { kind: "icon" as const, name: a.icon } } : {}),
  }));
  const checkedAt = actions.findIndex((a) => a.checked);
  present({
    title,
    note,
    question,
    options,
    value: checkedAt >= 0 ? String(checkedAt) : null,
    mode: "actions",
    done: (key) => {
      if (key !== null) actions[Number(key)]?.onPress();
    },
  });
  return true;
}

/** Whether a list is long enough to be searched, or said to be. */
const searchedOf = (ask: Pending) => ask.mode !== "actions" && (ask.search ?? ask.options.length >= SEARCH_FROM);

/** Asked from inside a tray: its next page, gone back from as it is answered. A page left with no answer is a no. */
function askIn(tray: Tray, ask: Pending) {
  let answer: string | null = null;
  const pick = (key: string) => {
    if (answer !== null) return;
    answer = key;
    if (!waits(ask)) ask.done(key);
    tray.back();
  };
  tray.push(<PickList ask={ask} onPick={pick} steady />, () => {
    if (answer === null || waits(ask)) ask.done(answer);
  });
}

/** The host of `pickOne` and `showActionSheet`, mounted once at the app's root. */
export function PickerHost() {
  const [ask, setAsk] = useState<Pending | null>(null);
  // Which ask it is: the next one starts with a list of its own.
  const [turn, setTurn] = useState(0);
  const [open, setOpen] = useState(false);
  const [typing, setTyping] = useState(false);
  const [tray] = useState(createTray);
  // The menu up at the finger, if any.
  const [menu, setMenu] = useState<Pending | null>(null);
  // What happens once the sheet is gone: an action menu's action, or a cancelled pick's null.
  const after = useRef<(() => void) | null>(null);
  const current = useRef<Pending | null>(null);
  const dir = useRowDirectory();
  const { scheme } = useTheme();

  /** What leads a row of a menu: its icon, or the agent's face. The system's menu draws no other. */
  const leadOf = useLatest((lead: PickLeading | undefined): Pick<FingerMenuRow, "icon" | "lead" | "image"> | null => {
    if (!lead) return {};
    if (lead.kind === "icon") return { icon: lead.name };
    if (lead.kind !== "agent") return null;
    if (ANDROID) return { lead: <AgentFace agentId={lead.agentId} size={MENU_FACE} framed live={false} /> };
    const look = agentLook(dir.anyAgent(lead.agentId));
    const key = `${lead.agentId}|${scheme}|${faceKey(look)}`;
    if (!facesDrawn.has(key)) {
      const png = stillFace(lead.agentId, look, MENU_FACE_PX, false, scheme === "dark");
      facesDrawn.set(key, png ? `data:image/png;base64,${png.encodeToBase64(ImageFormat.PNG, 100)}` : undefined);
    }
    return { image: facesDrawn.get(key) };
  });

  useEffect(() => {
    /** The app's sheet: the next page of the one in front, or the picker's own. */
    const openSheet = (next: Pending) => {
      const front = trayInFront();
      if (front && front !== tray) {
        askIn(front, next);
        return;
      }
      current.current = next;
      setTyping(false);
      setAsk(next);
      setTurn((n) => n + 1);
      setOpen(true);
    };
    const openMenu = async (next: Pending, touch: Touch, rows: FingerMenuRow[]) => {
      current.current = next;
      setMenu(next);
      let key: string | null = null;
      let shown = true;
      try {
        key = await openFingerMenu(touch, rows);
      } catch {
        shown = false;
      }
      setMenu((was) => (was === next ? null : was));
      // Another ask came meanwhile: this one was answered then.
      if (current.current !== next) return;
      current.current = null;
      if (shown) next.done(key);
      else openSheet(next);
    };
    present = (next) => {
      const touch = takeTouch();
      // A menu goes with its first pick: several are picked on the sheet.
      const rows = touch && next.mode !== "several" ? menuOf(next, leadOf) : null;
      // A second ask while one shows: the first one is cancelled; an action still waiting for the last sheet to leave
      // runs now rather than under the new one.
      const last = current.current;
      current.current = null;
      if (last) closeFingerMenu();
      last?.done(null);
      const waiting = after.current;
      after.current = null;
      waiting?.();
      if (touch && rows) void openMenu(next, touch, rows);
      else openSheet(next);
    };
    return () => {
      present = null;
    };
  }, [tray, leadOf]);

  useEffect(() => setSheetUp(open || menu !== null), [open, menu]);

  const finish = (key: string | null) => {
    const pending = current.current;
    if (!pending) return;
    current.current = null;
    if (key === null || !waits(pending)) pending.done(key);
    else after.current = () => pending.done(key);
    setOpen(false);
  };

  return (
    <>
      <Sheet
        open={open}
        onClose={() => finish(null)}
        tray={tray}
        {...(ask && searchedOf(ask) ? { detents: typing ? TYPING_DETENTS : SEARCH_DETENTS } : {})}
        onGone={() => {
          const run = after.current;
          after.current = null;
          // A new ask may have come while this one left: it keeps its list.
          if (!current.current) setAsk(null);
          run?.();
        }}
      >
        {ask ? <PickList key={turn} ask={ask} onPick={finish} onTyping={setTyping} /> : null}
      </Sheet>
      <FingerMenuHost />
    </>
  );
}

/** The question and what can be picked, on a sheet of its own or as a page of the one it was asked from. */
function PickList({
  ask,
  onPick,
  onTyping,
  steady = false,
}: {
  ask: Pending;
  onPick: (key: string) => void;
  /** The search has the keyboard, or gave it back. */
  onTyping?: (typing: boolean) => void;
  /** On a sheet as tall as its content: a list being searched keeps the height it opened at. */
  steady?: boolean;
}) {
  const { t } = useTranslation();
  const c = useColors();
  const [query, setQuery] = useState("");
  const [toggled, setToggled] = useState(false);
  const { options, several } = ask;
  // The ones picked now, where several are: a touch shows at once.
  const [many, setMany] = useState(several?.values ?? []);
  // The last ones taken: what a touch refused goes back to.
  const taken = useRef(many);
  const searchable = searchedOf(ask);
  const { style: tall, onLayout } = useSteadyHeight(steady && searchable);
  const typed = query.trim();
  // A long list opens where the chosen one stands (an hour of the day), and at its top as soon as one searches.
  const { startAt } = useSheetWay();
  const begun = useRef(false);
  const begin = (height: number) => {
    if (begun.current) return;
    begun.current = true;
    const y = startOf(
      options.findIndex((o) => o.key === ask.value),
      options.length,
      height,
    );
    if (y > 0) startAt?.(y);
  };
  const search = (words: string) => {
    setQuery(words);
    if (words.trim() !== typed) startAt?.(0);
  };
  // The ones it opened with lead a long list of several: who is in is seen without going through it.
  const groups = useMemo(() => {
    const all = sectionsOf(options);
    return several && searchable ? pickedFirst(all, several.values) : all;
  }, [options, several, searchable]);
  const shown = useMemo(() => (typed ? groupsMatching(groups, typed) : groups), [groups, typed]);
  const live = options.length <= LIVE_UP_TO;
  const picks = (key: string) => {
    pickMade();
    onPick(key);
  };
  const touch = (key: string) => {
    if (!several) return picks(key);
    if (!ANDROID) haptics.selection();
    const next = many.includes(key) ? many.filter((k) => k !== key) : [...many, key];
    setMany(next);
    // The last touch says who is in: one refused with another after it is that one's to answer.
    Promise.resolve(several.apply(next, [...many])).then(
      () => {
        taken.current = next;
      },
      () => setMany((now) => (now === next ? taken.current : now)),
    );
  };
  if (ask.draw) return ask.draw(picks);
  const head = ask.title ? (
    <SheetTitle
      title={ask.title}
      subtitle={ask.note}
      under={
        searchable ? (
          <SearchField
            value={query}
            onChangeText={search}
            onFocus={() => onTyping?.(true)}
            onBlur={() => onTyping?.(false)}
            placeholder={t("mobile.search.placeholder")}
            accessibilityLabel={t("mobile.search.placeholder")}
            returnKeyType="search"
          />
        ) : undefined
      }
    />
  ) : null;

  if (ask.mode === "actions")
    return (
      <>
        {head}
        <ActionList
          items={options.map((o) => ({
            key: o.key,
            label: o.label,
            ...(o.leading?.kind === "icon" ? { icon: o.leading.name } : {}),
            ...(o.destructive ? { danger: true } : {}),
            ...(o.disabled ? { disabled: true } : {}),
            ...(o.sub ? { hint: o.sub } : {}),
            // The one in use, in a menu that is a short choice (a template, a level).
            ...(ask.value != null && o.key === ask.value
              ? { trailing: <Icon name="check" size={CHECK} color={c.ink} /> }
              : {}),
            onPress: () => picks(o.key),
          }))}
        />
      </>
    );
  return (
    <>
      {head}
      <View
        style={[styles.list, tall]}
        onLayout={(e) => {
          onLayout?.(e);
          begin(e.nativeEvent.layout.height);
        }}
      >
        {shown.map((group) => (
          <Fragment key={group.key}>
            {group.title ? <GroupedHeader>{group.title}</GroupedHeader> : null}
            <GroupedList>
              {group.options.map((o) => {
                const picked = several ? many.includes(o.key) : ask.value != null && o.key === ask.value;
                const lead = o.leading;
                return (
                  <GroupedRow
                    key={o.key}
                    label={o.label}
                    {...(typed
                      ? { labelParts: markTerms(o.label, [typed]) }
                      : ask.lit && picked
                        ? { labelParts: [{ text: o.label, mark: true }] }
                        : {})}
                    {...(o.sub ? { sub: o.sub } : {})}
                    {...(o.subLines !== undefined ? { subLines: o.subLines } : {})}
                    {...(o.labelLines !== undefined ? { labelLines: o.labelLines } : {})}
                    {...(o.value ? { value: o.value } : {})}
                    {...(o.depth && !typed ? { depth: o.depth, labelLines: 0 } : {})}
                    {...(lead?.kind === "icon" ? { icon: lead.name } : {})}
                    {...(lead?.kind === "logo" ? { logo: lead.logo } : {})}
                    {...(lead?.kind === "person"
                      ? { leading: <Face who={{ type: "person", id: lead.userId }} size={GROUPED_ROW.lead} /> }
                      : lead?.kind === "agent"
                        ? { leading: <AgentFace agentId={lead.agentId} size={GROUPED_ROW.lead} framed live={live} /> }
                        : lead?.kind === "node"
                          ? { leading: lead.node }
                          : {})}
                    danger={Boolean(o.destructive)}
                    {...(ask.lit ? { selected: picked } : { checked: picked, many: Boolean(several) })}
                    faint={Boolean(o.disabled)}
                    disabled={Boolean(o.disabled)}
                    onPress={() => touch(o.key)}
                  />
                );
              })}
            </GroupedList>
          </Fragment>
        ))}
        {shown.length === 0 ? (
          <Text variant="subhead" tone="muted" style={styles.empty}>
            {typed ? t("common.noMatch", { q: typed }) : ask.none}
          </Text>
        ) : null}
      </View>
      {ask.toggle ? (
        <View style={styles.toggle}>
          <GroupedList>
            <GroupedRow
              label={ask.toggle.label}
              toggle={toggled}
              onPress={() => {
                const on = !toggled;
                setToggled(on);
                ask.toggle?.onChange(on);
              }}
            />
          </GroupedList>
        </View>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  // Its groups stand as far apart as any two blocks of a sheet.
  list: { gap: SHEET_GAP },
  empty: { textAlign: "center", paddingVertical: 24 },
  // 24 under the list: the body's own 12 between them and 12 more.
  toggle: { marginTop: 12 },
});
