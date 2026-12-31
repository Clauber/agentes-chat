import { useCallback, useEffect, useRef, useState } from "react";
import { Dimensions, Keyboard, Platform, StyleSheet, View } from "react-native";
import { useScreenReaderOn } from "@/lib/screen-reader";
import { ComposeMenu, type MenuRow } from "./ComposeMenu";
import { fingerMenu, menuPlace, type Place } from "./finger-menu";
import { sfSymbolOf } from "./icons.sf";
import { placeOf, type Touch } from "./touched";
import { trayInFront } from "./tray";

/** A row of the menu at the finger. The system draws a face as a picture (iOS), Compose as the app's own view (`lead`). */
export interface FingerMenuRow extends MenuRow {
  /** A picture's address, a file's or its bytes (`data:`). */
  image?: string | undefined;
}

interface Shown {
  at: Place;
  rows: readonly FingerMenuRow[];
  done: (key: string | null) => void;
}

const IOS = Platform.OS === "ios";

/** Android's host, once mounted: a menu to show, or none. */
let host: ((menu: Shown | null) => void) | null = null;

/**
 * The system's own menu, grown from what a finger pressed: a control, the value at a row's end, the finger itself on
 * something held. UIKit's on iOS (`modules/finger-menu`), Material 3's on Android. Resolves with the pick's key as its
 * row is pressed, the menu still leaving: a sheet, a question, a page and the keyboard all come up meanwhile. With null
 * when it goes with no pick. Rejects when no menu showed: the part pressed is gone, or the system showed none.
 */
export async function openFingerMenu(touch: Touch, rows: readonly FingerMenuRow[]): Promise<string | null> {
  const pressed = await placeOf(touch);
  if (!pressed || !fingerMenu) throw new Error("nothing to open a menu from");
  const at = menuPlace(pressed, IOS ? undefined : Dimensions.get("window").width);
  if (!IOS)
    return new Promise((done, failed) => {
      if (host) host({ at, rows, done });
      else failed(new Error("no host for a menu"));
    });
  return fingerMenu.show({
    ...at,
    overKeys: Keyboard.isVisible(),
    entries: rows.map((r) => ({
      id: r.key,
      title: r.label,
      subtitle: r.sub,
      symbol: (r.icon && sfSymbolOf(r.icon)) ?? undefined,
      image: r.image,
      on: r.checked,
      destructive: r.destructive,
      disabled: r.disabled,
      // The system draws a line where a group starts, its words over it when it has some.
      section: r.heading ?? (r.starts ? "" : undefined),
    })),
  });
}

/** The menu up goes, with no pick. */
export function closeFingerMenu() {
  if (IOS) void fingerMenu?.close();
  else host?.(null);
}

/**
 * Where Android's menu at the finger is drawn, once at the app's root, over a sheet too. iOS's is the system's.
 *
 * A menu that takes the focus takes the keyboard down, and whatever stands on the keyboard with it. So one opened while
 * somebody writes takes none: a touch elsewhere is caught here, and it goes with the keyboard, whose the way back is
 * first. A screen reader needs the focus in it, and a sheet, which stands over this, would hear the touch.
 */
export function FingerMenuHost() {
  const [menu, setMenu] = useState<Shown | null>(null);
  const up = useRef<Shown | null>(null);
  const [turn, setTurn] = useState(0);
  // Compose hangs the menu from its box as the box stands, so it opens once that is laid out.
  const [open, setOpen] = useState(false);
  const [overKeys, setOverKeys] = useState(false);
  const reader = useScreenReaderOn();
  useEffect(() => {
    if (IOS) return;
    host = (next) => {
      up.current?.done(null);
      up.current = next;
      setMenu(next);
      setOverKeys(next !== null && Keyboard.isVisible() && !reader && !trayInFront());
      setTurn((n) => n + 1);
      setOpen(false);
    };
    return () => {
      host = null;
    };
  }, [reader]);
  // What was picked is told in a task of its own: React Native puts on the screen what a task drew once the task is
  // over, so the menu would stand there until everything its pick changes was drawn too.
  const close = useCallback((key: string | null) => {
    const shown = up.current;
    up.current = null;
    setOpen(false);
    setTimeout(() => shown?.done(key));
  }, []);
  const catches = open && overKeys;
  useEffect(() => {
    if (!catches) return;
    const keys = Keyboard.addListener("keyboardDidHide", () => close(null));
    return () => keys.remove();
  }, [catches, close]);
  if (!menu) return null;
  const { at, rows } = menu;
  return (
    <View
      collapsable={false}
      style={[StyleSheet.absoluteFill, catches ? styles.catches : null]}
      pointerEvents={catches ? "auto" : "none"}
      onStartShouldSetResponder={() => true}
      onResponderGrant={() => close(null)}
    >
      <View
        key={turn}
        style={[styles.anchor, { left: at.x, top: at.y, width: at.width, height: at.height }]}
        onLayout={() => setOpen(true)}
      >
        <ComposeMenu
          open={open}
          rows={rows}
          overKeys={overKeys}
          onClose={() => close(null)}
          onPick={(i) => close(rows[i]?.key ?? null)}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  anchor: { position: "absolute" },
  // The gestures of what lies under a view with nothing painted on it still hear the finger. Nobody sees this.
  catches: { backgroundColor: "rgba(0, 0, 0, 0.005)" },
});
