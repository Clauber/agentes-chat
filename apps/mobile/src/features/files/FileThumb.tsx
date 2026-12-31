import type { Artifact } from "@agenteschat/client";
import { memo, type ReactNode } from "react";
import { Platform, StyleSheet, View } from "react-native";
import { type Scheme, useTheme } from "@/ui";
import { PAGE_UNREAD, PageInside, PageShade, useFilePage } from "./FilePreview";
import { fillsPicture, type PageTone, pageTone } from "./page";

/** What the small page stands on, by what the file is. */
const TONES: Record<PageTone, Record<Scheme, string>> = {
  words: { light: "#e9e4fa", dark: "#2a2342" },
  cells: { light: "#d8f1ec", dark: "#14302d" },
  board: { light: "#f3ead2", dark: "#342c17" },
  other: { light: "#e8edf6", dark: "#1e2532" },
};

/** Of the picture's side: the room over the page and at its sides, and how small a card's words are drawn on it. */
const OVER = 7 / 50;
const BESIDE = 9 / 50;
const SCALE = 0.42 / 50;
/** The page's own edge and, where paper casts a shadow, the little it casts. */
const EDGE = "0px 0px 0px 0.5px rgba(13, 13, 15, 0.1)";
const LIFT = Platform.OS === "android" ? EDGE : `${EDGE}, 0px 2px 5px rgba(13, 13, 15, 0.08)`;

/**
 * A file's picture before its name in a list, where a person has their face: its own page, small, standing on a soft
 * ground of its kind; a photo, a video or a slide from edge to edge. The name beside it says what it is.
 */
export const FileThumb = memo(function FileThumb({
  artifact,
  size,
  radius,
}: {
  artifact: Artifact;
  size: number;
  radius: number;
}) {
  const { colors: c } = useTheme();
  const file = { artifact, ...useFilePage(artifact) };
  const fills = fillsPicture(artifact, file.page);
  return (
    <ThumbGround tone={fills ? null : pageTone(artifact)} size={size} radius={radius}>
      {fills ? (
        <>
          {/* A slide fills it too, drawn as large as it is. */}
          <PageInside {...file} width={size} height={size} scale={SCALE * size} />
          {/* A white photo on white paper still has its edge. */}
          <View style={[styles.edge, { borderRadius: radius, borderColor: c.separator }]} />
        </>
      ) : (
        <ThumbPaper size={size}>{(at) => <PageInside {...file} {...at} />}</ThumbPaper>
      )}
    </ThumbGround>
  );
});

/** The square a small page stands in, on the ground of its kind; none for a picture from edge to edge. */
export function ThumbGround({
  tone,
  size,
  radius,
  children,
}: {
  tone: PageTone | null;
  size: number;
  radius: number;
  children: ReactNode;
}) {
  const { colors: c, scheme } = useTheme();
  const backgroundColor = tone ? TONES[tone][scheme] : c.sunken;
  return (
    <View
      {...PAGE_UNREAD}
      style={[styles.ground, { width: size, height: size, borderRadius: radius, backgroundColor }]}
    >
      {children}
    </View>
  );
}

/** The small page on that ground, cut by its foot. `children` prints it at the size it is given. */
export function ThumbPaper({
  size,
  children,
}: {
  size: number;
  children: (at: { width: number; height: number; scale: number }) => ReactNode;
}) {
  const width = size - 2 * Math.round(size * BESIDE);
  const height = size - Math.round(size * OVER);
  return (
    <View style={[styles.page, { width, height, boxShadow: LIFT }]}>
      <View style={styles.cut}>
        {children({ width, height, scale: SCALE * size })}
        <PageShade />
      </View>
    </View>
  );
}

const CORNER = { borderTopLeftRadius: 4, borderTopRightRadius: 4 } as const;

const styles = StyleSheet.create({
  ground: { overflow: "hidden", alignItems: "center", justifyContent: "flex-end", borderCurve: "continuous" },
  edge: { ...StyleSheet.absoluteFill, borderWidth: StyleSheet.hairlineWidth, borderCurve: "continuous" },
  page: { ...CORNER, backgroundColor: "#ffffff" },
  cut: { ...CORNER, flex: 1, overflow: "hidden" },
});
