import { type Artifact, useArtifact } from "@agenteschat/client";
import { gradientCss, shadowCss } from "@agenteschat/live";
import type { ShapeView } from "@agenteschat/live/canvas";
import type { RichDoc } from "@agenteschat/live/rich";
import type { TextLook } from "@agenteschat/live/slides";
import { Image, type ImageSource } from "expo-image";
import { memo, useState } from "react";
import { useTranslation } from "react-i18next";
import { type ImageStyle, PixelRatio, Text as RNText, StyleSheet, View, type ViewStyle } from "react-native";
import Svg, { Defs, Ellipse, LinearGradient, Polygon, Stop } from "react-native-svg";
import { PixelOrbit } from "@/agent/PixelOrbit";
import { Dither } from "@/sky/Dither";
import { softTones } from "@/sky/math";
import { Icon, useReducedMotion, useTheme } from "@/ui";
import { flat } from "@/ui/flat";
import { withAlpha } from "@/ui/palette";
import { PageInside, useFilePage } from "../../files/FilePreview";
import { FileThumb } from "../../files/FileThumb";
import { fileInfo } from "../../files/logic";
import { pictureDrawn, pictureFade } from "../../files/source";
import { Face } from "../../shared/Face";
import { useDirectory, useOrgId } from "../../shared/hooks";
import { agentLook } from "../../shared/logic";
import { blend } from "../shared/blend";
import { HAIR } from "../shared/crisp";
import { LaidWords } from "../shared/LaidWords";
import { RichBlock, RichWords } from "../slides/SlideView";
import { Stroke } from "./BoardLines";
import {
  borderOf,
  cornersOf,
  type Four,
  fillOf,
  formInk,
  inkOn,
  LEAST_WORDS,
  laidAt,
  padOf,
  paperOf,
  pictureAt,
  sectionGround,
  wordBars,
  wordsLook,
} from "./board";
import type { WBox } from "./camera";
import { pendingWords } from "./logic";
import { LaidOut, type Lift, Placed } from "./Placed";

/*
 * What stands on a canvas, as the phone draws it (ADR 0196 §2, ADR 0339): notes on bright paper, bare words, forms with
 * their border and their words, sections, pictures (the part a crop shows), pictures being made, files as their own
 * page, and the pieces of a screen an agent laid out, each as it was designed. Arrows are drawn apart (`Arrow`).
 */

export interface ThingProps {
  shape: ShapeView;
  /** How many points a unit of the world it is laid out at. */
  k: number;
  picture: (asset: string) => ImageSource;
  lift: Lift | null;
  /** The colour of a text's words: what is under them has a say in it. */
  ink?: string | undefined;
  /** The part of the world laid out, for what is too long to be drawn whole. */
  seen?: WBox | undefined;
  fresh: boolean;
}

export const Thing = memo(function Thing({ shape, k, picture, lift, ink, seen, fresh }: ThingProps) {
  return (
    <Placed at={shape} k={k} lift={lift} fresh={fresh}>
      <Body shape={shape} k={k} picture={picture} ink={ink} seen={seen} />
    </Placed>
  );
});

/** What it is made of, drawn again only as that changes: not as a finger takes it. */
const Body = memo(function Body({
  shape,
  k,
  picture,
  ink,
  seen,
}: Pick<ThingProps, "shape" | "k" | "picture" | "ink" | "seen">) {
  const { colors: c } = useTheme();
  switch (shape.type) {
    case "note":
      return <Note shape={shape} k={k} />;
    case "text":
      return <Text shape={shape} k={k} ink={ink ?? c.ink} />;
    case "frame":
      return <Section shape={shape} k={k} />;
    case "shape":
      return <Form shape={shape} k={k} />;
    case "image":
      return <Picture shape={shape} k={k} picture={picture} />;
    case "draw":
      return <Stroke shape={shape} k={k} seen={seen} />;
    case "pending":
      return <Pending shape={shape} k={k} />;
    case "html":
    case "file":
      return <FileThing shape={shape} k={k} />;
    default:
      return null;
  }
});

const corners = ([tl, tr, br, bl]: Four, k: number): ViewStyle => ({
  borderTopLeftRadius: tl * k,
  borderTopRightRadius: tr * k,
  borderBottomRightRadius: br * k,
  borderBottomLeftRadius: bl * k,
});

/**
 * A thing's words, or, from too far off to read, a faint bar for each paragraph. `room`: how wide they may be. `cut`: no
 * more of them than its box holds, from the first, as a form shows them.
 */
function Words({
  rich,
  look,
  k,
  room,
  cut = false,
}: {
  rich: RichDoc;
  look: TextLook;
  k: number;
  room: number;
  cut?: boolean;
}) {
  const justifyContent = look.valign === "middle" ? "center" : look.valign === "bottom" ? "flex-end" : "flex-start";
  if (look.size * k >= LEAST_WORDS) {
    if (!cut) return <RichBlock rich={rich} look={look} k={k} />;
    return (
      <LaidWords size={look.size} k={k}>
        {(at) => (
          <View style={[styles.fill, { justifyContent }]}>
            <View style={styles.cut}>
              <RichWords rich={rich} look={look} k={at} />
            </View>
          </View>
        )}
      </LaidWords>
    );
  }
  const alignItems = look.align === "center" ? "center" : look.align === "right" ? "flex-end" : "flex-start";
  return (
    <View style={[styles.fill, { justifyContent, alignItems }]}>
      {wordBars(rich, look, room).map(({ w, h, gap }, i) => (
        <View
          // biome-ignore lint/suspicious/noArrayIndexKey: the paragraphs of one text, in order
          key={i}
          style={{ width: w * k, height: h * k, marginBottom: gap * k, backgroundColor: withAlpha(look.color, 0.22) }}
        />
      ))}
    </View>
  );
}

/** A note's edge is this much deeper than its paper: two of one colour, one over the other, stay two. */
const EDGE = 0.12;

function Note({ shape, k: zoom }: { shape: ShapeView; k: number }) {
  const { w, h, color, text, style } = shape;
  const k = laidAt(w, h, zoom);
  const paper = paperOf(color);
  const ink = inkOn(paper);
  const pad = padOf(shape);
  return (
    <LaidOut
      w={w}
      h={h}
      k={k}
      style={[
        styles.clip,
        corners(cornersOf(shape), k),
        { backgroundColor: paper, borderWidth: HAIR, borderColor: blend(paper, ink, EDGE) },
        { padding: Math.max(0, pad * k - HAIR) },
      ]}
    >
      <Words rich={text ?? []} look={wordsLook(shape, style?.color ?? ink)} k={k} room={w - 2 * pad} />
    </LaidOut>
  );
}

function Text({ shape, k: zoom, ink }: { shape: ShapeView; k: number; ink: string }) {
  const { w, h, text } = shape;
  const k = laidAt(w, h, zoom);
  const pad = padOf(shape);
  return (
    <LaidOut w={w} h={h} k={k} style={pad ? { padding: pad * k } : null}>
      <Words rich={text ?? []} look={wordsLook(shape, ink)} k={k} room={w - 2 * pad} />
    </LaidOut>
  );
}

function Section({ shape, k: zoom }: { shape: ShapeView; k: number }) {
  const { colors: c } = useTheme();
  const { w, h, fill } = shape;
  const k = laidAt(w, h, zoom);
  return (
    <LaidOut
      w={w}
      h={h}
      k={k}
      style={[corners(cornersOf(shape), k), { backgroundColor: sectionGround(fill, c) }, styles.smooth]}
    />
  );
}

/** A star's corners on a 100 × 100 square. */
const STAR = [50, 3, 62, 36, 97, 37, 69, 58, 79, 93, 50, 72, 21, 93, 31, 58, 3, 37, 38, 36];

/** The corners of a form with straight sides, a unit in from the edges of its box. */
function cornersIn(kind: string, w: number, h: number): string {
  if (kind === "triangle") return `${w / 2},1 ${w - 1},${h - 1} 1,${h - 1}`;
  if (kind === "diamond") return `${w / 2},1 ${w - 1},${h / 2} ${w / 2},${h - 1} 1,${h / 2}`;
  return STAR.map((v, i) => (i % 2 ? `${(v / 100) * h} ` : `${(v / 100) * w},`)).join("");
}

/** A gradient's two ends in its box, from the angle CSS says it with. */
function endsOf(angle: number) {
  const a = (angle * Math.PI) / 180;
  const dx = Math.sin(a) / 2;
  const dy = -Math.cos(a) / 2;
  return { x1: 0.5 - dx, y1: 0.5 - dy, x2: 0.5 + dx, y2: 0.5 + dy };
}

/** A rectangle, a circle, or a form that is drawn, with its border and its words. */
function Form({ shape, k: zoom }: { shape: ShapeView; k: number }) {
  const { colors: c } = useTheme();
  const { w, h, kind = "rect", gradient, shadow, dash, text } = shape;
  const border = borderOf(shape, c);
  const fill = shape.fill === "none" ? "transparent" : (fillOf(shape) ?? c.raised);
  const pad = padOf(shape);
  const round = kind === "ellipse" && Math.abs(w - h) < 1;
  const plain = kind === "rect" || round;
  const k = laidAt(w, h, zoom, { drawn: !plain, density: PixelRatio.get() });
  const line = border?.width ?? 0;
  const words = text?.length ? (
    <Words cut rich={text} look={wordsLook(shape, formInk(shape, c))} k={k} room={w - 2 * pad} />
  ) : null;
  if (plain) {
    // Its outline runs a unit in from the edges of its box, the border half on each side of it.
    const out = line / 2 - 1;
    const radius = round ? w / 2 + out : cornersOf(shape)[0] + line / 2;
    return (
      <LaidOut
        w={w}
        h={h}
        k={k}
        out={out}
        style={{
          borderRadius: radius * k,
          padding: Math.max(0, pad + out - line) * k,
          backgroundColor: fill,
          ...(gradient ? { backgroundImage: gradientCss(gradient) } : {}),
          ...(shadow ? { boxShadow: shadowCss(shadow, k) } : {}),
          ...(border ? { borderWidth: Math.max(0.5, line * k), borderColor: border.color } : {}),
          ...(border && dash && dash !== "solid" ? { borderStyle: dash } : {}),
        }}
      >
        {words}
      </LaidOut>
    );
  }
  const look = {
    fill: gradient ? "url(#g)" : fill,
    ...(border ? { stroke: border.color, strokeWidth: line } : {}),
    ...(dash === "dashed" ? { strokeDasharray: [line * 3, line * 2] } : {}),
    ...(dash === "dotted" ? { strokeDasharray: [0, line * 2], strokeLinecap: "round" as const } : {}),
  };
  // Drawn with room for the points of its corners.
  const air = 2 * line;
  return (
    <>
      <LaidOut w={w} h={h} k={k} out={air}>
        <Svg
          width="100%"
          height="100%"
          viewBox={`${-air} ${-air} ${w + 2 * air} ${h + 2 * air}`}
          preserveAspectRatio="none"
        >
          {gradient ? (
            <Defs>
              <LinearGradient id="g" {...endsOf(gradient.angle)}>
                <Stop offset="0" stopColor={gradient.from} />
                <Stop offset="1" stopColor={gradient.to} />
              </LinearGradient>
            </Defs>
          ) : null}
          {kind === "ellipse" ? (
            <Ellipse cx={w / 2} cy={h / 2} rx={Math.max(0, w / 2 - 1)} ry={Math.max(0, h / 2 - 1)} {...look} />
          ) : (
            <Polygon points={cornersIn(kind, w, h)} {...look} />
          )}
        </Svg>
      </LaidOut>
      {words ? (
        <LaidOut w={w} h={h} k={k} style={{ padding: pad * k }}>
          {words}
        </LaidOut>
      ) : null}
    </>
  );
}

function Picture({
  shape,
  k: zoom,
  picture,
}: {
  shape: ShapeView;
  k: number;
  picture: (asset: string) => ImageSource;
}) {
  const { t } = useTranslation();
  const { colors: c } = useTheme();
  const reduced = useReducedMotion();
  const [state, setState] = useState<"loading" | "here" | "lost">("loading");
  const { w, h, asset, crop, shadow } = shape;
  const k = laidAt(w, h, pictureAt(zoom));
  // A crop: the picture larger than its box, moved so that the part shown fills it.
  const whole: ImageStyle = crop
    ? {
        position: "absolute",
        width: (w * k) / crop.w,
        height: (h * k) / crop.h,
        left: (-crop.x / crop.w) * w * k,
        top: (-crop.y / crop.h) * h * k,
      }
    : StyleSheet.absoluteFill;
  return (
    <LaidOut
      w={w}
      h={h}
      k={k}
      style={[
        styles.clip,
        corners(cornersOf(shape), k),
        // What shows through a picture with no ground of its own is the plane.
        state === "here" ? null : { backgroundColor: c.sunken },
        shadow ? { boxShadow: shadowCss(shadow, k) } : null,
      ]}
    >
      {asset ? (
        <Image
          source={picture(asset)}
          recyclingKey={asset}
          contentFit={crop ? "fill" : "cover"}
          // One that was just made comes in over the sky it was made of, one already seen is just there.
          transition={reduced ? 0 : pictureFade(asset)}
          onLoad={() => {
            pictureDrawn(asset);
            setState("here");
          }}
          onError={() => setState("lost")}
          style={whole}
          accessible={false}
        />
      ) : null}
      {state === "lost" && 15 * k >= LEAST_WORDS * 2 ? (
        <View style={[styles.lost, { gap: 8 * k, padding: 16 * k }]}>
          <Icon name="image" size={Math.round(24 * k)} color={c.muted} />
          <RNText allowFontScaling={false} style={[styles.centred, sized(15 * k), { color: c.muted }]}>
            {t("live.canvas.imageFailed")}
          </RNText>
        </View>
      ) : null}
    </LaidOut>
  );
}

const sized = (size: number) => ({ fontSize: size, lineHeight: size * 1.35 });

/**
 * A picture on its way (ADR 0197): the sky forming in the tone of whoever asked, their name and what they asked for;
 * one that failed, why. Too small for words, the sky alone says it.
 */
function Pending({ shape, k: zoom }: { shape: ShapeView; k: number }) {
  const { t } = useTranslation();
  const { colors: c } = useTheme();
  const dir = useDirectory();
  const { w, h, by, prompt } = shape;
  const k = laidAt(w, h, zoom);
  const agent = by?.kind === "agent" ? dir.anyAgent(by.id) : undefined;
  const tone = agent ? agentLook(agent).color : "sky";
  const failed = shape.status === "failed";
  const who = by ? { type: by.kind === "agent" ? ("agent" as const) : ("person" as const), id: by.id } : null;
  const size = 16 * k;
  const face = Math.round(22 * k);
  return (
    <LaidOut
      w={w}
      h={h}
      k={k}
      style={[styles.clip, corners(cornersOf(shape), k), { backgroundColor: failed ? c.raised : c.bg }]}
    >
      {failed ? null : (
        <Dither kind="forming" tones={softTones(tone, c.bg)} pixel={3} style={StyleSheet.absoluteFill} />
      )}
      {size >= 2 * LEAST_WORDS ? (
        <View style={[failed ? styles.middle : styles.foot, { padding: 16 * k, gap: 8 * k }]}>
          <View style={[styles.line, { gap: 8 * k }]}>
            {failed || agent ? null : <PixelOrbit color={tone} size={Math.round(16 * k)} />}
            <RNText allowFontScaling={false} style={[styles.strong, sized(size), { color: failed ? c.danger : c.ink }]}>
              {t(pendingWords(shape))}
            </RNText>
          </View>
          {prompt ? (
            <RNText allowFontScaling={false} numberOfLines={3} style={[sized(size), { color: c.ink }]}>
              {prompt}
            </RNText>
          ) : null}
          {who ? (
            <View style={[styles.line, { gap: 8 * k }]}>
              {/* An agent's face says it is at work; a person's picture leaves that to the orbit above. */}
              <Face who={who} size={face} live={false} mode={agent && !failed ? "run" : "idle"} />
              <RNText allowFontScaling={false} numberOfLines={1} style={[sized(13 * k), { color: c.muted }]}>
                {t("live.images.askedBy", { name: dir.nameOf(who) })}
              </RNText>
            </View>
          ) : null}
        </View>
      ) : null}
    </LaidOut>
  );
}

/** The size of a file's own page beside its name, and the most points a unit it is drawn at: a page prints no larger. */
const PAGE = 72;
const PAGE_MOST = 1.6;

/** A file of the Drive, or a page an agent made, as its own page with its name. */
function FileThing({ shape, k: zoom }: { shape: ShapeView; k: number }) {
  const { t } = useTranslation();
  const { colors: c } = useTheme();
  const { data: file, isError } = useArtifact(useOrgId(), shape.artifact ?? null);
  const { w, h, type } = shape;
  const k = laidAt(w, h, zoom);
  const name = isError ? t("live.canvas.fileMissing") : (file?.title ?? t("live.canvas.loadingFile"));
  const size = 17 * k;
  const words = (
    <View style={styles.fit}>
      <RNText
        allowFontScaling={false}
        numberOfLines={2}
        style={[styles.strong, sized(size), { color: isError || !file ? c.muted : c.ink }]}
      >
        {name}
      </RNText>
      {file ? (
        <RNText allowFontScaling={false} numberOfLines={1} style={[sized(13 * k), { color: c.muted }]}>
          {t(`mobile.files.type.${fileInfo(file).type}`)}
        </RNText>
      ) : null}
    </View>
  );
  if (type === "html") {
    const foot = 68 * k;
    return (
      <LaidOut w={w} h={h} k={k} style={[styles.clip, corners(cornersOf(shape), k), { backgroundColor: c.raised }]}>
        <View style={styles.page}>
          {file ? <Page file={file} width={w * k} height={h * k - foot} scale={Math.min(1, 1.6 * k)} /> : null}
        </View>
        <View style={[styles.line, { height: foot, paddingHorizontal: 16 * k }]}>{words}</View>
      </LaidOut>
    );
  }
  const page = Math.min(k, PAGE_MOST);
  return (
    <LaidOut
      w={w}
      h={h}
      k={k}
      style={[styles.clip, styles.line, corners(cornersOf(shape), k), { backgroundColor: c.raised }]}
    >
      <View style={{ width: PAGE * k, height: PAGE * k, margin: 16 * k }}>
        {file ? (
          <View style={[styles.corner, { transform: flat(k / page) }]}>
            <FileThumb artifact={file} size={Math.round(PAGE * page)} radius={14 * page} />
          </View>
        ) : null}
      </View>
      {words}
    </LaidOut>
  );
}

function Page({ file, width, height, scale }: { file: Artifact; width: number; height: number; scale: number }) {
  const { page, detail } = useFilePage(file);
  return <PageInside artifact={file} page={page} detail={detail} width={width} height={height} scale={scale} />;
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  // No taller than its box, and what is in it as tall as it is: `scroll` is what gives it that, nothing moves here.
  cut: { flexShrink: 1, overflow: "scroll" },
  clip: { overflow: "hidden" },
  smooth: { borderCurve: "continuous" },
  strong: { fontWeight: "600" },
  centred: { textAlign: "center" },
  line: { flexDirection: "row", alignItems: "center" },
  fit: { flexShrink: 1, flexGrow: 1 },
  foot: { position: "absolute", left: 0, right: 0, bottom: 0 },
  middle: { flex: 1, justifyContent: "center" },
  lost: { ...StyleSheet.absoluteFill, alignItems: "center", justifyContent: "center" },
  corner: { position: "absolute", left: 0, top: 0, transformOrigin: "left top" },
  page: { flex: 1, overflow: "hidden", backgroundColor: "#ffffff" },
});
