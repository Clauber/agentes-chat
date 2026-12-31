import { ARROW_ROUTES, type ArrowRoute } from "@agenteschat/live/canvas";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { Icon, type IconName, PressScale, SideScroll, SOFT_BUTTON, useTheme } from "@/ui";
import { SPACE } from "@/ui/rhythm";
import type { Paints, Tone } from "./acts";
import { type BoardInks, lineInk, paperOf } from "./board";
import { FORMS, type Form } from "./edits";
import { PEN_INKS, PEN_SIZES, type PenSize, type PenStyle } from "./logic";

/*
 * The row that stands over a canvas's own glass (`GlassRows`, ADR 0339): the pen's inks and widths, how an arrow runs,
 * the forms, the colours of what is chosen. Each in one tap, none of them in a menu.
 */

const DOT = 22;
/** Around the colour in use: a line, and the glass itself between them. */
const RING = 2;
const RING_AIR = 2.5;

/** A colour as a round of it. Null: the round of none, with a line through it. */
export function Dot({ color, size = DOT }: { color: string | null; size?: number }) {
  const { colors: c } = useTheme();
  const round = { width: size, height: size, borderRadius: size / 2 };
  if (color)
    return (
      <View style={[round, { backgroundColor: color, borderColor: c.line2, borderWidth: StyleSheet.hairlineWidth }]} />
    );
  return (
    <View style={[round, styles.none, { borderColor: c.muted }]}>
      <View style={[styles.slash, { height: size - 2, backgroundColor: c.muted }]} />
    </View>
  );
}

/** What a colour looks like on this plane, null for none. */
export function lookOf(paint: Paints, tone: string | null, inks: BoardInks): string | null {
  if (paint === "note") return paperOf(tone ?? undefined);
  if (paint === "line") return lineInk(tone ?? undefined, inks);
  return tone === "none" ? null : (tone ?? inks.raised);
}

/** One of the row's choices, in an even share of it: ringed (a colour) or on a plate while it is the one in use. */
function Spot({
  label,
  on = false,
  ringed = false,
  one = true,
  wide = false,
  onPress,
  children,
}: {
  label: string;
  on?: boolean;
  ringed?: boolean;
  /** One of several that go by one at a time; else it is on or off by itself. */
  one?: boolean;
  /** In a row that scrolls. */
  wide?: boolean;
  onPress: () => void;
  children: ReactNode;
}) {
  const { colors: c } = useTheme();
  return (
    <PressScale
      to={0.9}
      haptic={false}
      onPress={onPress}
      accessibilityRole={one ? "radio" : "togglebutton"}
      accessibilityLabel={label}
      accessibilityState={{ checked: on }}
      ripple={{ borderless: true, radius: SOFT_BUTTON / 2 }}
      style={wide ? styles.wide : styles.spot}
      contentStyle={styles.middle}
    >
      {on ? (
        <View style={[styles.under, ringed ? [styles.ring, { borderColor: c.ink }] : { backgroundColor: c.tonal }]} />
      ) : null}
      {children}
    </PressScale>
  );
}

/** Choices that go by one at a time, by what they are. `of`: how many of the row's shares they take. */
function Choices({ label, of, children }: { label: string; of: number; children: ReactNode }) {
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label} style={[styles.group, { flex: of }]}>
      {children}
    </View>
  );
}

function Rule() {
  const { colors: c } = useTheme();
  return <View style={[styles.rule, { backgroundColor: c.separator }]} />;
}

function Inks({ ink, onInk }: { ink: string; onInk: (color: string) => void }) {
  const { t } = useTranslation();
  const { colors: c } = useTheme();
  return (
    <Choices label={t("live.canvas.pen.color")} of={PEN_INKS.length}>
      {PEN_INKS.map(({ key, color }) => (
        <Spot key={key} ringed label={t(`live.canvas.inks.${key}`)} on={color === ink} onPress={() => onInk(color)}>
          <Dot color={lineInk(color, c)} />
        </Spot>
      ))}
    </Choices>
  );
}

/** Each width of the pen, as a dot of it. */
const WIDTHS: Record<PenSize, number> = { s: 6, m: 9, l: 13 };

/** The pen's inks and widths, and the highlighter it turns into. */
export function PenRow({ pen, onPen }: { pen: PenStyle; onPen: (pen: PenStyle) => void }) {
  const { t } = useTranslation();
  const { colors: c } = useTheme();
  const marker = pen.tool === "marker";
  return (
    <View style={styles.row}>
      <Inks ink={pen.color} onInk={(color) => onPen({ ...pen, color })} />
      <Rule />
      <Choices label={t("live.canvas.pen.size")} of={PEN_SIZES.length}>
        {PEN_SIZES.map((size) => (
          <Spot
            key={size}
            label={t(`live.canvas.pen.sizes.${size}`)}
            on={size === pen.size}
            onPress={() => onPen({ ...pen, size })}
          >
            <View
              style={{
                width: WIDTHS[size],
                height: WIDTHS[size],
                borderRadius: WIDTHS[size] / 2,
                backgroundColor: c.ink,
              }}
            />
          </Spot>
        ))}
      </Choices>
      <Spot
        one={false}
        label={t("live.canvas.pen.marker")}
        on={marker}
        onPress={() => onPen({ ...pen, tool: marker ? "pen" : "marker" })}
      >
        <Icon name="marker" size={20} color={c.ink} />
      </Spot>
    </View>
  );
}

const ROUTES = { straight: "line", curve: "curve", elbow: "elbow" } as const satisfies Record<ArrowRoute, IconName>;

/** An arrow's ink and how it runs, each in the place the pen has its own. */
export function ArrowRow({
  ink,
  route,
  onInk,
  onRoute,
}: {
  ink: string;
  route: ArrowRoute;
  onInk: (color: string) => void;
  onRoute: (route: ArrowRoute) => void;
}) {
  const { t } = useTranslation();
  const { colors: c } = useTheme();
  return (
    <View style={styles.row}>
      <Inks ink={ink} onInk={onInk} />
      <Rule />
      <Choices label={t("mobile.live.canvas.tools.arrow")} of={ARROW_ROUTES.length}>
        {ARROW_ROUTES.map((one) => (
          <Spot key={one} label={t(`live.canvas.routes.${one}`)} on={one === route} onPress={() => onRoute(one)}>
            <Icon name={ROUTES[one]} size={20} color={c.ink} />
          </Spot>
        ))}
      </Choices>
      <View style={styles.spot} />
    </View>
  );
}

/** The forms: the one tapped goes on the canvas. */
export function FormsRow({ onForm }: { onForm: (form: Form) => void }) {
  const { t } = useTranslation();
  const { colors: c } = useTheme();
  return (
    <View style={styles.row}>
      {FORMS.map((form) => (
        <PressScale
          key={form}
          to={0.9}
          haptic={false}
          onPress={() => onForm(form)}
          accessibilityRole="button"
          accessibilityLabel={t(`mobile.live.canvas.shapes.${form}`)}
          ripple={{ borderless: true, radius: SOFT_BUTTON / 2 }}
          style={styles.spot}
          contentStyle={styles.middle}
        >
          <Icon name={form} size={22} color={c.ink} />
        </PressScale>
      ))}
    </View>
  );
}

/** More colours than this don't fit side by side on a phone: they scroll. */
const SIDE_BY_SIDE = 7;

/** The colours of what is chosen: one tap gives it. */
export function ToneRow({
  label,
  paint,
  tones,
  value,
  onTone,
}: {
  label: string;
  paint: Paints;
  tones: readonly Tone[];
  /** The one it has, when it is one of them. */
  value: string | null;
  onTone: (tone: string | null) => void;
}) {
  const { t } = useTranslation();
  const { colors: c } = useTheme();
  const scrolls = tones.length > SIDE_BY_SIDE;
  const choices = tones.map(({ tone, name, among }) => (
    <Spot
      key={tone ?? ""}
      ringed
      wide={scrolls}
      label={among ? `${t(name)}, ${t(among)}` : t(name)}
      on={tone === value}
      onPress={() => onTone(tone)}
    >
      <Dot color={lookOf(paint, tone, c)} />
    </Spot>
  ));
  if (!scrolls)
    return (
      <View style={styles.row}>
        <Choices label={label} of={1}>
          {choices}
        </Choices>
      </View>
    );
  return (
    <SideScroll fade={null} contentContainerStyle={styles.strip}>
      <View accessibilityRole="radiogroup" accessibilityLabel={label} style={styles.group}>
        {choices}
      </View>
    </SideScroll>
  );
}

const SPOT = 38;
const styles = StyleSheet.create({
  // Down by as much as the glass's own row has over it, so that both read as one.
  row: { flex: 1, flexDirection: "row", alignItems: "center", paddingTop: SPACE[1], paddingHorizontal: SPACE[2] },
  strip: { paddingTop: SPACE[2], paddingHorizontal: SPACE[2] },
  group: { flexDirection: "row", alignItems: "center" },
  spot: { flex: 1, height: SPOT },
  wide: { width: SPOT + SPACE[1], height: SPOT },
  middle: { alignItems: "center", justifyContent: "center" },
  under: {
    position: "absolute",
    alignSelf: "center",
    top: (SPOT - SOFT_BUTTON) / 2,
    width: SOFT_BUTTON,
    height: SOFT_BUTTON,
    borderRadius: SOFT_BUTTON / 2,
  },
  ring: {
    top: (SPOT - DOT) / 2 - RING_AIR - RING,
    width: DOT + 2 * (RING_AIR + RING),
    height: DOT + 2 * (RING_AIR + RING),
    borderWidth: RING,
  },
  rule: { width: 1, height: 22 },
  none: { borderWidth: 1.5, alignItems: "center", justifyContent: "center" },
  slash: { width: 1.5, transform: [{ rotate: "45deg" }] },
});
