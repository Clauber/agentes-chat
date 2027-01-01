/**
 * What the app takes from the phone, as plain HTML a test can read: the stand-ins behind `render.tsx`, which is what a
 * test imports. Each keeps what a person gets (role, name, state, press) and drops how it looks. What the app imports and
 * has no stand-in here throws, named, once a screen uses it: give it one then.
 */
import { mock } from "bun:test";
import { readFileSync } from "node:fs";
import { plugin } from "bun";
import { resolveHref } from "expo-router/build/link/href";
import type { ComponentType, ReactElement, ReactNode, RefObject } from "react";
import app from "../package.json";
import { m4a } from "./m4a";

// biome-ignore lint/suspicious/noExplicitAny: a native component takes whatever the app hands it
type Any = any;
type Props = Record<string, Any>;

// Metro gives the app and the shared packages one copy of each of these (`SINGLETONS`, metro.config.js); here the copy
// is the one React DOM and the web's fakes use.
const React: typeof import("react") = await import(Bun.resolveSync("react", `${import.meta.dir}/../../../packages/ui`));
mock.module("react", () => ({ ...React, default: React }));
const query = await import(Bun.resolveSync("@tanstack/react-query", `${import.meta.dir}/../../web`));
mock.module("@tanstack/react-query", () => ({ ...query }));

// A picture the app carries is only its address.
plugin({
  name: "phone-assets",
  setup(build) {
    build.onLoad({ filter: /apps\/mobile\/assets\/.*\.(png|jpg)$/ }, ({ path }) => ({
      contents: `export default ${JSON.stringify(path)}`,
      loader: "js",
    }));
  },
});

const {
  Children,
  createElement: h,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useReducer,
  useRef,
  useState,
  useSyncExternalStore,
} = React;

/** The names the app takes from each module, by its own imports: `{ X }`, a default, and each `X.y` of a `* as X`. */
const taken = new Map<string, Set<string>>();
for (const file of new Bun.Glob("{src,app}/**/*.{ts,tsx}").scanSync(`${import.meta.dir}/..`)) {
  const code = readFileSync(`${import.meta.dir}/../${file}`, "utf8");
  for (const [, clause = "", module = ""] of code.matchAll(/^import (?!type )([^;"]+) from "([^"]+)"/gm)) {
    const names = taken.get(module) ?? new Set();
    taken.set(module, names);
    for (const [, name = ""] of clause.replace(/^[^{]*/, "").matchAll(/(?:\{|,)\s*(?!type )(\w+)/g)) names.add(name);
    const all = /^\* as (\w+)/.exec(clause)?.[1];
    if (all) for (const [, name = ""] of code.matchAll(new RegExp(`\\b${all}\\.(\\w+)`, "g"))) names.add(name);
    else if (!clause.startsWith("{")) names.add("default");
  }
}

/** Puts these parts in a module's place. The rest of what the app takes from it can be imported, and throws when used. */
function standIn(module: string, parts: () => Props = () => ({})) {
  const lacking = [...(taken.get(module) ?? [])].map((name) => {
    function fail(): never {
      throw new Error(`${module}: "${name}" has no stand-in. Add one to apps/mobile/test/native.tsx`);
    }
    return [name, new Proxy(fail, { get: (_, key) => (typeof key === "symbol" ? undefined : fail()) })];
  });
  mock.module(module, () => ({ ...Object.fromEntries(lacking), ...parts() }));
}

for (const name of Object.keys(app.dependencies))
  if (/^(expo-|react-native-|@livekit\/react-native)/.test(name)) standIn(name);

/** A stand-in with these parts; asking it for another one throws, named. */
const only = (name: string, parts: Props): Props =>
  new Proxy(parts, {
    get(_, key) {
      if (key in parts || typeof key === "symbol" || key === "then" || key === "toJSON") return parts[key as string];
      throw new Error(`"${name}.${key}" has no stand-in. Add one to apps/mobile/test/native.tsx`);
    },
  });

/** What only draws or moves (a path, an animation's settings): any call or property gives itself back. */
const inert: Any = new Proxy(function inert() {}, {
  get: (_, key) => (key === Symbol.toPrimitive ? () => 0 : key === "then" ? undefined : inert),
  apply: () => inert,
  construct: () => inert,
});
const inertAll = (names: string[]) => Object.fromEntries(names.map((name) => [name, inert]));
const nothing = () => null;
const noop = () => {};

// ---------------------------------------------------------------- what the phone did, for the test to read

/** The screens opened, the links followed, what was copied, shared, said aloud: what left the app, in order. */
export const phone = {
  opened: [] as unknown[],
  links: [] as string[],
  /** What a provider's sign-in page does with the person: the link it comes back by, or null for one they close. */
  signInPage: (async () => null) as (url: string) => Promise<string | null>,
  /** A text the system may show in its preview of the copy, or `secret`, one it may not. */
  copied: [] as (string | { secret: string })[],
  /** What went to the system's share sheet, by address. */
  shared: [] as string[],
  /** The system refuses to copy. */
  refusesCopy: false,
  said: [] as string[],
  /**
   * How often a field went away with the keyboard, which leaves it to nobody: React Native puts it down. Android's may
   * have it still until it told that it let go of it (`lag`), and then the system gives it to the next field there is.
   */
  letGo: 0,
  /** How often one of Android's was asked to take the keyboard before it was in the window: nobody hears of it then. */
  unheard: 0,
  /** How often the iPhone's keyboard came up for a field not drawn yet: what rides it is at its place before it starts. */
  ahead: 0,
  /** It vibrates over and over until told to stop. */
  vibrating: false,
  back: 0,
  /** How many views keep the screen on. */
  awake: 0,
  noSheets: false,
  /** The system opens no menu at the finger. */
  noMenus: false,
  /** How often the iPhone's keyboard gave way to a menu that wasn't told somebody was writing. */
  gaveWay: 0,
  /** What the system's files picker hands over: none, the person closed it. */
  picks: [] as { uri: string; name: string; size?: number }[],
  /** What the app asked of the picker of files, each time. */
  pickerAsked: [] as unknown[],
  /** The rows a list was told to go to by itself (`scrollToIndex`), in order. */
  rows: [] as number[],
  /** The window's width: a phone's held upright; a large screen's is laid out in columns. */
  width: 390,
  height: 844,
  /** The screen that window is on, where it is larger (an iPad's). */
  screen: null as { width: number; height: number } | null,
  /** The system's text size, 1 at its default. */
  fontScale: 1,
  /** The screen's address parameters (`useLocalSearchParams`). */
  params: {} as Record<string, string>,
  /** The clock's color a screen asks for over what is under it (`StatusBar`); null: the app's own. */
  clock: null as "light" | "dark" | "auto" | null,
  /** How a screen asked the phone to be held (`lockAsync`), in order. */
  turns: [] as string[],
};

/** What the phone tells the app as it happens, by name: a listener a test calls with `tell`. */
const heard = new Map<string, Set<(what?: unknown) => void>>();
export const hear = (event: string, run: (what?: unknown) => void) => {
  const all = heard.get(event) ?? new Set();
  heard.set(event, all.add(run));
  return { remove: () => void all.delete(run) };
};
export const tell = (event: string, what?: unknown) => {
  for (const run of [...(heard.get(event) ?? [])]) run(what);
};
/**
 * The app in front ("active") or not, this screen on top or under another one, or only peeked at, the keyboard up, and
 * the path of the screen on top.
 */
export const now = { app: "active", focused: true, peeking: false, keyboard: false, path: "/" };
export const goTo = (next: Partial<typeof now>) => {
  const { app, focused } = now;
  Object.assign(now, next);
  if (now.app !== app) tell("app", now.app);
  if (now.focused !== focused) tell(now.focused ? "focus" : "blur");
  tell("screen");
};
/** The keyboard starts down: it says it is gone (`tell("keyboardDidHide")`) once its slide ends. */
const hideKeyboard = () => {
  now.keyboard = false;
};

/** What the system itself holds over the app. */
function overTheApp<T>(first: T) {
  let held = first;
  const changed = new Set<() => void>();
  return {
    get: () => held,
    set(next: T) {
      held = next;
      for (const tell of changed) tell();
    },
    use: () =>
      useSyncExternalStore(
        (tell) => {
          changed.add(tell);
          return () => void changed.delete(tell);
        },
        () => held,
      ),
  };
}

interface SystemAlert {
  title: string;
  text?: string | undefined;
  buttons: { text?: string; style?: string; onPress?: (typed?: string) => void }[];
  /** `Alert.prompt`: it takes a line of text, handed to the button pressed. */
  field?: boolean;
}
/** The alerts up: one that comes over another leaves it to answer after. */
const alerts = overTheApp<SystemAlert[]>([]);

/** The system's alert, over the screen until a button is pressed. */
export function SystemAlerts() {
  const shown = alerts.use().at(-1);
  const typed = useRef("");
  if (!shown) return null;
  const buttons = shown.buttons.length ? shown.buttons : [{ text: "OK" }];
  return (
    <div role="alertdialog" aria-label={shown.title}>
      <p>{shown.text}</p>
      {shown.field ? <input aria-label={shown.title} onChange={(e) => (typed.current = e.target.value)} /> : null}
      {buttons.map((b) => (
        <button
          key={b.text}
          type="button"
          onClick={() => {
            alerts.set(alerts.get().filter((other) => other !== shown));
            b.onPress?.(shown.field ? typed.current : undefined);
          }}
        >
          {b.text}
        </button>
      ))}
    </div>
  );
}

interface MenuEntry {
  id: string;
  title: string;
  subtitle?: string;
  on?: boolean;
  disabled?: boolean;
  /** The words over the group it opens. */
  section?: string;
}
/** The system's menu up over the app: iOS's at the finger, or Compose's. */
const systemMenu = overTheApp<{ rows: ReactNode; leave: () => void } | null>(null);
export function SystemMenu() {
  const up = systemMenu.use();
  return up ? <div role="menu">{up.rows}</div> : null;
}
/** The person taps outside the menu up: it goes, with no pick. */
export const leaveMenu = () => systemMenu.get()?.leave();
/** iOS's (`modules/finger-menu`), answered with the row picked, or none. */
const FINGER_MENU = {
  available: true,
  place: async () => ({ x: 0, y: 0, width: 44, height: 44 }),
  show: async ({ entries, overKeys }: { entries: MenuEntry[]; overKeys: boolean }) => {
    if (phone.noMenus) throw new Error("no menu showed");
    if (now.keyboard && !overKeys) phone.gaveWay++;
    return new Promise<string | null>((done) => {
      const answer = (id: string | null) => {
        systemMenu.set(null);
        done(id);
      };
      const rows = entries.map(({ id, title, subtitle, section, ...row }) => (
        <React.Fragment key={id}>
          {section ? <p>{section}</p> : null}
          <MenuRow {...row} said={subtitle ? `${title}, ${subtitle}` : title} onPick={() => answer(id)} />
        </React.Fragment>
      ));
      systemMenu.set({ rows, leave: () => answer(null) });
    });
  },
  close: async () => leaveMenu(),
};
/** A row of a system's menu: one of several ways, one of them in effect, or something it does. */
function MenuRow({ said, on, disabled, onPick, children }: Props) {
  const way = on === undefined ? { role: "menuitem" } : { role: "menuitemradio", "aria-checked": on };
  return (
    <button type="button" {...way} aria-label={said} disabled={disabled} onClick={onPick}>
      {children ?? said}
    </button>
  );
}

export function resetPhone() {
  Object.assign(lag, { ms: 0, words: 0 });
  Object.assign(phone, {
    opened: [],
    links: [],
    signInPage: async () => null,
    copied: [],
    shared: [],
    refusesCopy: false,
    said: [],
    letGo: 0,
    unheard: 0,
    ahead: 0,
    vibrating: false,
    back: 0,
    noSheets: false,
    noMenus: false,
    gaveWay: 0,
    picks: [],
    pickerAsked: [],
    rows: [],
    width: 390,
    height: 844,
    screen: null,
    fontScale: 1,
    params: {},
    clock: null,
    turns: [],
  });
  Object.assign(session, { asked: [], answer: null, says: null });
  Object.assign(audio, {
    log: [],
    asks: 0,
    allowed: false,
    broken: false,
    joins: true,
    silent: false,
    opens: null,
    reads: null,
    on: false,
    ms: 3000,
    at: 0,
  });
  Object.assign(chatList, { gap: 0, ready: true, moves: [], props: {}, firstEnd: 0 });
  Object.assign(now, { app: "active", focused: true, peeking: false, keyboard: false, path: "/" });
  keyboard.height.set(0);
  keyboard.progress.set(0);
  scrolled.length = 0;
  alerts.set([]);
  systemMenu.set(null);
}

// ---------------------------------------------------------------- views

const ROLES: Record<string, string> = { header: "heading", image: "img", adjustable: "slider", none: "presentation" };

/** A native view's accessibility as the page's: what a screen reader is told is what a test finds. */
/** Moved past any screen's side. */
const farOff = ({ transform }: Props) =>
  Array.isArray(transform) && transform.some((step) => Math.abs(step?.translateX ?? 0) >= 5000);
function aria(p: Props): Props {
  const state = { ...p.accessibilityState };
  const role = p.role ?? p.accessibilityRole;
  const style = flatten(p.style);
  return {
    // Not drawn or off the screen, its state kept: `words`, `field` and Testing Library's queries pass over it.
    ...(style.display === "none" || farOff(style) ? { hidden: true, style: { display: "none" } } : {}),
    // No finger reaches it, nor anything in it (`isOff`, render.tsx).
    "data-untouchable": (p.pointerEvents ?? style.pointerEvents) === "none" ? "" : undefined,
    // A mark that loops by itself: "running", or "paused" where it is.
    "data-loops": style.animationName ? style.animationPlayState : undefined,
    role: role && (ROLES[role] ?? role),
    id: p.nativeID ?? p.id,
    "data-testid": p.testID,
    "aria-label": p["aria-label"] ?? p.accessibilityLabel,
    "aria-describedby": undefined,
    "aria-description": p.accessibilityHint,
    "aria-valuetext": p.accessibilityValue?.text,
    "aria-hidden":
      p["aria-hidden"] || p.accessibilityElementsHidden || p.importantForAccessibility === "no-hide-descendants"
        ? true
        : undefined,
    // Kept from a screen reader on both systems: each has its own prop, and `aria-hidden` above takes either.
    "data-unread":
      p["aria-hidden"] || (p.accessibilityElementsHidden && p.importantForAccessibility === "no-hide-descendants")
        ? ""
        : undefined,
    // As React Native says it: the `disabled` prop over the state.
    "aria-disabled": (p.disabled ?? p["aria-disabled"] ?? state.disabled) ? true : undefined,
    "aria-checked": p["aria-checked"] ?? state.checked,
    "aria-selected": p["aria-selected"] ?? state.selected,
    "aria-expanded": p["aria-expanded"] ?? state.expanded,
    "aria-busy": p["aria-busy"] ?? state.busy,
    "aria-live": p.accessibilityLiveRegion === "none" ? undefined : p.accessibilityLiveRegion,
  };
}

/** The time a finger's own events carry (ms): a busy phone hears them later, all at once (`press`'s `rests`). */
export const finger = { time: 0 };
/** A finger's event, this far across and down the page. */
const press = (x = 0, y = 0) => ({
  nativeEvent: { identifier: 1, locationX: 0, locationY: 0, pageX: x, pageY: y, timestamp: finger.time },
  stopPropagation: noop,
  preventDefault: noop,
});
/** Its landing, as every part under it hears it, the innermost first: one event, told of each part it reaches. */
let landing: { of: Event | null; told: ReturnType<typeof press> } = { of: null, told: press() };
const lands = (e: { nativeEvent: Event }, part: HTMLElement) => {
  if (landing.of !== e.nativeEvent) landing = { of: e.nativeEvent, told: press() };
  return { ...landing.told, currentTarget: native(part) };
};

/**
 * Where a view stands and how tall it is each time the app measures it, where a test says so. Any other is 44 tall at
 * the window's top, and nowhere in the list around it.
 */
export const places = new WeakMap<Element, () => readonly [y: number, height: number]>();
const native = (el: HTMLElement | null) =>
  el &&
  Object.assign(el, {
    measure: noop,
    measureInWindow: (where: (x: number, y: number, w: number, h: number) => void) => {
      const [y, height] = places.get(el)?.() ?? [0, 44];
      where(0, y, 44, height);
    },
    measureLayout: (_in: unknown, where: (x: number, y: number, w: number, h: number) => void) => {
      const at = places.get(el)?.();
      if (at) where(0, at[0], 44, at[1]);
    },
    getInnerViewRef: () => el,
    setNativeProps: noop,
    scrollToEnd: noop,
    scrollToOffset: noop,
    scrollToIndex: ({ index }: Props) => void phone.rows.push(index),
    scrollResponderScrollTo: noop,
    reportContentInset: noop,
    getScrollableNode: () => el,
    flashScrollIndicators: noop,
  });

/** What the app gave each view it drew: its style, its `onLayout` (a test says the sizes), a button's `onPress`. */
export const given = new WeakMap<Element, Props>();
function useNative(ref: Any, p: Props) {
  const own = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => void (own.current && given.set(own.current, p)));
  // Once, as a phone's view has it: one that is drawn again keeps its ref all along, also for what is laid out in it.
  useImperativeHandle(ref, () => native(own.current) as HTMLElement, []);
  return own as Any;
}

/** The actions a screen reader offers on an element (`accessibilityActions`): its rotor on iOS. */
export const spokenActions = new WeakMap<Element, { labels: string[]; run: (label: string) => void }>();
function useSpokenActions(own: RefObject<Any>, p: Props) {
  useEffect(() => {
    const actions: { name: string; label?: string }[] = p.accessibilityActions ?? [];
    spokenActions.set(own.current, {
      labels: actions.map((a) => a.label ?? a.name),
      run: (label) => {
        const action = actions.find((a) => (a.label ?? a.name) === label);
        if (action && !p.disabled) p.onAccessibilityAction?.({ nativeEvent: { actionName: action.name } });
      },
    });
  });
}

function View({ ref, children, ...p }: Props) {
  const bare = [children].flat().find((c) => (typeof c === "string" && c !== "") || typeof c === "number");
  if (bare !== undefined) throw new Error(`words in a View, which draws none: put "${bare}" in a Text`);
  const own = useNative(ref, p);
  useSpokenActions(own, p);
  // A part pressed by a gesture (a toast's Undo) says so to screen readers: their double tap is its press here.
  const activates = p.accessibilityActions?.some((a: { name: string }) => a.name === "activate");
  const activate = () => p.onAccessibilityAction({ nativeEvent: { actionName: "activate" } });
  // Laid out once, as wide as the window: a part that waits to be measured draws then. One that fills its parent is as
  // tall as the window too (so is one that only fills a row's width: `flex` alone doesn't tell them apart); any other has
  // no height, so nothing that measures its own text takes it for a long one.
  useEffect(() => {
    const height = flatten(p.style).flex ? WINDOW.height : 0;
    p.onLayout?.({ nativeEvent: { layout: { x: 0, y: 0, width: WINDOW.width, height } } });
  }, []);
  return (
    // biome-ignore lint: the stand-in of a native view, whose role is the app's own
    <div
      ref={own}
      {...aria(p)}
      onTouchStart={p.onTouchStart ? (e) => p.onTouchStart(lands(e, e.currentTarget)) : undefined}
      onClickCapture={p.onClickCapture}
      // One that takes the finger keeps it from the button it stands in.
      onClick={p.onStartShouldSetResponder?.() ? (e) => e.stopPropagation() : activates ? activate : undefined}
    >
      {children}
    </div>
  );
}

const spaced = (part: ReactNode) => (typeof part === "string" ? part.replaceAll("\u00a0· ", " · ") : part);

function Text({ ref, children, onPress, ...p }: Props) {
  // The innermost thing pressed takes the finger: a link's press never reaches the button it stands in.
  const pressed = (e: Any) => {
    e.stopPropagation();
    onPress(press(e.clientX, e.clientY));
  };
  return (
    // biome-ignore lint: the stand-in of a native text, pressable or not
    <span
      ref={useNative(ref, p)}
      {...aria(p)}
      data-selectable={p.selectable ? "" : undefined}
      onTouchStart={onPress ? (e) => p.onResponderGrant?.(lands(e, e.currentTarget)) : undefined}
      onClick={onPress && !p.disabled ? pressed : undefined}
    >
      {/* Where a line may break (`dotEndsLine`) changes no word people read. */}
      {Array.isArray(children) ? Children.map(children, spaced) : spaced(children)}
    </span>
  );
}

/**
 * The finger's landing, lifting, press and long press, each as the page's own event. Off, none of them runs: that is the
 * `disabled` prop alone, so one only said to be off (`accessibilityState`) throws, named: a finger still presses it.
 */
function Pressable({ ref, children, onPress, onPressIn, onPressOut, onLongPress, ...given }: Props) {
  const p: Props = typeof given.style === "function" ? { ...given, style: given.style({ pressed: false }) } : given;
  const own = useNative(ref, { ...p, onPress });
  const saidOff = p["aria-disabled"] ?? p.accessibilityState?.disabled;
  if (saidOff && p.disabled == null && (onPress || onPressIn || onLongPress))
    throw new Error(`"${p["aria-label"] ?? p.accessibilityLabel}" is said to be off and can be pressed: set disabled`);
  const finger = (run?: (e: unknown) => void) => (e: MouseEvent | { stopPropagation: () => void }) => {
    e.stopPropagation();
    const { clientX, clientY } = e as MouseEvent;
    if (!p.disabled) run?.(press(clientX, clientY));
  };
  useSpokenActions(own, p);
  return (
    // biome-ignore lint: the stand-in of a native button, whose role is the app's own
    <div
      ref={own}
      {...aria(p)}
      onTouchStart={p.onTouchStart ? (e) => p.onTouchStart(lands(e, e.currentTarget)) : undefined}
      onMouseDown={finger(onPressIn)}
      onMouseUp={finger(onPressOut)}
      onClick={finger(onPress)}
      onContextMenu={finger(onLongPress)}
    >
      {typeof children === "function" ? children({ pressed: false }) : children}
    </div>
  );
}

/** Counts a field that goes away with the keyboard (`phone.letGo`), and tells the app when one let go of it. */
function useLetsGo(own: RefObject<Any>) {
  const has = useRef(false);
  useLayoutEffect(
    () => () => {
      if (own.current && (has.current || own.current === document.activeElement)) phone.letGo++;
    },
    [own],
  );
  return (tell: () => void) => {
    if (system.OS !== "android" || !lag.ms) return tell();
    has.current = true;
    setTimeout(() => {
      has.current = false;
      if (own.current?.isConnected) tell();
    }, lag.ms);
  };
}

/**
 * A field asked to take the keyboard. Android's takes it by itself as it comes into the window (`autoFocus`), and the
 * keyboard's library hears of it then. Asked in the commit it comes in with, it has it before that, and no one is told.
 * The iPhone's brings it up in the middle of that commit either way, unless it is up for another field already.
 */
function useAsked(own: RefObject<Any>, byItself: boolean) {
  const inWindow = useRef(false);
  const itself = useRef(byItself);
  useEffect(() => {
    if (itself.current && system.OS === "ios") phone.ahead++;
    const mounted = setTimeout(() => {
      inWindow.current = true;
    });
    return () => clearTimeout(mounted);
  }, []);
  return () => {
    if (!inWindow.current) {
      if (system.OS === "android") phone.unheard++;
      else if (document.activeElement === document.body) phone.ahead++;
    }
    if (own.current) HTMLElement.prototype.focus.call(own.current);
  };
}

/**
 * How long what the app asks of an Android field takes to reach it, and what it tells to reach the app (ms). Its words may
 * take longer still, and come after what was asked behind them.
 */
export const lag = { ms: 0, words: 0 };

/**
 * A field whose words are its children, with their marks (a document's block): it shows what they say, whatever the
 * person typed over them. When they change by themselves its caret goes where each system leaves it. iOS keeps it as far
 * from the words' end, and lets go of what was chosen unless `selection` chooses it again. Android has it at its share
 * of the words, and then React Native has it as far from their end as it was, once any command of the same commit has
 * run. It tells the app of every place it has the caret in, in turn with what the person's own fingers have it tell.
 *
 * One with a `value` (a slide's box) is the same field with plain words: it goes back to them whenever the app gives
 * others than those typed, and what `selection` chooses comes with them, in one command.
 */
function MarkedInput({ ref, children, value, selection, ...p }: Props) {
  const own = useRef<Any>(null);
  const drawn = useRef<Any>(null);
  /** The words and marks last drawn, how much was typed by then, and what React Native last knew to be chosen. */
  const last = useRef({ look: "", typed: 0, start: -1, end: -1 });
  /**
   * The place the field has yet to tell: in React Native's queue the last one takes the place of any before it. It waits
   * while the caret of something typed is still to come, which was first.
   */
  const toTell = useRef<Any>(null);
  const typing = useRef(false);
  /** React Native looks at `selection` again at every place it is told, and asks for it anew while it is given it. */
  const [, again] = useReducer((n: number) => n + 1, 0);
  const ios = system.OS === "ios";
  const letsGo = useLetsGo(own);
  const focus = useAsked(own, Boolean(p.autoFocus));
  const hears = (e: Any) => {
    p.onSelectionChange?.(e);
    Object.assign(last.current, e.nativeEvent.selection);
    again();
  };
  const heardBy = useRef(hears);
  const tells = () => {
    const selection = toTell.current;
    if (typing.current || !selection) return;
    toTell.current = null;
    if (own.current?.isConnected) heardBy.current({ nativeEvent: { selection } });
  };
  const later = (run: () => void, ms = lag.ms) => void (ms ? setTimeout(run, ms) : queueMicrotask(run));
  const choose = (start: number, end = start) => {
    const el = own.current;
    if (!el || (el.selectionStart === start && el.selectionEnd === end)) return;
    el.setSelectionRange(start, end);
    if (ios) return;
    toTell.current = { start: el.selectionStart, end: el.selectionEnd };
    later(tells);
  };
  /** What the app has a field do before it hears of something typed since is left aside. */
  const unlessTyped = (run: () => void) => {
    const { typed } = last.current;
    return () => typed === last.current.typed && run();
  };
  const asks = (start: number, end?: number) => {
    if (ios || !lag.ms) choose(start, end);
    else later(unlessTyped(() => choose(start, end)));
  };
  const redraw = (text: string) => {
    const el = own.current;
    if (!el) return;
    const { value: was, selectionStart, selectionEnd } = el;
    const back = text.length - (was.length - selectionStart);
    el.value = text;
    if (ios) {
      if (selectionStart === selectionEnd) choose(back);
      else if (selection?.end > selection?.start) choose(selection.start, selection.end);
      else choose(text.length);
      return;
    }
    const share = (at: number) =>
      at > 0 && at < was.length ? Math.floor((at * text.length) / was.length) : at && text.length;
    el.setSelectionRange(selectionStart, selectionEnd);
    if (text.length === was.length) return;
    choose(share(selectionStart), share(selectionEnd));
    if (selectionStart === selectionEnd) choose(Math.max(0, back));
  };
  useLayoutEffect(() => {
    const now = last.current;
    heardBy.current = hears;
    given.set(own.current, {
      ...p,
      onChangeText: (text: string) => {
        tells();
        typing.current = true;
        now.typed++;
        p.onChangeText?.(text);
        if (value !== undefined) again();
      },
      onTouchEnd: (e: Any) => {
        tells();
        p.onTouchEnd?.(e);
      },
      onSelectionChange: (e: Any) => {
        tells();
        typing.current = false;
        hears(e);
        later(tells);
      },
    });
    const parts = [...drawn.current.querySelectorAll("*")] as Element[];
    const text: string = drawn.current.textContent ?? "";
    const look = JSON.stringify([text, parts.map((el) => [el.textContent, flatten(given.get(el)?.style)])]);
    const comes = now.look === "";
    const draws = value === undefined ? look !== now.look : own.current.value !== value;
    now.look = look;
    const asked = selection && (now.start !== selection.start || now.end !== selection.end);
    if (asked) Object.assign(now, selection);
    // Plain words and what is chosen in them are one command, which says both when either is another.
    const chooses = asked || (value !== undefined && selection && draws);
    if (ios || comes) {
      if (draws) redraw(text);
      // Nothing can be asked of Android's before it is there: its caret is at the end of its words.
      if (ios && chooses) choose(selection.start, selection.end);
      return;
    }
    if (value !== undefined) {
      if (draws || asked)
        later(
          unlessTyped(() => {
            if (draws) redraw(text);
            if (chooses) choose(selection.start, selection.end);
          }),
        );
      return;
    }
    if (asked) asks(selection.start, selection.end);
    if (draws)
      later(
        unlessTyped(() => redraw(text)),
        lag.ms + lag.words,
      );
  });
  useImperativeHandle(ref, () =>
    Object.assign(native(own.current) as object, {
      isFocused: () => own.current === document.activeElement,
      focus,
      setSelection: asks,
    }),
  );
  return (
    <>
      <span ref={drawn} hidden>
        {value ?? children}
      </span>
      <textarea
        ref={own}
        {...aria(p)}
        placeholder={p.placeholder}
        // biome-ignore lint/a11y/noAutofocus: the stand-in of a field that takes the keyboard as it comes
        autoFocus={p.autoFocus}
        onFocus={(e) => {
          lastField = e.currentTarget;
          p.onFocus?.(press());
        }}
        onBlur={() => letsGo(() => p.onBlur?.(press()))}
      />
    </>
  );
}

/** The app follows the caret of a field others write in too, by the finger that puts it there. */
const followed = (p: Props) => p.children !== undefined || Boolean(p.onTouchEnd && p.onSelectionChange);
function TextInput(props: Props) {
  return followed(props) ? <MarkedInput {...props} /> : <PlainInput {...props} />;
}

function PlainInput({ ref, value, defaultValue, onChangeText, onSubmitEditing, editable = true, ...p }: Props) {
  const own = useRef<Any>(null);
  const letsGo = useLetsGo(own);
  const focus = useAsked(own, Boolean(p.autoFocus));
  useImperativeHandle(ref, () =>
    Object.assign(native(own.current) as object, {
      isFocused: () => own.current === document.activeElement,
      focus,
      clear: () => onChangeText?.(""),
      setSelection: noop,
    }),
  );
  const shared = {
    ...aria(p),
    ref: own,
    value,
    defaultValue,
    placeholder: p.placeholder,
    maxLength: p.maxLength,
    autoFocus: p.autoFocus,
    disabled: !editable,
    onChange: (e: Any) => onChangeText?.(e.target.value),
    onSelect: ({ currentTarget: { selectionStart: start, selectionEnd: end } }: Any) =>
      p.onSelectionChange?.({ nativeEvent: { selection: { start, end } } }),
    onFocus: (e: Any) => {
      lastField = e.currentTarget;
      p.onFocus?.(press());
    },
    onBlur: () =>
      letsGo(() => {
        p.onBlur?.(press());
        p.onEndEditing?.(press());
      }),
    onKeyDown: (e: Any) => {
      if (e.key === "Enter") onSubmitEditing?.({ nativeEvent: { text: e.target.value } });
    },
  };
  return p.multiline ? <textarea {...shared} /> : <input type={p.secureTextEntry ? "password" : "text"} {...shared} />;
}

function ScrollView({ children, refreshControl, stickyHeaderIndices: _s, ...p }: Props) {
  return (
    <View {...p}>
      {refreshControl}
      <ScrollView.Context.Provider value={{ horizontal: Boolean(p.horizontal) }}>
        {children}
      </ScrollView.Context.Provider>
    </View>
  );
}
/** What React Native's own says to what stands in it. */
ScrollView.Context = React.createContext<{ horizontal: boolean } | null>(null);

const part = (value: Any) => (typeof value === "function" ? h(value) : (value ?? null));

function FlatList({ data, renderItem, keyExtractor, ItemSeparatorComponent: _i, ...p }: Props) {
  const items: unknown[] = [...(data ?? [])];
  return (
    <ScrollView {...p}>
      {part(p.ListHeaderComponent)}
      {items.length === 0 ? part(p.ListEmptyComponent) : null}
      {items.map((item, index) => (
        <React.Fragment key={keyExtractor?.(item, index) ?? (item as Props).key ?? index}>
          {renderItem({ item, index, separators: {}, extraData: p.extraData })}
        </React.Fragment>
      ))}
      {part(p.ListFooterComponent)}
    </ScrollView>
  );
}

/** How a view looks now, what moves it included. */
export const styleOf = (el: Element): Props => {
  const { style } = given.get(el) ?? {};
  const all = flatten(style);
  return Object.assign({}, all, ...Object.getOwnPropertySymbols(all).map((key) => all[key as never]()));
};
const flatten = (style: Any): Props =>
  Array.isArray(style) ? Object.assign({}, ...style.map(flatten)) : style && typeof style === "object" ? style : {};

/** Less motion is asked of the phone, so nothing plays in a test unless it says otherwise. */
export const motion = { less: true };
/** A pull down the list on screen, which asks for it again: the system's control, or the list's own (`useBouncePull`). */
let refresh: (() => void) | null = null;
export const pullDown = () => {
  if (refresh) return refresh();
  if (scrollHears.size === 0) throw new Error("nothing on screen reads its list again on a pull");
  // Well past any header: a finger takes the list, brings it down and lets it go.
  const down = { x: 0, y: -600 };
  scroll({ eventName: "onScrollBeginDrag", contentOffset: { x: 0, y: 0 } });
  scroll({ eventName: "onScroll", contentOffset: down });
  scroll({ eventName: "onScrollEndDrag", contentOffset: down, targetContentOffset: down });
};

/** The window taken to another width, as an iPad's is by its corner. */
export const resizeWindow = (width: number) => {
  phone.width = width;
  tell("window");
};
const WINDOW = {
  get width() {
    return phone.width;
  },
  get height() {
    return phone.height;
  },
  scale: 3,
  get fontScale() {
    return phone.fontScale;
  },
};
const listener = () => ({ remove: noop });
/** Who hears Android's Back, the last to ask first. */
const backs: (() => boolean | null | undefined)[] = [];
/** Android's Back pressed; false: nobody took it. */
export const pressBack = () => [...backs].reverse().some((hears) => hears());
/** The person goes back with Android's own gesture or button: what nothing in the app takes closes the sheet in front. */
export const goesBack = () => {
  if (!pressBack()) flickDown();
};

const system = only("Platform", {
  OS: "ios",
  Version: "26.0",
  isPad: false,
  isTV: false,
  constants: {},
  select(o: Props) {
    return o[this.OS as string] !== undefined ? o[this.OS as string] : (o.native ?? o.default);
  },
});

standIn("react-native", () => ({
  View,
  Text,
  Pressable,
  TextInput,
  ScrollView,
  FlatList,
  KeyboardAvoidingView: View,
  RefreshControl: ({ onRefresh }: Props) => {
    useEffect(() => {
      refresh = onRefresh;
      return () => {
        refresh = null;
      };
    });
    return null;
  },
  ActivityIndicator: (p: Props) => <div {...aria(p)} role="progressbar" />,
  Image: (p: Props) => <div {...aria(p)} role={p.accessibilityLabel ? "img" : undefined} />,
  Modal: ({ visible = true, children, ...p }: Props) =>
    visible ? (
      <div {...aria(p)} role="dialog">
        {children}
      </div>
    ) : null,
  StyleSheet: only("StyleSheet", {
    create: (styles: unknown) => styles,
    flatten,
    hairlineWidth: 0.33,
    absoluteFill: {},
  }),
  Platform: system,
  Alert: {
    alert: (title: string, text?: string, buttons: SystemAlert["buttons"] = []) =>
      alerts.set([...alerts.get(), { title, text, buttons }]),
    prompt: (title: string, text?: string, buttons: SystemAlert["buttons"] = []) =>
      alerts.set([...alerts.get(), { title, text, buttons, field: true }]),
  },
  Linking: only("Linking", {
    openURL: async (url: string) => void phone.links.push(url),
    openSettings: async () => void phone.links.push("settings"),
    getInitialURL: async () => null,
    addEventListener: listener,
  }),
  Share: { share: async (what: unknown) => void phone.opened.push(what) },
  findNodeHandle: () => 1,
  Vibration: only("Vibration", {
    vibrate: (_pattern: number | number[], repeat = false) => {
      phone.vibrating = repeat;
    },
    cancel: () => {
      phone.vibrating = false;
    },
  }),
  // Closing it leaves the field it was open on.
  Keyboard: only("Keyboard", {
    dismiss: () => {
      hideKeyboard();
      (document.activeElement as HTMLElement | null)?.blur();
    },
    addListener: hear,
    isVisible: () => now.keyboard,
    metrics: () =>
      now.keyboard ? { screenX: 0, screenY: phone.height - 336, width: phone.width, height: 336 } : undefined,
  }),
  AppState: {
    get currentState() {
      return now.app;
    },
    // Android's window has the touches or another over it does (`tell("app focus")`).
    addEventListener: (what: string, run: (state?: unknown) => void) =>
      hear(what === "change" ? "app" : `app ${what}`, run),
  },
  AccessibilityInfo: only("AccessibilityInfo", {
    announceForAccessibility: (text: string) => void phone.said.push(text),
    isReduceMotionEnabled: async () => motion.less,
    isScreenReaderEnabled: async () => false,
    isReduceTransparencyEnabled: async () => false,
    isDarkerSystemColorsEnabled: async () => false,
    isHighTextContrastEnabled: async () => false,
    getRecommendedTimeoutMillis: async (ms: number) => ms,
    addEventListener: hear,
    sendAccessibilityEvent: (to: HTMLElement, what: string) => void phone.said.push(`${what}: ${to.textContent}`),
  }),
  BackHandler: {
    addEventListener: (_event: string, hears: (typeof backs)[number]) => {
      backs.push(hears);
      return { remove: () => void (backs.includes(hears) && backs.splice(backs.lastIndexOf(hears), 1)) };
    },
    exitApp: noop,
  },
  Dimensions: only("Dimensions", {
    get: (of: string) => (of === "screen" ? { ...WINDOW, ...phone.screen } : WINDOW),
    addEventListener: listener,
  }),
  PixelRatio: only("PixelRatio", {
    get: () => 3,
    getFontScale: () => phone.fontScale,
    roundToNearestPixel: (n: number) => n,
  }),
  Appearance: { getColorScheme: () => "light", setColorScheme: noop, addChangeListener: listener },
  I18nManager: { isRTL: false },
  useWindowDimensions: () => {
    useSyncExternalStore(
      (changed) => hear("window", changed).remove,
      () => phone.width,
    );
    return WINDOW;
  },
  useColorScheme: () => "light",
  processColor: (c: unknown) => c,
}));

// ---------------------------------------------------------------- navigation

type Href = string | { pathname: string; params?: Record<string, string | number | null | undefined> };
/** What `Stacked` holds over its first screen, the top one last, and how it draws them; none: a screen on its own. */
let over: Href[] = [];
let stack: ((over: Href[]) => void) | null = null;
/** Its first screens are up. */
let up = true;
/** The routes `Stacked` draws. */
let routes: string[] = [];
/** Its first screen is the tabs (`layout`). */
let tabbed = false;
const put = (next: Href[]) => {
  if (!stack) return;
  over = next;
  stack(over);
};

/** What holds a screen with something not saved (`usePreventRemove`), `at` its place in the stack (0, the first). */
interface Hold {
  at: number;
  ask: (leaving: { repeat: () => void }) => void;
}
const holds = new Set<Hold>();
/**
 * Takes those screens down, by their places or from one up, once each of them that is held lets go: any way out asks
 * them.
 */
const leaving = (which: number | readonly number[], go: () => void, freed = new Set<Hold>()) => {
  const goes = (at: number) => (typeof which === "number" ? at >= which : which.includes(at));
  const held = [...holds].filter((hold) => goes(hold.at) && !freed.has(hold));
  if (!held.length) return go();
  for (const hold of held) hold.ask({ repeat: () => leaving(which, go, freed.add(hold)) });
};
const open = (to: Href, under: Href[]) => {
  phone.opened.push(to);
  put([...under, to]);
};
/** Back, by the bar's button or the edge's swipe. */
export const back = (screens = 1) =>
  leaving(over.length - screens + 1, () => {
    phone.back++;
    put(over.slice(0, -screens));
  });
const replace = (to: Href) => {
  if (tabbed && !over.some((held) => routed(held, routes)))
    throw new Error(
      `with nothing over the tabs, ${resolveHref(to)} takes their own place, and nothing is left under it`,
    );
  leaving(over.length, () => open(to, over.slice(0, -1)));
};
/**
 * Down to the last screen of this link's route, which gets its parameters. One the stack doesn't hold takes the top
 * one's place; one the test doesn't draw is a tab's root, under them all.
 */
const dismissTo = (to: Href) => {
  const routeOf = (link: Href) => routed(link, routes)?.route ?? pathOf(link);
  const at = over.findLastIndex((held) => routeOf(held) === routeOf(to));
  if (at < 0 && routed(to, routes)) return replace(to);
  leaving(at < 0 ? 0 : at + 2, () => open(to, over.slice(0, Math.max(at, 0))));
};

/** What the router knows a screen of `Stacked` by. */
const keyOf = (to: Href, i: number) => `${i} ${resolveHref(to)}`;
/** A screen in `Stacked`: its place, whether it is the one on top, and its own address parameters. */
const Placed = React.createContext<{ at: number; top: boolean; params?: Record<string, string> } | null>(null);
const useOnTop = () => React.useContext(Placed)?.top ?? true;
const { IsFocusedContext } = await import("expo-router/build/react-navigation/core/useIsFocused");
/** Whether the screen has the focus: on top of its stack, with nothing over the app's. */
const useFocus = () => {
  const inApp = useSyncExternalStore(
    (changed) => hear("screen", changed).remove,
    () => now.focused,
  );
  const top = useOnTop();
  // A part of the app that says by itself when it is in front: the list beside its page, in columns.
  return (React.useContext(IsFocusedContext) as boolean | undefined) ?? (top && inApp);
};
/** Heard, as the navigation's own is: nothing is drawn as the focus comes and goes. */
const useFocusEffect = (effect: () => (() => void) | undefined) => {
  // A part of the app that says by itself when it is in front: the list beside its page, in columns.
  const own = React.useContext(NavigationContext);
  const top = useOnTop() || Boolean(own);
  useEffect(() => {
    let undo: (() => void) | undefined;
    let on = false;
    const follow = () => {
      if (on === (own ? own.isFocused() : top && now.focused)) return;
      on = !on;
      if (on) undo = effect();
      else undo?.();
    };
    follow();
    const deaf = own
      ? ["focus", "blur"].map((event) => own.addListener(event, follow))
      : [hear("screen", follow).remove];
    return () => {
      for (const stop of deaf) stop();
      if (on) undo?.();
    };
  }, [effect, top, own]);
};
const useParams = () => {
  const first = useSyncExternalStore(
    (changed) => hear("params", changed).remove,
    () => phone.params,
  );
  return React.useContext(Placed)?.params ?? first;
};
/** Changes the parameters of the screen on top, those of its path too. */
const setParams = (params: Record<string, string | undefined>) => {
  const top = over.at(-1);
  if (top) {
    const is = routed(top, routes);
    const now = is?.params ?? Object.fromEntries(new URLSearchParams(resolveHref(top).split("?")[1]));
    const next: Record<string, string> = JSON.parse(JSON.stringify({ ...now, ...params }));
    return put([...over.slice(0, -1), { pathname: is?.route ?? pathOf(top), params: next }]);
  }
  phone.params = JSON.parse(JSON.stringify({ ...phone.params, ...params }));
  tell("params");
};
const pathOf = (to: Href) => resolveHref(to).split("?")[0] as string;
/** The route of `routes` a link opens, and what it reads from the link: its path's parts and the query, as text. */
function routed(to: Href, routes: string[]) {
  const [path = "", query] = resolveHref(to).split("?");
  for (const route of routes.toSorted((a, b) => Number(a.includes("[")) - Number(b.includes("[")))) {
    const names = [...route.matchAll(/\[(\w+)\]/g)].map((m) => m[1] as string);
    const parts = new RegExp(`^${route.replace(/\[\w+\]/g, "([^/]+)")}$`).exec(path)?.slice(1);
    if (!parts) continue;
    const params = Object.fromEntries(new URLSearchParams(query));
    for (const [i, name] of names.entries()) params[name] = decodeURIComponent(parts[i] as string);
    return { route, params };
  }
}
interface StackedRoute {
  key: string;
  name: string;
  params?: object | undefined;
}
/** What the router hands whoever lays its stack out (`Stack`'s `layout`), as far as the app's own reads it. */
interface StackedLayout {
  state: { index: number; routes: StackedRoute[] };
  descriptors: Record<string, { render: () => ReactNode }>;
  navigation: {
    dispatch: (action: { type: string; payload: object; source?: string; target?: string }) => void;
    emit: (event: { type: string; target?: string }) => void;
    isFocused: () => boolean;
    getState: () => StackedLayout["state"] & { key: string; routeNames: readonly string[] };
  };
  children: ReactNode;
}
/** The stack as the system has it: the screens it is handed, each covering the one before. */
function Handed({ state, descriptors }: Pick<StackedLayout, "state" | "descriptors">) {
  return state.routes.map(({ key }, i) => {
    const screen = descriptors[key]?.render() as ReactElement;
    return (
      <div key={screen.key} hidden={i < state.index}>
        {screen}
      </div>
    );
  });
}

/**
 * A flow's screens as the phone stacks them: what one pushes covers it, its state kept, and back uncovers it. `screens`:
 * each by its route's path; one that isn't there is only told (`phone.opened`). `starts`: the app starts with these
 * over the first, and its router says that nothing can be dismissed until they are up. `layout`: the stack's own, the
 * first screen the tabs.
 */
export function Stacked({
  first,
  screens,
  starts = [],
  layout,
}: {
  first: ReactNode;
  screens: Record<string, ComponentType>;
  starts?: Href[];
  layout?: (stack: StackedLayout) => ReactNode;
}) {
  const [links, setLinks] = useState(starts);
  useLayoutEffect(() => {
    stack = setLinks;
    routes = Object.keys(screens);
    tabbed = layout !== undefined;
    over = starts;
    up = starts.length === 0;
    return () => {
      stack = null;
      routes = [];
      tabbed = false;
      over = [];
    };
  }, []);
  useEffect(() => {
    up = true;
  }, []);
  const drawn = links.flatMap((to, i) => {
    const { route, params } = routed(to, Object.keys(screens)) ?? {};
    const Screen = route && screens[route];
    if (!Screen) return [];
    // As the router's: another link opened in its place is another screen of the stack.
    const is = { key: keyOf(to, i), name: route.slice(1), params };
    return [{ key: `${i} ${route}`, at: i + 1, params, to, is, ui: <Screen /> }];
  });
  const tabs = { key: "first", name: "(tabs)" };
  const descriptors = Object.fromEntries(
    [{ key: "first", at: 0, is: tabs, ui: first, params: undefined }, ...drawn].map(
      ({ key, ui, is, at, params }, i) => {
        const screen = (
          <Placed key={key} value={{ at, params, top: i === drawn.length }}>
            <NavigationRouteContext value={layout && is}>{ui}</NavigationRouteContext>
          </Placed>
        );
        return [is.key, { render: () => screen }];
      },
    ),
  );
  const state = {
    stale: false,
    key: "main",
    index: drawn.length,
    routes: [tabs, ...drawn.map((d) => d.is)],
    routeNames: [tabs.name, ...Object.keys(screens).map((route) => route.slice(1))],
  };
  const handed = <Handed state={state} descriptors={descriptors} />;
  if (!layout) return handed;
  // As the router's: a state given in parts is left out.
  const reset = (to: Partial<typeof state>) => {
    if (to.stale !== false || to.key !== state.key || !to.routeNames) return;
    const stays = (d: (typeof drawn)[number]) => to.routes?.some((r) => r.key === d.is.key) ?? false;
    const gone = drawn.filter((d) => !stays(d)).map((d) => d.at);
    leaving(gone, () => put(drawn.filter(stays).map((d) => d.to)));
  };
  // One screen by its key, wherever it is in the stack by now; one that is gone is nothing to take.
  const drop = (key: string | undefined) => {
    const at = over.findIndex((to, i) => keyOf(to, i) === key);
    if (at >= 0) leaving([at + 1], () => put(over.toSpliced(at, 1)));
  };
  return layout({
    state,
    descriptors,
    navigation: {
      dispatch: ({ type, payload, source }) => (type === "POP" ? drop(source) : reset(payload)),
      emit: ({ type, target }) => tell(`${type} ${drawn.find((d) => d.is.key === target)?.at}`),
      isFocused: () => now.focused,
      getState: () => state,
    },
    children: handed,
  });
}

const router = only("router", {
  push: (to: Href) => open(to, over),
  navigate: (to: Href) => open(to, over),
  replace,
  dismissTo,
  back: () => back(),
  dismiss: (screens = 1) => back(screens),
  dismissAll: () => back(over.length || 1),
  canGoBack: () => true,
  canDismiss: () => up,
  setParams,
});

/** The system's menu: its choices are there once its button is pressed, until one is picked. */
function Menu({ name, disabled, children }: { name: string; disabled?: boolean | undefined; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" aria-label={name} aria-haspopup="menu" disabled={disabled} onClick={() => setOpen(!open)} />
      {open ? (
        // biome-ignore lint: a pick, on any choice in it, closes the menu
        <div role="menu" onClick={() => setOpen(false)}>
          {children}
        </div>
      ) : null}
    </>
  );
}

interface BarItem {
  type: string;
  title?: string;
  label?: string;
  subtitle?: string;
  accessibilityLabel?: string;
  labelStyle?: object;
  disabled?: boolean;
  onPress?: () => void;
  element?: ReactNode;
  menu?: { items: BarItem[]; multiselectable?: boolean };
  items?: BarItem[];
  multiselectable?: boolean;
}
/** A menu of the bar. The system ticks the last row picked of one that isn't said to hold several choices. */
function BarMenu({ name, disabled, menu }: { name: string; disabled?: boolean | undefined; menu: Props }) {
  const [last, setLast] = useState<Record<string, string>>({});
  const rows = ({ items, multiselectable }: Props, group: string): ReactNode =>
    items.map(({ title, label, subtitle, disabled: off, onPress, ...row }: BarItem, i: number) => {
      const said = title || label || "";
      const key = `${group} ${i} ${said}`;
      if (row.items) return <React.Fragment key={key}>{rows(row, key)}</React.Fragment>;
      const picks = () => {
        setLast({ ...last, [group]: key });
        onPress?.();
      };
      return (
        <MenuRow
          key={key}
          on={!multiselectable && last[group] === key ? true : undefined}
          disabled={off}
          onPick={picks}
        >
          {said}
          {subtitle}
        </MenuRow>
      );
    });
  return (
    <Menu name={name} disabled={disabled}>
      {rows(menu, "")}
    </Menu>
  );
}
function BarItems({ items }: { items: BarItem[] }) {
  return items.map((item, i) => {
    const name = item.accessibilityLabel || item.title || item.label || "";
    const key = `${i} ${name}`;
    if (item.type === "custom") return <React.Fragment key={key}>{item.element}</React.Fragment>;
    if (item.menu) return <BarMenu key={key} name={name} disabled={item.disabled} menu={item.menu} />;
    return (
      // One whose words have a color of their own is off for whoever looks at it: the system isn't told, so it is pressed.
      <button
        key={key}
        type="button"
        disabled={item.disabled}
        {...(item.labelStyle ? { "aria-disabled": true } : {})}
        onClick={() => item.onPress?.()}
      >
        {name}
      </button>
    );
  });
}
/** What the bar drawn last was told: as any of it changes, the system is given its items again. */
let barTold: Props = {};
export const barOptions = (): Readonly<Props> => barTold;
/** A screen's native bar: its title a heading, its items buttons and menus. */
function Bar({ options: o = {} }: { options?: Props }) {
  useEffect(() => {
    barTold = o;
  }, [o]);
  const slot = (render: Any) => (typeof render === "function" ? render({}) : null);
  return (
    <div data-bar="" data-tint={o.headerTintColor}>
      {slot(o.headerLeft)}
      <BarItems items={o.unstable_headerLeftItems?.({}) ?? []} />
      {o.headerTitle && typeof o.headerTitle === "function" ? slot(o.headerTitle) : o.title ? <h1>{o.title}</h1> : null}
      {slot(o.headerRight)}
      <BarItems items={o.unstable_headerRightItems?.({}) ?? []} />
    </div>
  );
}
const inContext = (name: string) => Object.assign(React.createContext<Any>(undefined), { displayName: name });
const NavigationContext = inContext("Navigation");
const NavigationRouteContext = inContext("NavigationRoute");
/** What the screen has the system draw round it, as it last said it (`navigation.setOptions`). */
let said: Props = {};
export const screenOptions = (): Readonly<Props> => said;
const barChanged = new Set<() => void>();
const setBar = (options: Props) => {
  said = { ...said, ...options };
  for (const changed of barChanged) changed();
};
const useSaid = () =>
  useSyncExternalStore(
    (changed) => {
      barChanged.add(changed);
      return () => void barChanged.delete(changed);
    },
    () => said,
  );
/**
 * The bar a screen sets through `navigation.setOptions`, and a route sheet's own head. A peek at a screen has none:
 * only what the screen draws.
 */
export function ScreenBar() {
  const options = useSaid();
  useEffect(
    () => () => {
      said = {};
    },
    [],
  );
  return Object.keys(options).length && !now.peeking ? (
    <>
      <Bar options={options} />
      {typeof options.header === "object" ? options.header : null}
    </>
  ) : null;
}
/** What a route sheet keeps under what it scrolls. */
export function ScreenFoot() {
  const { footer } = useSaid();
  return typeof footer === "object" && !now.peeking ? footer : null;
}
/** The one navigation every screen asks for, for a test that opens a screen with nothing under it. */
export const navigation = only("navigation", {
  setOptions: (options: Props) => queueMicrotask(() => setBar(options)),
  addListener: (event: string, run: () => void) => hear(event, run).remove,
  dispatch: ({ type }: { type: string }) => {
    if (type !== "DISMISS" && type !== "POP_TO") return;
    phone.back++;
    tell("sheet closed");
  },
  dispatchSync: noop,
  setParams,
  goBack: router.back,
  getParent: () => undefined,
  getState: () => ({ routes: [{ key: "under", name: "under" }], index: 0 }),
  isFocused: () => now.focused,
  canGoBack: () => true,
});
standIn("expo-router", () => ({
  router,
  useRouter: () => router,
  useLocalSearchParams: useParams,
  useGlobalSearchParams: useParams,
  usePathname: () =>
    useSyncExternalStore(
      (changed) => hear("screen", changed).remove,
      () => now.path,
    ),
  useSegments: () => [],
  useRoute: () => ({ key: "screen", name: "screen", params: useParams() }),
  // In `Stacked`, what the system tells one screen alone too: `tell("sheetWillDismiss 1")`, by its place.
  useNavigation: () => {
    const at = React.useContext(Placed)?.at;
    return React.useMemo(() => {
      if (at === undefined) return navigation;
      const addListener = (event: string, run: () => void) => {
        const hears = [hear(event, run), hear(`${event} ${at}`, run)];
        return () => hears.forEach((h) => void h.remove());
      };
      return only("navigation", { ...navigation, addListener });
    }, [at]);
  },
  useRootNavigationState: () => ({ routes: [], index: 0 }),
  useIsFocused: useFocus,
  useIsPreview: () => now.peeking,
  useFocusEffect,
  usePreventRemove: (on: boolean, ask: Hold["ask"]) => {
    const at = React.useContext(Placed)?.at ?? 0;
    // One for the screen's life: drawn again between the question and its answer, it is still the one that let go.
    const own = useRef<Hold>({ at, ask }).current;
    useEffect(() => {
      Object.assign(own, { at, ask });
      if (!on) return;
      holds.add(own);
      return () => void holds.delete(own);
    });
    return useCallback(() => void holds.delete(own), [own]);
  },
  Redirect: ({ href }: Props) => {
    useEffect(() => router.replace(href), [href]);
    return null;
  },
  // Its press is its row's own; its menu's actions are the row's `accessibilityActions` too.
  Link: Object.assign(({ children }: Props) => <>{children}</>, {
    Trigger: ({ children }: Props) => <>{children}</>,
    Preview: nothing,
    Menu: nothing,
    MenuAction: nothing,
  }),
  Stack: Object.assign(({ children }: Props) => <>{children}</>, { Screen: Bar }),
  ThemeProvider: ({ children }: Props) => <>{children}</>,
  DarkTheme: { colors: {} },
  DefaultTheme: { colors: {} },
}));
standIn("expo-router/react-navigation", () => ({
  TabActions: { jumpTo: (name: string) => ({ type: "JUMP_TO", payload: { name } }) },
  useFocusEffect,
  useHeaderHeight: () => 0,
  HeaderHeightContext: inContext("HeaderHeight"),
  NavigationContext,
  NavigationRouteContext,
}));
standIn("expo-router/build/link/preview/native", () => ({
  NativeLinkPreview: View,
  NativeLinkPreviewContent: nothing,
  NativeLinkPreviewAction: nothing,
}));

/** SwiftUI's views (iOS), as far as a menu of actions and a bar button need them. */
const MODIFIERS = ["accessibilityLabel", "disabled", "onTapGesture"];
const LOOKS = ["accessibilityAddTraits", "accessibilityRemoveTraits", "background", "buttonStyle", "contentShape"];
const LOOKS_MORE = ["font", "foregroundStyle", "frame", "glassEffect", "imageScale", "menuIndicator", "menuStyle"];
standIn("@expo/ui/swift-ui/modifiers", () => ({
  ...Object.fromEntries(MODIFIERS.map((name) => [name, (value: unknown) => ({ [name]: value })])),
  ...Object.fromEntries([...LOOKS, ...LOOKS_MORE, "opacity"].map((name) => [name, () => ({})])),
  shapes: inert,
}));
const modified = (p: Props): Props => Object.assign({}, ...(p.modifiers ?? []));
standIn("@expo/ui/swift-ui", () => ({
  Host: View,
  HStack: View,
  VStack: View,
  Section: View,
  Label: View,
  Text,
  Spacer: nothing,
  Image: (p: Props) => {
    const { accessibilityLabel, onTapGesture } = modified(p);
    return accessibilityLabel ? (
      <button type="button" aria-label={accessibilityLabel} disabled={!onTapGesture} onClick={() => onTapGesture()} />
    ) : null;
  },
  Button: (p: Props) => (
    <button
      type="button"
      aria-label={modified(p).accessibilityLabel ?? p.label}
      disabled={modified(p).disabled}
      onClick={() => p.onPress?.()}
    >
      {p.label}
      {p.children}
    </button>
  ),
  // One of several ways, in a menu: the one in effect has the system's check.
  Toggle: (p: Props) => (
    <MenuRow
      said={p.label}
      on={Boolean(p.isOn)}
      disabled={modified(p).disabled}
      onPick={() => p.onIsOnChange?.(!p.isOn)}
    />
  ),
  Menu: (p: Props) => <Menu name={modified(p).accessibilityLabel}>{p.children}</Menu>,
}));

/** Compose's menu (Android): its rows are there while it is open. */
const inside = ({ children }: Props) => <>{children}</>;
const MENU_PARTS = {
  Items: inside,
  LeadingIcon: nothing,
  SelectedLeadingIcon: nothing,
  Text: inside,
  TrailingContent: nothing,
};
/** A window of its own over the app, from where it stands. One that takes the focus takes the keyboard down. */
function ComposeMenu({ expanded, onDismissRequest, properties, children }: Props) {
  const takesFocus = properties?.focusable !== false;
  useEffect(() => {
    if (!expanded || !takesFocus || !now.keyboard) return;
    hideKeyboard();
    tell("keyboardDidHide");
  }, [expanded, takesFocus]);
  useEffect(() => {
    if (!expanded) return;
    systemMenu.set({ rows: children, leave: onDismissRequest });
    return () => systemMenu.set(null);
  });
  return null;
}
const ComposeRow = ({ enabled, selected, onClick, children }: Props) => (
  <MenuRow on={selected} disabled={enabled === false} onPick={onClick}>
    {children}
  </MenuRow>
);
standIn("@expo/ui/jetpack-compose", () => ({
  Host: View,
  // A row's name and the line under it, said as a list's row says them.
  Column: ({ children }: Props) => (
    <>{React.Children.toArray(children).flatMap((line, i) => (i > 0 ? [", ", line] : [line]))}</>
  ),
  HorizontalDivider: nothing,
  RNHostView: nothing,
  Text: ({ children }: Props) => <span>{children}</span>,
  DropdownMenu: Object.assign(ComposeMenu, MENU_PARTS),
  DropdownMenuItem: Object.assign(ComposeRow, MENU_PARTS),
  SelectableDropdownMenuItem: Object.assign((p: Props) => <ComposeRow {...p} />, MENU_PARTS),
}));
standIn("@expo/ui/jetpack-compose/modifiers", () => ({ fillMaxSize: () => ({}), padding: () => ({}) }));

/**
 * A native sheet: on screen between `present` and `dismiss`, or as it mounts (`initialDetentIndex`). As the system's,
 * one leaving takes a moment: a sheet that presents as it mounts waits for it, a `present()` made meanwhile shows
 * nothing. `phone.noSheets`: the system presents none.
 */
const sheetsUp = new Set<TrueSheet>();
/** The person flicks the sheet on top down: one that may not go like that hears of it. */
export const flickDown = () => {
  const top = [...sheetsUp].at(-1);
  if (top?.props.dismissible === false) top.props.onDismissAttempt?.({ nativeEvent: {} });
  else void top?.dismiss();
};
let sheetGone = Promise.resolve();
let sheetLeaving = false;
class TrueSheet extends React.Component<Props, { up: boolean }> {
  override state = { up: false };
  override componentDidMount() {
    if ((this.props.initialDetentIndex ?? -1) >= 0) void sheetGone.then(this.show);
  }
  override componentWillUnmount() {
    sheetsUp.delete(this);
  }
  show = () => {
    sheetsUp.add(this);
    this.setState({ up: true }, () => this.props.onDidPresent?.({ nativeEvent: {} }));
  };
  present = async () => {
    if (phone.noSheets) throw new Error("no window to present from");
    if (!sheetLeaving) this.show();
  };
  resize = async () => {};
  dismiss = async () => {
    if (!this.state.up) return;
    this.props.onWillDismiss?.({ nativeEvent: {} });
    sheetLeaving = true;
    sheetGone = new Promise((gone) =>
      setTimeout(() => {
        sheetLeaving = false;
        sheetsUp.delete(this);
        this.setState({ up: false }, () => this.props.onDidDismiss?.({ nativeEvent: {} }));
        gone();
      }, 0),
    );
    await sheetGone;
  };
  override render() {
    if (!this.state.up) return null;
    return (
      <div role="dialog">
        {part(this.props.header)}
        {this.props.children}
        {part(this.props.footer)}
      </div>
    );
  }
}
standIn("@lodev09/react-native-true-sheet", () => ({
  TrueSheet,
  TrueSheetOverlay: ({ children }: Props) => <>{children}</>,
}));
standIn("@lodev09/react-native-true-sheet/navigation/expo-router", () => ({
  useTrueSheetNavigation: () => navigation,
}));

// ---------------------------------------------------------------- movement: everything stands where it ends

const shared = (start: unknown) => {
  const box = {
    value: start,
    get: () => box.value,
    set: (next: unknown) => {
      box.value = typeof next === "function" ? next(box.value) : next;
    },
    modify: (change: (now: unknown) => unknown) => {
      box.value = change(box.value);
    },
    addListener: noop,
    removeListener: noop,
  };
  return box;
};
const useShared = (start: unknown) => useState(() => shared(typeof start === "function" ? start() : start))[0];
/** An animation is where it ends, and says it finished. */
const ends = (to: unknown, _how?: unknown, done?: (finished: boolean) => void) => {
  if (typeof _how === "function") _how(true);
  else done?.(true);
  return to;
};
/** What follows an animated value, asked to look again (`animate`): the UI thread's next frame. */
const reactions = new Set<{ read: () => unknown; react: (now: unknown, was: unknown) => void; was: unknown }>();
export const animate = () => {
  for (const reaction of reactions) {
    const now = reaction.read();
    if (now === reaction.was) continue;
    const { was } = reaction;
    reaction.was = now;
    reaction.react(now, was);
  }
};
/** What the UI thread does at every frame while the app has it on (`useFrameCallback`): a test lets so many go by. */
const everyFrame = new Set<{ tick: (frame: { timeSincePreviousFrame: number }) => void }>();
export const frames = (count: number, each = 16) => {
  for (let i = 0; i < count; i++) for (const { tick } of [...everyFrame]) tick({ timeSincePreviousFrame: each });
};
/** Where a scroll view was sent from the UI thread. */
export const scrolled: { x: number; y: number }[] = [];
const scrollHears = new Map<(event: Props) => void, string[]>();
/** Sends a list's `event` to what listens to it on the UI thread, as the phone would: gives how many heard it. */
export const scroll = (event: Props) => {
  const heard = [...scrollHears].filter(([, names]) => names.includes(event.eventName));
  for (const [run] of heard) run(event);
  animate();
  return heard.length;
};
/** Whether Reanimated ends what moves at once: as the phone was when the app opened, until the app tells it otherwise. */
let toldStill: boolean | null = null;
function ReducedMotionConfig({ mode }: Props) {
  useEffect(() => {
    toldStill = mode === "always";
    return () => {
      toldStill = null;
    };
  }, [mode]);
  return null;
}
/** As the library's: with several children each gets a wrapper of its own, so the last one left is drawn all over. */
function LayoutAnimationConfig({ skipExiting, children }: Props): ReactNode {
  if (!skipExiting || React.Children.count(children) < 2) return children;
  return React.Children.map(children, (child) => <LayoutAnimationConfig skipExiting>{child}</LayoutAnimationConfig>);
}
/**
 * An animated part is its own plain one. One that comes in with an entrance while nothing is to move isn't drawn:
 * Android can leave it at the opacity of 0 its fade starts from. The app gives none then (`src/ui/entrances.ts`).
 */
const animated = (Part: (props: Props) => ReactNode) =>
  function AnimatedPart(props: Props) {
    const [lost] = useState(() => (toldStill ?? motion.less) && Boolean(props.entering));
    return lost ? null : <Part {...props} />;
  };
const Animated = {
  View: animated(View),
  Text: animated(Text),
  ScrollView: animated(ScrollView),
  FlatList: animated(FlatList),
  Image: nothing,
  createAnimatedComponent: (c: unknown) => c,
};
standIn("react-native-reanimated", () => ({
  default: Animated,
  ...Animated,
  useSharedValue: useShared,
  makeMutable: shared,
  useDerivedValue: (compute: () => unknown) => ({
    get value() {
      return compute();
    },
    get: () => compute(),
  }),
  // Worked out when a test asks (`styleOf`): it stands beside what the view is given. A view just drawn has the one it
  // was drawn with, and one there already what the UI thread last heard of (`screenFirst`).
  useAnimatedStyle: (now: () => Props) => {
    const [own] = useState(() => ({ key: Symbol(), now }));
    useEffect(() =>
      onUI(() => {
        own.now = now;
      }),
    );
    return { [own.key]: () => own.now() };
  },
  useAnimatedProps: () => ({}),
  // Its view is there from the start.
  useAnimatedRef: () => useState(() => ({ current: null, observe: (seen: (tag: number) => unknown) => seen(1) }))[0],
  useAnimatedReaction: (read: () => unknown, react: (now: unknown, was: unknown) => void) => {
    const [own] = useState(() => ({ read, react, was: null }));
    useEffect(() => void Object.assign(own, { read, react }));
    useEffect(() => {
      reactions.add(own);
      return () => void reactions.delete(own);
    }, [own]);
  },
  // What it moves is heard at the next frame a test `animate`s.
  useAnimatedScrollHandler: (hears: Any) => (e: Any) =>
    (typeof hears === "function" ? hears : (hears.onScroll ?? noop))(e.nativeEvent ?? e, {}),
  useEvent: (run: (event: Props) => void, names: string[]) =>
    useState(() => ({
      workletEventHandler: {
        registerForEvents: () => void scrollHears.set(run, names),
        unregisterFromEvents: () => void scrollHears.delete(run),
      },
    }))[0],
  useFrameCallback: (tick: (frame: { timeSincePreviousFrame: number }) => void, starts = true) => {
    const [own] = useState(() => ({ tick }));
    own.tick = tick;
    const setActive = (on: boolean) => void (on ? everyFrame.add(own) : everyFrame.delete(own));
    useEffect(() => {
      setActive(starts);
      return () => setActive(false);
    }, []);
    return useState(() => ({ setActive, isActive: starts }))[0];
  },
  useScrollOffset: () => useShared(0),
  useReducedMotion: () => motion.less,
  ReducedMotionConfig,
  LayoutAnimationConfig,
  withTiming: ends,
  withSpring: ends,
  withDecay: () => 0,
  // One of the app's own (`withScroll`): run through at once, from where the value it is given to stands.
  defineAnimation: (_start: unknown, make: () => Any) => (value: unknown) => {
    const moving = make();
    moving.onStart(moving, value, 0);
    for (let now = 0; !moving.onFrame(moving, now) && now < 60_000; now += 16);
    moving.callback?.(true);
    return moving.current;
  },
  withDelay: (_ms: number, to: unknown) => to,
  withSequence: (...to: unknown[]) => to.at(-1),
  withRepeat: (to: unknown) => to,
  cancelAnimation: noop,
  scrollTo: (_view: unknown, x: number, y: number) => void scrolled.push({ x, y }),
  setNativeProps: noop,
  measure: () => null,
  interpolate: () => 0,
  interpolateColor: () => "transparent",
  runOnJS: (f: unknown) => f,
  cubicBezier: () => "ease",
  css: { create: (styles: unknown) => styles, keyframes: (frames: unknown) => frames },
  Extrapolation: { CLAMP: "clamp" },
  ReduceMotion: { Never: "never", System: "system", Always: "always" },
  ...inertAll(["Easing", "FadeIn", "FadeOut", "FadeInUp", "FadeInDown", "FadeInRight", "FadeOutRight", "FadeOutUp"]),
  ...inertAll(["LinearTransition", "SlideInDown", "SlideOutDown", "Keyframe"]),
}));
/** What the UI thread tells the app's own, which hears it at once unless it is `busy`. */
let waiting: (() => void)[] | null = null;
/** The app's thread stops hearing the UI's: what it gives back lets it hear all of it, in order. */
export const busy = () => {
  const kept: (() => void)[] = [];
  waiting = kept;
  return () => {
    waiting = null;
    for (const hear of kept) hear();
  };
};
/** What the app's own tells the UI thread, which takes it in at once unless the screen comes first (`screenFirst`). */
let untaken: (() => void)[] | null = null;
/** What the app draws is on the screen before the UI thread takes in what it was told: what this gives back lets it. */
export const screenFirst = () => {
  const kept: (() => void)[] = [];
  untaken = kept;
  return () => {
    untaken = null;
    for (const take of kept) take();
  };
};
const onUI = (take: () => void) => (untaken ? void untaken.push(take) : take());
standIn("react-native-worklets", () => ({
  scheduleOnRN: (f: (...args: unknown[]) => void, ...args: unknown[]) =>
    waiting ? void waiting.push(() => f(...args)) : f(...args),
  scheduleOnUI: (f: (...args: unknown[]) => void, ...args: unknown[]) => onUI(() => f(...args)),
}));

const gesture = () => ({});
/** However gestures share a part (one before another, at once, the first to start), each of them is on it. */
const together = (...all: Props[]) => ({ all });
/** One made by `Gesture.Pan()` and the like, which nothing reads yet: a test that drags or holds it fails by its name. */
const unread = only("Gesture", {});
const alone = (gesture: Props): Props[] =>
  gesture === inert ? [{ pan: unread, hold: unread }] : gesture.all ? gesture.all.flatMap(alone) : [gesture];
/** The pans on each part a finger can hold or drag, as the app set them up, by the element around that part. */
export const pans = new WeakMap<Element, Props[]>();
/** The long presses on each part that has its own, by the same element, and its taps and pinches. */
export const longPresses = new WeakMap<Element, Props[]>();
export const taps = new WeakMap<Element, Props[]>();
export const pinches = new WeakMap<Element, Props[]>();
const GESTURES = { pan: pans, hold: longPresses, tap: taps, pinch: pinches };
/** The gestures the app ended itself with the finger still down, by the tag each is told as it begins (`rest`). */
export const ended = new Set<number>();
/** The app has the gesture on (`enabled`, a value or one of the UI thread's). */
export const isOn = ({ enabled }: Props) => (enabled?.get ? enabled.get() : enabled) !== false;
/** What a finger that lands on this part begins of its long presses, the innermost first. */
export const holdsUnder = (el: Element) => gesturesOf(longPresses, el).filter((one) => one !== unread && isOn(one));
/** Those of a kind (`pans`, `longPresses`) on this part and on what holds it, the innermost first. */
export function gesturesOf(kind: WeakMap<Element, Props[]>, el: Element) {
  const found: Props[] = [];
  for (let at = el.closest("[data-gesture]"); at; at = at.parentElement?.closest("[data-gesture]") ?? null)
    found.push(...(kind.get(at) ?? []));
  return found;
}
function GestureDetector({ gesture, children }: Props) {
  const own = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!own.current) return;
    const each = alone(gesture);
    for (const [kind, on] of Object.entries(GESTURES))
      on.set(
        own.current,
        each.flatMap((one) => one[kind] ?? []),
      );
  });
  return (
    <div ref={own} data-gesture="">
      {children}
    </div>
  );
}
standIn("react-native-gesture-handler", () => ({
  GestureDetector,
  GestureHandlerRootView: View,
  ScrollView,
  Gesture: inert,
  usePanGesture: (pan: Props) => ({ pan }),
  useTapGesture: (tap: Props) => ({ tap }),
  useLongPressGesture: (hold: Props) => ({ hold }),
  usePinchGesture: (pinch: Props) => ({ pinch }),
  useManualGesture: gesture,
  useNativeGesture: gesture,
  useExclusiveGestures: together,
  useSimultaneousGestures: together,
  useCompetingGestures: together,
  GestureStateManager: { fail: (tag: number) => void ended.add(tag) },
}));
standIn("react-native-gesture-handler/ReanimatedSwipeable", () => ({
  default: ({ children, renderLeftActions, renderRightActions }: Props) => (
    <div>
      {renderLeftActions?.(shared(0), shared(0), { close: noop })}
      {children}
      {renderRightActions?.(shared(0), shared(0), { close: noop })}
    </div>
  ),
  SwipeDirection: { LEFT: "left", RIGHT: "right" },
}));

// ---------------------------------------------------------------- drawings: nothing to read in them

const SKIA = ["Path", "Group", "Picture", "Rect", "Fill", "LinearGradient", "Shader", "Image", "DashPathEffect"];
const SKIA_MORE = ["RoundedRect", "Mask", "Circle", "Blur", "Line", "SweepGradient", "ImageShader"];
const SKIA_VALUES = ["Skia", "createPicture", "vec", "rect", "rrect", "ImageFormat", "FilterMode", "MipmapMode"];
const SKIA_ENUMS = [
  "PaintStyle",
  "ClipOp",
  "TileMode",
  "AlphaType",
  "ColorType",
  "StrokeCap",
  "StrokeJoin",
  "BlendMode",
];
const readers = new Set<() => void>();
let behind = false;
/** Skia reads what a canvas holds in its own time: on a busy phone (`wait`) long after the screen has the canvas. */
export const canvases = {
  wait: () => {
    behind = true;
  },
  read: () => {
    behind = false;
    for (const reader of readers) reader();
  },
};
const readsIt = (reader: () => void) => {
  readers.add(reader);
  return () => void readers.delete(reader);
};
/** Its drawings show nothing, but a component among them runs. `data-canvas`: it is there, with something drawn in it. */
const Canvas = ({ children }: Props) =>
  useSyncExternalStore(readsIt, () => behind) ? null : <div data-canvas="">{children}</div>;
standIn("@shopify/react-native-skia", () => ({
  Canvas,
  ...Object.fromEntries([...SKIA, ...SKIA_MORE].map((name) => [name, nothing])),
  ...inertAll([...SKIA_VALUES, ...SKIA_ENUMS, "makeImageFromView", "usePathValue"]),
}));
const SVG = ["Path", "Rect", "G", "Defs", "Circle", "ClipPath", "Line", "Ellipse", "Polygon", "LinearGradient", "Stop"];
standIn("react-native-svg", () => ({
  default: nothing,
  Svg: nothing,
  SvgXml: nothing,
  ...Object.fromEntries(SVG.map((name) => [name, nothing])),
}));
/** `data-picture`: what it loads and how, as no one reads it on the screen. */
const Picture = ({ ref, source, cachePolicy, recyclingKey, transition, ...p }: Props) => (
  <div
    ref={useNative(ref, p)}
    {...aria(p)}
    role={p.accessibilityLabel ? "img" : undefined}
    data-picture={JSON.stringify({ source, cachePolicy, recyclingKey, transition })}
  />
);
standIn("expo-image", () => ({
  Image: Object.assign(Picture, {
    prefetch: async () => true,
    clearMemoryCache: noop,
    getCachePathAsync: async () => null,
  }),
  useImage: () => null,
}));
standIn("expo-linear-gradient", () => ({ LinearGradient: View }));
standIn("expo-blur", () => ({ BlurView: View }));
/** `first`, among what it was given (`given`): what the system was asked for as it was first drawn. */
function GlassView(p: Props) {
  const [first] = useState(p.glassEffectStyle);
  return <View {...p} first={first} />;
}
standIn("expo-glass-effect", () => ({ GlassView, isLiquidGlassAvailable: () => true }));

// ---------------------------------------------------------------- the window and the keyboard

/** The status bar and the home indicator: none, unless what is drawn takes some of it for itself. */
const SafeAreaInsetsContext = React.createContext({ top: 0, bottom: 0, left: 0, right: 0 });
standIn("react-native-safe-area-context", () => ({
  SafeAreaProvider: View,
  SafeAreaInsetsContext,
  useSafeAreaInsets: () => React.useContext(SafeAreaInsetsContext),
  useSafeAreaFrame: () => ({ x: 0, y: 0, width: WINDOW.width, height: WINDOW.height }),
}));
/** The keyboard as its library follows it: how high it stands (negative while up) and how far along its way. */
export const keyboard = { height: shared(0), progress: shared(0) };
const keysHear = new Set<Props>();
/** One event of a keyboard's move, `height` tall; its values follow every one but the first, which says where it goes. */
export const keys = (event: "onStart" | "onMove" | "onInteractive" | "onEnd", height: number, progress: number) => {
  if (event !== "onStart") {
    keyboard.height.set(-height);
    keyboard.progress.set(progress);
  }
  for (const hears of keysHear) hears[event]?.({ height, progress });
  animate();
};
/** The field typed in last: the keyboard's library keeps it after it is left. */
let lastField: HTMLElement | null = null;
/** The keyboard's Next (from that field, the next one that takes typing), its way back, and that field again. */
const setFocusTo = (which: "prev" | "current" | "next") => {
  if (which === "current") {
    if (lastField) now.keyboard = true;
    return lastField?.focus();
  }
  const fields = [...document.querySelectorAll<HTMLElement>("input, textarea")].filter(
    (el) => el === lastField || !(el.hasAttribute("disabled") || el.closest("[hidden]")),
  );
  const at = lastField ? fields.indexOf(lastField) : -1;
  if (at >= 0) fields[at + (which === "next" ? 1 : -1)]?.focus();
};
standIn("react-native-keyboard-controller", () => ({
  KeyboardProvider: ({ children }: Props) => <>{children}</>,
  KeyboardAwareScrollView: ScrollView,
  KeyboardAvoidingView: View,
  KeyboardStickyView: View,
  KeyboardGestureArea: View,
  // The system's bar over the keyboard (‹ ›, Done): whether the screen has it.
  KeyboardToolbar: Object.assign(() => <div role="toolbar" />, { Prev: nothing, Next: nothing, Done: nothing }),
  OverKeyboardView: ({ visible, children }: Props) => (visible ? children : null),
  KeyboardController: {
    dismiss: async () => hideKeyboard(),
    setFocusTo,
    isVisible: () => now.keyboard,
    preload: noop,
  },
  KeyboardEvents: { addListener: hear },
  useKeyboardHandler: (hears: Props) =>
    useEffect(() => {
      keysHear.add(hears);
      return () => void keysHear.delete(hears);
    }),
  useGenericKeyboardHandler: noop,
  useKeyboardState: () => false,
  useKeyboardContext: () => ({ enabled: true, setEnabled: noop, reanimated: keyboard }),
  useReanimatedKeyboardAnimation: () => keyboard,
}));
standIn("react-native-screens/experimental", () => ({ ScrollToTopGuard: View }));

// ---------------------------------------------------------------- the phone's own services

/** The system's "Save to", which refuses what isn't in the cache's `files`, as `modules/file-export` does. */
const FILE_EXPORT = {
  save: async (uri: string) => {
    if (!uri.startsWith("cache/files/")) throw new Error("ERR_EXPORT_SOURCE");
    phone.shared.push(uri);
    return true;
  },
};
const NATIVE: Record<string, unknown> = { FingerMenu: FINGER_MENU, EdgeGrip: {}, FileExport: FILE_EXPORT };
standIn("expo", () => ({
  requireOptionalNativeModule: (name: string) => NATIVE[name] ?? null,
  // What Android's way back leaves alone is told from any other view: nothing of it is seen.
  requireNativeView: (name: string) => (name === "EdgeGrip" ? () => <i data-testid="edge-grip" /> : View),
  useEventListener: noop,
}));
standIn("expo-constants", () => ({ default: { expoConfig: { version: "1.0.0", extra: {} }, platform: {} } }));
standIn("expo-localization", () => ({ getLocales: () => [{ languageTag: "en" }] }));
standIn("expo-system-ui", () => ({ setBackgroundColorAsync: async () => {} }));
standIn("expo-haptics", () => ({
  ImpactFeedbackStyle: {},
  NotificationFeedbackType: {},
  AndroidHaptics: {},
  impactAsync: async () => {},
  selectionAsync: async () => {},
  notificationAsync: async () => {},
  performAndroidHapticsAsync: async () => {},
}));
standIn("expo-clipboard", () => ({
  setStringAsync: async (text: string, options?: { android?: { isSensitive?: boolean } }) => {
    if (phone.refusesCopy) return false;
    phone.copied.push(options?.android?.isSensitive ? { secret: text } : text);
    return true;
  },
  hasImageAsync: async () => false,
  getStringAsync: async () => {
    const last = phone.copied.at(-1) ?? "";
    return typeof last === "string" ? last : last.secret;
  },
}));
const openBrowserAsync = async (url: string) => {
  phone.links.push(url);
  return { type: "cancel" };
};
standIn("expo-web-browser", () => ({
  openBrowserAsync,
  openAuthSessionAsync: async (url: string) => {
    const closed = await openBrowserAsync(url);
    const back = await phone.signInPage(url);
    return back ? { type: "success", url: back } : closed;
  },
  dismissBrowser: noop,
  WebBrowserPresentationStyle: {},
}));
standIn("expo-crypto", () => ({
  randomUUID: () => crypto.randomUUID(),
  getRandomBytes: (n: number) => crypto.getRandomValues(new Uint8Array(n)),
  getRandomValues: (a: Uint8Array<ArrayBuffer>) => crypto.getRandomValues(a),
}));
/** The screen is kept on while something asks for it. */
standIn("expo-keep-awake", () => ({
  useKeepAwake: () =>
    useEffect(() => {
      phone.awake++;
      return () => void phone.awake--;
    }, []),
}));
standIn("expo-status-bar", () => ({
  StatusBar: ({ style = "auto" }: Props) => {
    useEffect(() => {
      phone.clock = style;
      return () => void Object.assign(phone, { clock: null });
    }, [style]);
    return null;
  },
}));
standIn("expo-screen-orientation", () => ({
  OrientationLock: { DEFAULT: "any way", PORTRAIT_UP: "upright", LANDSCAPE: "lying down" },
  lockAsync: async (way: string) => void phone.turns.push(way),
}));
standIn("expo-network", () => ({
  useNetworkState: () => ({ isConnected: true, isInternetReachable: true }),
  addNetworkStateListener: listener,
  getNetworkStateAsync: async () => ({ isConnected: true, isInternetReachable: true }),
}));
const kept = new Map<string, string>();
standIn("expo-secure-store", () => ({
  getItem: (key: string) => kept.get(key) ?? null,
  setItem: (key: string, value: string) => void kept.set(key, value),
  getItemAsync: async (key: string) => kept.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => void kept.set(key, value),
  deleteItemAsync: async (key: string) => void kept.delete(key),
}));
type Refusal = { status: number; code?: string } | null;
/**
 * Signed in as the made-up workspace's person (`render.tsx` says who), each server's cookie by its address (`cookies`).
 * Another person is there once the app reads its session again (`read`: a session that came by itself). `asked`: what
 * the app asked of the sign-in's server, and `answer`, its refusal of one (null: done).
 */
export const session = {
  user: null as { id: string; name: string; email: string } | null,
  cookies: {} as Record<string, string | Promise<string>>,
  asked: [] as [what: string, input: unknown][],
  answer: null as ((what: string) => Refusal | Promise<Refusal>) | null,
  /** What a request that went through brings back; null: nothing. */
  says: null as ((what: string, input: unknown) => unknown) | null,
  read: async () => {},
};
const signInRequest = (what: string) => async (input: unknown) => {
  session.asked.push([what, input]);
  const error = (await session.answer?.(what)) ?? null;
  return { data: error ? null : (session.says?.(what, input) ?? {}), error };
};
standIn("expo-apple-authentication", () => ({ isAvailableAsync: async () => false }));
standIn("@better-auth/expo/client", () => ({ expoClient: nothing }));
standIn("better-auth/react", () => ({
  createAuthClient: ({ baseURL }: { baseURL: string }) =>
    only("authClient", {
      useSession: () => {
        const [, setReads] = useState(0);
        const refetch = useCallback(async () => setReads((n) => n + 1), []);
        session.read = refetch;
        return { data: session.user && { user: session.user }, isPending: false, refetch };
      },
      $store: { listen: noop },
      $fetch: (path: string, { body }: { body: unknown }) => signInRequest(path)(body),
      getCookie: () => session.cookies[baseURL] ?? "",
      signOut: async () => {},
      signIn: only("authClient.signIn", {
        email: signInRequest("signIn"),
        social: signInRequest("signIn.social"),
      }),
      getSession: async () => ({ data: session.user && { user: session.user } }),
      signUp: only("authClient.signUp", { email: signInRequest("signUp") }),
      requestPasswordReset: signInRequest("requestPasswordReset"),
      resetPassword: signInRequest("resetPassword"),
      sendVerificationEmail: signInRequest("sendVerificationEmail"),
    }),
}));

standIn("@legendapp/list/react-native", () => ({ useSyncLayout: () => noop }));
/**
 * A conversation's list: every row drawn, at its end (`gap` points short of it when a test says so). `moves`: where it
 * was sent, in order. `props`: what the screen handed it, for a test to scroll it (`onStartReached`).
 * `firstEnd`: the room it kept under its last message as it was first drawn.
 */
export const chatList = { gap: 0, ready: true, moves: [] as Props[], props: {} as Props, firstEnd: 0 };
const sizeHeard = new Set<(size: number) => void>();
/** The list's rows are now this tall in all. */
export const resizeChatList = (size: number) => {
  for (const hear of [...sizeHeard]) hear(size);
};
function LegendList({ ref, refScrollView: _s, ...props }: Props) {
  chatList.props = props;
  useState(() => {
    chatList.firstEnd = props.contentInsetEndAdjustment.get();
  });
  const indexByKey = (key: string) => {
    const at = chatList.props.data.findIndex((row: unknown, i: number) => props.keyExtractor(row, i) === key);
    return at < 0 ? undefined : at;
  };
  const move = (to: string) => async (how: Props) => void chatList.moves.push({ to, ...how });
  useImperativeHandle(ref, () =>
    only("the list", {
      getState: () =>
        only("the list's state", {
          distanceFromEnd: chatList.gap,
          isAtEnd: chatList.gap === 0,
          isFollowingEnd: chatList.gap === 0,
          isGlidingToEnd: false,
          scroll: 0,
          scrollLength: WINDOW.height,
          contentLength: 72 * chatList.props.data.length,
          start: 0,
          end: chatList.props.data.length - 1,
          indexByKey,
          positionByKey: () => 0,
          sizeAtIndex: () => 72,
          listen: (what: string, hear: (size: number) => void) => {
            if (what !== "totalSize") return noop;
            sizeHeard.add(hear);
            return () => void sizeHeard.delete(hear);
          },
        }),
      scrollToEnd: move("end"),
      scrollToIndex: move("index"),
      scrollToOffset: move("offset"),
      // Nothing is laid out: no card can say where it stands in the list.
      getNativeScrollRef: () => null,
      anchorVisibleContent: () => null,
      reportContentInset: noop,
    }),
  );
  // As the list itself: with no row laid out it never says so.
  const laidOut = props.data.length > 0;
  useEffect(() => void (chatList.ready && laidOut && props.onReady?.()), [laidOut]);
  return <FlatList {...props} />;
}
standIn("@legendapp/list/keyboard", () => ({ KeyboardAwareLegendList: LegendList }));

standIn("react-native-pager-view", () => ({
  default: class PagerView extends React.Component<Props> {
    setPage = noop;
    setPageWithoutAnimation = noop;
    override render() {
      return <div>{this.props.children}</div>;
    }
  },
}));
/** A web page inside the app: nothing of it runs here. */
standIn("react-native-webview", () => ({ WebView: ({ ref: _, ...p }: Props) => <div ref={useNative(null, p)} /> }));
standIn("expo-router/native-tabs", () => ({ NativeTabs: ({ children }: Props) => <>{children}</> }));
/** A permission the person was never asked for. */
const unasked = async () => ({ status: "undetermined", granted: false, canAskAgain: true });
/**
 * The microphone and the speaker. `log`, in order: each way the app set its audio session up, and what the recorder and
 * the speaker did. `asks`: how often it asked whether it may record; `allowed`: it may. `broken`: the recorder won't
 * start. `on`: it records now. A take has recorded `ms` as soon as it runs, in a file that can be made one with the
 * rest (`joins`) once both are read (`reads`). `at`: how far into its file the speaker is (s). `silent`: the speaker
 * won't play. `opens`: the microphone's session waits for it.
 */
export const audio = {
  log: [] as unknown[],
  asks: 0,
  allowed: false,
  broken: false,
  joins: true,
  silent: false,
  opens: null as Promise<void> | null,
  reads: null as Promise<void> | null,
  on: false,
  ms: 3000,
  at: 0,
};
const micAsked = async () => {
  audio.asks++;
  return { ...(await unasked()), granted: audio.allowed };
};
class AudioRecorder {
  uri: string | null = null;
  ready = false;
  on = false;
  constructor() {
    audio.log.push("recorder made");
  }
  getStatus = () => ({
    canRecord: this.ready,
    isRecording: this.on,
    durationMillis: this.on ? audio.ms : 0,
    metering: -20,
  });
  prepareToRecordAsync = async () => {
    if (audio.broken) throw new Error("the recorder is taken");
    if (this.ready && system.OS === "android") throw new Error("already prepared");
    this.ready = true;
    audio.log.push("ready");
  };
  record = () => {
    if (!this.ready) throw new Error("not prepared");
    this.on = audio.on = true;
    this.uri = `cache/take-${crypto.randomUUID()}.m4a`;
    files.set(this.uri, audio.joins ? String.fromCharCode(...m4a([3], 1)) : "unreadable");
    audio.log.push("records");
  };
  stop = async () => {
    this.on = audio.on = false;
    this.ready = false;
  };
  release = () => {
    this.on = audio.on = false;
    this.ready = false;
  };
}
standIn("expo-audio", () => ({
  RecordingPresets: { HIGH_QUALITY: {} },
  getRecordingPermissionsAsync: micAsked,
  requestRecordingPermissionsAsync: micAsked,
  setAudioModeAsync: async (mode: Props) => {
    audio.log.push(mode);
    if (mode.allowsRecording) await audio.opens;
  },
  AudioModule: only("AudioModule", { AudioRecorder }),
  createAudioPlayer: (source: { uri: string } | null) =>
    only("the player", {
      volume: 1,
      get currentTime() {
        return audio.at;
      },
      duration: 3,
      currentStatus: { playbackState: "ready", isLoaded: true, playing: true, isBuffering: false },
      play: () => {
        if (audio.silent) throw new Error("the speaker is taken");
        audio.log.push(`plays ${source?.uri.split("/").at(-1)}`);
      },
      pause: noop,
      seekTo: async (to: number) => {
        audio.at = to;
      },
      replace: (next: { uri: string }) => {
        source = next;
        audio.at = 0;
      },
      setPlaybackRate: noop,
      clearLockScreenControls: noop,
      setActiveForLockScreen: noop,
      addListener: hear,
    }),
}));

/** What the app keeps on the phone, by address. */
export const files = new Map<string, string>();
const addressOf = (parts: unknown[]) => parts.map((p) => (p as { uri?: string }).uri ?? String(p)).join("/");
class Directory {
  uri: string;
  exists = true;
  constructor(...parts: unknown[]) {
    this.uri = addressOf(parts);
  }
  create = noop;
  delete = noop;
}
class File {
  /** What comes down holds the address it came from. */
  static downloadFileAsync = async (from: string, to: File) => {
    to.write(from);
    return to;
  };
  uri: string;
  constructor(...parts: unknown[]) {
    this.uri = addressOf(parts);
  }
  get name() {
    return this.uri.split("/").at(-1) ?? "";
  }
  get exists() {
    return files.has(this.uri);
  }
  get size() {
    return files.get(this.uri)?.length ?? 0;
  }
  writeSync = (what: string | Uint8Array) =>
    void files.set(this.uri, typeof what === "string" ? what : String.fromCharCode(...what));
  /** As on the phone: only queued. What must be there at once uses `writeSync`. */
  write = async (what: string | Uint8Array) => {
    await null;
    this.writeSync(what);
  };
  textSync = () => files.get(this.uri) ?? "";
  base64 = async () => btoa(this.textSync());
  bytes = async () => {
    const all = Uint8Array.from(this.textSync(), (letter) => letter.charCodeAt(0));
    await audio.reads;
    return all;
  };
  delete = () => void files.delete(this.uri);
  moveSync = (to: File) => {
    files.set(to.uri, this.textSync());
    files.delete(this.uri);
    this.uri = to.uri;
  };
}
standIn("expo-file-system", () => ({
  Directory,
  File,
  Paths: only("Paths", { cache: { uri: "cache" }, document: { uri: "documents" }, bundle: { uri: "app" } }),
}));
standIn("expo-sharing", () => ({
  isAvailableAsync: async () => true,
  shareAsync: async (uri: string) => void phone.shared.push(uri),
}));
standIn("expo-document-picker", () => ({
  getDocumentAsync: async (asked: unknown) => {
    phone.pickerAsked.push(asked);
    return { canceled: phone.picks.length === 0, assets: phone.picks };
  },
}));
standIn("expo-media-library", () => ({ usePermissions: () => [null, unasked, unasked] }));
standIn("expo-camera", () => ({ useCameraPermissions: () => [null, unasked, unasked], CameraView: nothing }));
standIn("expo-notifications", () => ({
  DEFAULT_ACTION_IDENTIFIER: "open",
  setNotificationHandler: noop,
  getLastNotificationResponse: () => null,
  clearLastNotificationResponse: noop,
  addNotificationResponseReceivedListener: (run: (what: unknown) => void) => hear("notification tapped", run),
  addPushTokenListener: listener,
  setBadgeCountAsync: async () => true,
  getPresentedNotificationsAsync: async () => [],
  getPermissionsAsync: unasked,
}));
