import { formatTimeLeft } from "@agenteschat/client/lib/actions";
import { type ReactNode, type Ref, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  ActionSheetIOS,
  ActivityIndicator,
  Alert,
  Platform,
  StyleSheet,
  type TextInputProps,
  View,
  type ViewStyle,
} from "react-native";
import { type KeyboardAwareScrollViewRef, KeyboardController } from "react-native-keyboard-controller";
import { LayoutAnimationConfig } from "react-native-reanimated";
import {
  Button,
  confirmAction,
  GroupedList,
  GroupedRow,
  type HeaderAction,
  type HeaderMenuItem,
  IconButton,
  type IconName,
  Locked,
  SCREEN_X,
  Text,
  useToast,
} from "@/ui";
import { SPACE } from "@/ui/rhythm";
import { Note } from "../ai/parts";
import { useHoldScreen } from "../shared/hold-screen";
import { useColors, useNow, usePullRefresh } from "../shared/hooks";
import { PaperScreen } from "../shared/PaperScreen";
import { showActionSheet } from "../shared/PickerSheet";
import { copyText, type HeaderWordAction, MONO, successHaptic } from "../shared/parts";
import { useSplitGuard } from "../shared/SplitPanes";

/**
 * What the workspace's settings screens share (each one a screen pushed with the platform's push, as Você's): their
 * page, the system's action list and confirmation (the web's menus and dialogs), a form's guard against leaving with
 * changes and its return key, a terminal command with Copiar, and a progress bar.
 */

/** How long "Copiado" stays on a command's copy row. */
const COPIED_MS = 1800;
const ANDROID = Platform.OS === "android";

/** A member's page only admins change: a lock in the bar, its tap says why (the greyed form already shows it). */
function useReadOnlyLock(): HeaderAction {
  const { t } = useTranslation();
  const toast = useToast();
  const label = t("settings.readOnly");
  return { icon: "lock", sf: "lock", label, onPress: () => toast({ title: label, icon: "lock" }) };
}

interface SettingsPageProps {
  title: string;
  /** What the page is about (whose role, which channel, a skill's version): a line under its title. */
  subtitle?: string | undefined;
  /** Its facts (`PageChip`), under the title. */
  chips?: ReactNode;
  action?: HeaderWordAction;
  /** An icon button on the bar's right in place of a word. Prefer `actions`. */
  right?: ReactNode;
  /** The bar's buttons as the system's own (Convites' "+", a "…" menu): `PushedHeader`'s `actions`. */
  actions?: HeaderAction[];
  /**
   * A member on a page only admins change, its form shown greyed: a lock in the bar, before `actions`. The bar shows
   * one of `action`, `actions` and `right`, so a read-only page passes neither `action` nor `right` (a member has no
   * word to save with). A page that shows a member nothing at all keeps `ReadOnlyNote` as its one line instead.
   */
  readOnly?: boolean;
  /** The action's word is saving, the page locked under it. */
  busy?: boolean;
  /** The page's form is sending: its controls are off, the page still scrolls. */
  locked?: boolean;
  /** The workspace is being deleted and this page would change it (`settingsFrozen`): greyed out, as on the web. */
  frozen?: boolean;
  /**
   * A form of several fields: on iOS the system's bar over the keyboard (‹ › between them, Done), the page clear of
   * it; Android has no such bar, its keyboard's action key walks the fields (`NEXT_FIELD`) and closes on the last.
   */
  toolbar?: boolean;
  /** The page's one main action, at its foot ("Done" at the end of a guide); it rides over the keyboard. */
  bottom?: ReactNode;
  /** Or the glass that floats there (`Dock`), the room the page keeps for it, and the page's own scroll. */
  dock?: ReactNode;
  dockHeight?: number;
  scroll?: Ref<KeyboardAwareScrollViewRef>;
  /** A pull reads the page's lists again; the spinner shows only for the person's own pull (`usePullRefresh`). */
  onRefresh?: () => Promise<unknown>;
  children?: ReactNode;
}

const NOTHING_TO_READ = () => Promise.resolve();

/**
 * A settings screen: a page (`PaperScreen`) whose rows and cards stand 16 in, with what a form of the workspace needs.
 * Its word saves (`action`), and says so while it does (`busy`); a page someone may only read is greyed and says why.
 * `onRefresh`: a list read from the server is read again on a pull.
 */
export function SettingsPage({ readOnly = false, ...props }: SettingsPageProps) {
  const lock = useReadOnlyLock();
  return <FormPage {...props} {...(readOnly ? { actions: [lock, ...(props.actions ?? [])] } : {})} />;
}

function FormPage({
  title,
  subtitle,
  chips,
  action,
  right,
  actions,
  busy = false,
  locked = false,
  frozen = false,
  toolbar = false,
  bottom,
  dock,
  dockHeight = 0,
  scroll,
  onRefresh,
  children,
}: Omit<SettingsPageProps, "readOnly">) {
  const c = useColors();
  const pull = usePullRefresh(onRefresh ?? NOTHING_TO_READ);
  // While it saves: on Android the word's button keeps its place, with its own spinner; on iOS, and on a page with no
  // word, a spinner in the word's place.
  const end =
    busy && action && ANDROID
      ? { action: { ...action, busy: true } }
      : busy
        ? { right: <ActivityIndicator color={c.muted} /> }
        : action
          ? { action }
          : actions
            ? { actions }
            : { right };
  return (
    <PaperScreen
      title={title}
      subtitle={subtitle}
      chips={chips}
      {...end}
      foot={bottom}
      dock={dock}
      dockHeight={dockHeight}
      {...(scroll ? { scroll } : {})}
      toolbar={toolbar}
      pull={onRefresh ? pull : undefined}
    >
      <Locked when={locked || busy || frozen} readable={frozen && !locked && !busy} style={styles.body}>
        <LayoutAnimationConfig skipEntering>{children}</LayoutAnimationConfig>
      </Locked>
    </PaperScreen>
  );
}

/**
 * Leaving a form with changes not saved asks first (back, the edge swipe, a replace), as editing an agent does: the
 * changes go only when the person says so. In a split's detail pane (ADR 0212) another row of the list replacing the
 * form asks the same (`useSplitGuard`). Returns `leave`, which a finished save calls before it goes on, so it isn't
 * asked about what it just saved.
 */
export function useUnsavedGuard(dirty: boolean): () => void {
  const { t } = useTranslation();
  const leaving = useRef(false);
  const ask = (repeat: () => void) =>
    confirmAction({
      title: t("mobile.agentEdit.discardTitle"),
      text: t("mobile.agentEdit.discardText"),
      action: t("mobile.agentEdit.discard"),
      onConfirm: repeat,
    });
  useHoldScreen(dirty, ({ repeat }) => {
    if (leaving.current) return repeat();
    ask(repeat);
  });
  useSplitGuard(dirty ? (go) => (leaving.current ? go() : ask(go)) : null);
  return () => {
    leaving.current = true;
  };
}

/**
 * A form field's return key that moves to the next field and keeps the keyboard up. The next one on screen, so fields
 * that come and go with a choice need no refs; the form's last field keeps its own key.
 */
export const NEXT_FIELD = {
  returnKeyType: "next",
  submitBehavior: "submit",
  onSubmitEditing: () => KeyboardController.setFocusTo("next"),
} as const satisfies Pick<TextInputProps, "returnKeyType" | "submitBehavior" | "onSubmitEditing">;

/**
 * Over a photo or a logo while it uploads: the picture dimmed under a spinner, where it changes (a link that only
 * faded said too little). `style`: the picture's own size and corners.
 */
export function Uploading({ style }: { style: ViewStyle }) {
  return (
    <View pointerEvents="none" style={[styles.uploading, style]}>
      <ActivityIndicator color="#ffffff" />
    </View>
  );
}

/**
 * "Resend" under a code typed back, saying how long until another may go: its own clock, so only this button repaints
 * each second while it counts down, never the form around it.
 */
export function ResendCode({
  resendAt,
  disabled = false,
  sending = false,
  onPress,
}: {
  /** When another code may go (ms since the epoch). */
  resendAt: number;
  disabled?: boolean;
  sending?: boolean;
  onPress: () => void;
}) {
  const { t } = useTranslation();
  const left = Math.max(0, resendAt - Date.now());
  // A repaint every second while it counts down; the time itself is read just above.
  useNow(left > 0 ? 1000 : 60_000);
  return (
    <Button
      variant="ghost"
      size="sm"
      label={left > 0 ? t("proof.resendIn", { time: formatTimeLeft(left) }) : t("proof.resend")}
      disabled={left > 0 || disabled}
      loading={sending}
      onPress={onPress}
    />
  );
}

/** What a member reads on a page only admins change: the lock and its line, where the groups' footers start. */
export function ReadOnlyNote() {
  const { t } = useTranslation();
  return (
    <Note icon="lock" inset>
      {t("settings.readOnly")}
    </Note>
  );
}

/** Space above a group that has no header. */
export function Gap() {
  return <View style={styles.gap} />;
}

/** What few need, behind one line. */
export function Folded({ label, opens = false, children }: { label: string; opens?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(opens);
  return (
    <>
      <View style={styles.fold}>
        <Button variant="text" size="sm" wrap label={label} expanded={open} onPress={() => setOpen(!open)} />
      </View>
      {open ? children : null}
    </>
  );
}

/**
 * What a page says off its cards, in its own words, whole: what is about to happen, before the cards that say the rest.
 * It starts where the groups' names do.
 */
export function Lead({ children }: { children: ReactNode }) {
  return (
    <Text variant="body" tone="ink2" style={styles.lead}>
      {children}
    </Text>
  );
}

/**
 * The name of a part of a long page that holds groups of its own, over the first one's name; `overRows`: over the first
 * one's rows, when it has none.
 */
export function PartHeader({ children, overRows = false }: { children: string; overRows?: boolean }) {
  return (
    <Text variant="title3" accessibilityRole="header" style={[styles.part, overRows && styles.partOverRows]}>
      {children}
    </Text>
  );
}

export interface ActionChoice {
  label: string;
  /** What it holds now, under its name. */
  sub?: string | undefined;
  /** What leads its row. Every choice of a menu has one, or none does. */
  icon?: IconName;
  destructive?: boolean;
  /** The one in use: checked. */
  checked?: boolean;
  /** Another kind of action starts here: a menu draws its line over it. */
  starts?: boolean;
  onPress: () => void;
}

/**
 * A short menu of actions (the web's "…" menus: Sair / Apagar conta, Tirar foto / Escolher da galeria), from what the
 * finger pressed or on the app's own sheet (`showActionSheet`), never the system's action sheet (a floating stack of
 * buttons that looks like no other part of the app). A title that asks or explains something says so (`question`): a
 * menu shows none. Picking a value (a person, a level, a language, a time) is `pickOne`'s, with faces, checks and a
 * search.
 */
export function chooseAction(
  title: string,
  options: ActionChoice[],
  cancel: string,
  { question }: { question?: boolean } = {},
) {
  if (showActionSheet(title, options, { question })) return;
  // No host mounted (it is at the app's root, so only before the app is up): the system's own.
  if (Platform.OS === "ios") {
    const destructive = options.findIndex((o) => o.destructive);
    ActionSheetIOS.showActionSheetWithOptions(
      {
        title,
        options: [...options.map((o) => o.label), cancel],
        cancelButtonIndex: options.length,
        ...(destructive >= 0 ? { destructiveButtonIndex: destructive } : {}),
      },
      (i) => options[i]?.onPress(),
    );
  } else {
    const buttons = options.map((o) => ({
      text: o.label,
      style: o.destructive ? ("destructive" as const) : undefined,
      onPress: o.onPress,
    }));
    // Android's alert holds three buttons at most: with three choices, a tap outside it cancels.
    Alert.alert(
      title,
      undefined,
      buttons.length < 3 ? [...buttons, { text: cancel, style: "cancel" as const }] : buttons.slice(0, 3),
      { cancelable: true },
    );
  }
}

/**
 * The bar's "…" holding a screen's secondary actions: the system's menu from the button, the app's sheet where a bar
 * has none (`chooseAction`). No items, no button.
 */
export function moreAction(
  title: string,
  items: HeaderMenuItem[],
  words: { label: string; cancel: string },
): HeaderAction | null {
  if (items.length === 0) return null;
  return {
    icon: "more",
    sf: "ellipsis",
    label: words.label,
    menu: items,
    onPress: () =>
      chooseAction(
        title,
        items
          .filter((i) => !i.disabled)
          .map((i, at, all) => ({
            label: i.label,
            sub: i.sub,
            icon: i.icon,
            destructive: i.destructive,
            checked: i.checked,
            starts: at > 0 && i.section !== all[at - 1]?.section,
            onPress: i.onPress,
          })),
        words.cancel,
      ),
  };
}

/**
 * "Prefiro no Terminal" under a one-click button (the web's fold): the same switch as a command, shown on a tap.
 * `label` names the fold where the command is the way without the app ("Sem o app lá? Use o Terminal").
 */
export function TerminalFallback({ command, label }: { command: string | null; label?: string }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  if (!command) return null;
  return (
    <>
      <Gap />
      <GroupedList>
        <GroupedRow
          icon="code"
          label={label ?? t("machines.access.preferTerminal")}
          onPress={() => setOpen((o) => !o)}
        />
      </GroupedList>
      {open ? (
        <>
          <Gap />
          <CommandBlock command={command} />
        </>
      ) : null}
    </>
  );
}

/**
 * A terminal command (or anything to paste), in mono (it is code), with a copy button at its end; `copiedTitle`: the toast
 * ("Comando copiado. Cole no Terminal…" by default), which `copyText` shows only where the system doesn't confirm a copy
 * itself (Android 13 and later do). `sensitive`: a token or a secret, kept out of Android's preview of the copy and out
 * of the keyboard's clipboard suggestions.
 */
export function CommandBlock({
  command,
  copiedTitle,
  sensitive = false,
}: {
  command: string;
  copiedTitle?: string;
  sensitive?: boolean;
}) {
  const { t } = useTranslation();
  const c = useColors();
  const toast = useToast();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), COPIED_MS);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <GroupedList>
      <View style={styles.command}>
        <Text selectable style={[styles.mono, styles.commandText, { color: c.ink }]}>
          {command}
        </Text>
        <IconButton
          small
          icon={copied ? "check" : "copy"}
          label={copied ? t("common.copied") : t("common.copy")}
          onPress={() =>
            void copyText(command, {
              sensitive,
              confirm: () => toast({ title: copiedTitle ?? t("machines.commandCopied"), icon: "copy" }),
            }).then((ok) => {
              if (!ok) return;
              successHaptic();
              setCopied(true);
            })
          }
        />
      </View>
    </GroupedList>
  );
}

/** How far something went (a copy of files): a sunken track, the part done in ink. */
/** `segments`: `value` split into pieces from the left, each in its color, a hairline of track between them. */
export function Meter({
  value,
  max,
  label,
  segments,
}: {
  value: number;
  max: number;
  label: string;
  segments?: readonly { key: string; value: number; color: string }[];
}) {
  const c = useColors();
  const share = (n: number) => (max > 0 ? Math.min(1, Math.max(0, n / max)) : 0);
  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={label}
      accessibilityValue={{ min: 0, max, now: value }}
      style={[styles.track, segments?.length ? styles.segs : null, { backgroundColor: c.sunken }]}
    >
      {segments?.length ? (
        segments.map((s) => (
          <View key={s.key} style={[styles.seg, { width: `${share(s.value) * 100}%`, backgroundColor: s.color }]} />
        ))
      ) : (
        <View style={[styles.done, { width: `${share(value) * 100}%`, backgroundColor: c.ink }]} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  fold: { paddingHorizontal: SPACE[1], paddingTop: SPACE[3] },
  // On a large screen the page's readable column adds its margins to them.
  body: { paddingHorizontal: SCREEN_X },
  gap: { height: SPACE[4] },
  lead: { paddingHorizontal: SPACE[1] },
  // The first group's name brings its own room over it: the two stand together.
  part: { paddingHorizontal: SPACE[1], paddingTop: SPACE[8], marginBottom: -SPACE[3] },
  partOverRows: { marginBottom: SPACE[2] },
  // The command's words where the rows' words start (16 in), as a grouped row's.
  command: { flexDirection: "row", alignItems: "center", gap: 8, paddingLeft: 16, paddingRight: 8, paddingVertical: 8 },
  commandText: { flex: 1, minWidth: 0 },
  mono: { fontFamily: MONO, fontSize: 13, lineHeight: 19 },
  track: { height: 6, borderRadius: 999, overflow: "hidden" },
  done: { height: 6, borderRadius: 999 },
  segs: { flexDirection: "row", gap: 1 },
  seg: { height: 6 },
  uploading: {
    position: "absolute",
    top: 0,
    left: 0,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(0, 0, 0, 0.38)",
  },
});
