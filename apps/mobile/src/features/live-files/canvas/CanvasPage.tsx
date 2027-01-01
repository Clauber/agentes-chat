import { type LiveAsset, useLiveSelector } from "@agenteschat/client";
import type { PeerState } from "@agenteschat/live/awareness";
import { type ArrowRoute, boundsOf, canvasBackground, fullImageBox, type ImageCrop } from "@agenteschat/live/canvas";
import { useDeferredValue, useEffect, useLayoutEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Keyboard, StyleSheet, useWindowDimensions, View } from "react-native";
import Animated, { makeMutable, useSharedValue } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { scheduleOnUI } from "react-native-worklets";
import * as Y from "yjs";
import {
  Dock,
  type DockShape,
  dockRoom,
  EmptyState,
  FloatingChips,
  type HeaderAction,
  haptics,
  IconButton,
  SkeletonOver,
  SOFT_BUTTON,
  sfSymbolOf,
  useDockRoom,
  useFirstLoad,
  useTheme,
  useToast,
} from "@/ui";
import { useContentWidth } from "@/ui/area";
import { FADE_IN, FADE_OUT } from "@/ui/entrances";
import { SPACE } from "@/ui/rhythm";
import { os } from "@/ui/Text";
import { BackClears } from "../../shared/BackClears";
import { usePushEnded } from "../../shared/hooks";
import { onceDrawn } from "../../shared/KeepsKeys";
import { PaperBar, usePaper } from "../../shared/PaperPage";
import { useLatest } from "../../shared/parts";
import { usePageBar } from "../../shared/usePageBar";
import { FileChips } from "../shared/FileChips";
import { setFollowing } from "../shared/follow";
import { type GlassAsk, GlassDone, GlassInk } from "../shared/GlassTools";
import { Lead } from "../shared/Lead";
import { undoItems, useLiveActions } from "../shared/LiveBar";
import type { LiveFile } from "../shared/useLiveFile";
import { useSaysDeleted } from "../shared/useSaysDeleted";
import { useUndo } from "../shared/useUndo";
import { WordsGlass, wordsShape } from "../shared/WordsGlass";
import { usePhotoPick } from "../slides/photos";
import { useFilePictures } from "../slides/pictures";
import { useFileDock } from "../talk/FileDock";
import { useOpenFileTalk, useRevealHere, useTalkPins } from "../talk/hooks";
import { fieldOf, hintOf } from "./acts";
import { wordsPlace } from "./board";
import { CanvasBones } from "./CanvasBones";
import { type Puts, type Tool, ToolsGlass, toolsShape, WaitsGlass, waitsShape } from "./CanvasGlass";
import { Crop } from "./Crop";
import { followCam, type Pt, viewCenter, type WBox } from "./camera";
import { WHOLE } from "./cropping";
import {
  addArrow,
  addForm,
  addPhotos,
  addStroke,
  addWords,
  cropThing,
  dropThings,
  type Form,
  fitWords,
  holdsAll,
  paintThings,
  type Spot,
  stretchThing,
  takeBackText,
  type Written,
  wordsNow,
  writeWords,
} from "./edits";
import { ArrowRow, FormsRow, PenRow } from "./GlassRow";
import { backs, begins, chooses, type Doing, EMPTY_HANDS, ends, holdsAny, stillThere, takes } from "./held";
import { Ground } from "./Ink";
import { DEFAULT_PEN, type PenStyle } from "./logic";
import { Plane, type Press } from "./Plane";
import {
  brings,
  fits,
  frameOf,
  goes,
  grows,
  nears,
  turns,
  usePlaneCamera,
  type Watched,
  watches,
} from "./plane-camera";
import { boxOfAll, heldBy, tapOn } from "./press";
import { ShowAll } from "./ShowAll";
import { useCanvas } from "./useCanvas";
import { useCanvasActs } from "./useCanvasActs";
import { useCanvasEdits } from "./useCanvasEdits";
import { useCanvasPresence } from "./useCanvasPresence";
import { useCanvasTold } from "./useCanvasTold";
import { useThingGlass } from "./useThingGlass";
import { WordsHeight } from "./WordsHeight";

/** What the page reads and writes in until the file is here. */
const NOWHERE = new Y.Doc();
/** Something of the drawing is under the bar wherever the plane is, as on a page scrolled this far. */
const SCROLLED = 100;
/** How much of the canvas one sees around a place alone, a comment's or someone's pointer (world units). */
const AROUND = 240;
const around = ({ x, y }: Pt): WBox => ({ x: x - AROUND / 2, y: y - AROUND / 2, w: AROUND, h: AROUND });
/** The plane comes to a picture one cuts as to words this small: as close as it gets with all of it in sight. */
const CUTS_AS = 8;

/**
 * A canvas on the phone (ADR 0196 §9, ADR 0339): its drawing runs to the screen's edges, under the bar and the one glass
 * at its foot, which holds the file's agent, the tools, or what one chose and may do with it. A tap chooses a thing and
 * a second one goes into it, its words written in the glass over the keyboard; a hold says what may be done to it, or
 * put there.
 */
export function CanvasPage({ id, file }: { id: string; file: LiveFile }) {
  const { live, detail, title } = file;
  const { orgId, me } = live;
  const { t } = useTranslation();
  const { colors: c } = useTheme();
  const toast = useToast();
  // The slide in is drawn with the bones of it alone: all that is on it may be a lot to draw.
  const arrived = usePushEnded();
  const room = arrived ? file.room : null;
  const doc = room?.doc ?? NOWHERE;
  const view = useCanvas(room);
  const all = useMemo(() => boxOfAll(view), [view]);
  const edits = room !== null && live.mode === "edit";
  const { attempt, does, makes } = useCanvasEdits(room);
  const picture = useFilePictures(orgId, id);
  /** They look around by themselves. */
  const alone = useLatest(() => setFollowing(id, null));

  // ── What is in this person's hands ─────────────────────────────────────────────────────────────────────────────
  const [hands, setHands] = useState(EMPTY_HANDS);
  const there = stillThere(hands.chosen, view.byId);
  if (there !== hands.chosen) setHands(chooses(hands, there, hands.several));
  const { chosen, several } = hands;
  const doing = edits || hands.doing?.what === "comment" ? hands.doing : null;
  const written = doing?.what === "words" ? doing : null;
  const thing = written ? view.byId.get(written.id) : undefined;
  const cutting = doing?.what === "crop" ? doing : null;
  const cut = cutting ? view.byId.get(cutting.id) : undefined;
  const commenting = doing?.what === "comment";
  const tool = edits ? hands.tool : null;
  const draws = doing === null && (tool === "pen" || tool === "arrow") ? tool : null;
  const [pen, setPen] = useState<PenStyle>(DEFAULT_PEN);
  const [route, setRoute] = useState<ArrowRoute>("straight");

  const choose = (ids: readonly string[], more = false) => {
    alone();
    setHands((now) => chooses(now, ids, more));
  };
  const letsGo = () => setHands((now) => (now.chosen.length > 0 ? chooses(now, []) : now));
  const take = (next: Tool | null) => {
    haptics.selection();
    alone();
    setHands((now) => takes(now, next));
  };
  const [tall, setTall] = useState(0);
  const write = (to: Written, made = false) => {
    alone();
    setTall(0);
    setHands((now) => begins(now, { ...to, what: "words", made }));
  };
  const over = (what: Doing) => setHands((now) => ends(now, what));
  /** Someone took it off the canvas meanwhile. */
  const lost = (what: Doing) => {
    over(what);
    toast({ title: t("live.slides.errors.notFound"), icon: "x" });
  };
  const cutLost = cutting !== null && !cut;
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, as it is lost.
  useEffect(() => {
    if (cutLost && cutting) lost(cutting);
  }, [cutLost]);
  // As the writing ends, whatever ends it: a text with nothing in it isn't kept, and the words are one step to undo.
  const leave = useLatest(({ id: of, made }: { id: string; made: boolean }) => {
    if (!room || room.destroyed || !edits) return;
    takeBackText(doc, of, made);
    room.undo.stopCapturing();
  });
  useEffect(() => (written ? () => leave(written) : undefined), [written, leave]);

  // ── What is asked of the file's agent ──────────────────────────────────────────────────────────────────────────
  // What the Drive knows of the file, until the file itself is here.
  const may = room ? edits : detail?.myAccess !== "view";
  const talk = useFileDock(detail, { edits: may });
  const openTalk = useOpenFileTalk(detail);
  const pins = useTalkPins(id, talk.messages);
  const asking = talk.shape?.key === "write";
  // Once the words about it are on their way, what was chosen has served.
  const sent = talk.shape?.key.startsWith("said") ?? false;
  const [wasSent, setWasSent] = useState(sent);
  if (sent !== wasSent) {
    setWasSent(sent);
    if (sent) setHands(chooses(hands, []));
  }
  /** The keyboard goes first, and what changes the page after it. */
  const leaves = (then: () => void) => {
    if (cutting) over(cutting);
    if (!written && !asking) return then();
    Keyboard.dismiss();
    onceDrawn(then);
  };
  const comments = ({ x, y }: Pt) => {
    if (doing) over(doing);
    const point = { x: Math.round(x), y: Math.round(y) };
    // Who said where only has the words left to write.
    openTalk({ selection: { label: t("mobile.live.talk.comment"), point }, text: "" });
  };

  // ── What one puts there ────────────────────────────────────────────────────────────────────────────────────────
  const [shown, setShown] = useState<readonly string[]>([]);
  const comes = (ids: readonly string[]) => {
    choose(ids);
    setShown(ids);
  };
  /** The middle of what one looks at. */
  const middle = () => viewCenter(camera.rest.get() ?? camera.cam.get(), frameOf(camera));
  const addsWords = (what: "note" | "text", spot: Spot = { near: middle() }) => {
    const made = makes(() => addWords(doc, what, spot, me));
    if (!made) return;
    setShown([made]);
    write({ id: made, as: "write" }, true);
  };
  const addsForm = (form: Form) => {
    const made = makes(() => addForm(doc, form, middle(), me));
    if (made) comes([made]);
  };
  const photos = usePhotoPick(orgId, id);
  const puts = useLatest((picked: readonly LiveAsset[]) => {
    const made = picked.length > 0 ? makes(() => addPhotos(doc, picked, middle(), me)) : null;
    // They come a while after one picked them: nobody who writes or draws by then has it taken out of their hands.
    if (made && doing === null && !draws) comes(made);
  });
  const adds = (what: Puts) => {
    if (what !== "photo") return addsWords(what);
    // Who goes to pick one puts the pen down.
    if (draws) setHands((now) => takes(now, "pointer"));
    void photos.pick(10).then(puts);
  };
  const fitsAll = () => {
    alone();
    if (all) scheduleOnUI(fits, camera, all);
  };
  const saysDeleted = useSaysDeleted(room);
  const acts = useCanvasActs({
    orgId,
    fileId: id,
    room,
    view,
    me,
    edits,
    several,
    talk,
    does,
    onWrite: write,
    onCrop: (of) => {
      alone();
      setHands((now) => begins(now, { what: "crop", id: of }));
    },
    onSeveral: () => setHands((now) => chooses(now, now.chosen, true)),
    onMade: comes,
    onDeleted: () => {
      letsGo();
      saysDeleted();
    },
    onAdd: addsWords,
    onComment: comments,
    onFit: fitsAll,
  });

  // ── The finger on it ───────────────────────────────────────────────────────────────────────────────────────────
  const goesInto = (on: string, more: boolean) => {
    const to = tapOn(on, { chosen, view, several: more, edits });
    haptics.selection();
    if ("chooses" in to) choose(to.chooses, more);
    else if ("writes" in to) write({ id: to.writes, as: "write" });
    else if ("opens" in to) acts.run("open", [to.opens]);
    else {
      alone();
      const box = boundsOf([to.nears], view.byId);
      if (box) scheduleOnUI(nears, camera, box);
    }
  };
  /**
   * What a tap and a hold do alike: on a comment it opens, and while one is to be placed, that is its place. On anything
   * else, a thing (`on`) or the plane, `then`; the very thing one writes in is left as it is.
   */
  const pressed = ({ under, at }: Press, then: (on: string | null) => void) => {
    points(at);
    if (commenting) return comments(at);
    if (under && "pin" in under) return leaves(() => openTalk({ messageId: under.pin, selection: null }));
    const on = under?.id ?? null;
    if (!written || on !== written.id) then(on);
  };
  const onTap = (press: Press, twice: boolean) =>
    pressed(press, (on) => {
      // The place to write to the agent only gives way: what one asks about is still in one's hands after it.
      if (asking) Keyboard.dismiss();
      else if (on) leaves(() => goesInto(on, several));
      else if (written) Keyboard.dismiss();
      else if (twice) {
        alone();
        scheduleOnUI(turns, camera, all, press.at);
      } else if (!several) letsGo();
    });
  const onHold = (press: Press) =>
    pressed(press, (on) =>
      leaves(() => {
        if (!on) return acts.plane(press.at);
        const ids = heldBy(on, { chosen, view });
        const about = several ? [...new Set([...chosen, ...ids])] : ids;
        if (!chosen.includes(on)) choose(about, several);
        return acts.things(about);
      }),
    );

  // ── The glass ──────────────────────────────────────────────────────────────────────────────────────────────────
  // biome-ignore lint/correctness/useExhaustiveDependencies: made with the cut, which begins at what the picture shows.
  const kept = useMemo(() => cutting && makeMutable<ImageCrop>(cut?.crop ?? WHOLE), [cutting]);
  const { agent, label } = talk;
  const ask = (run: () => void): GlassAsk | null =>
    agent && label ? { agentId: agent.id, label, onPress: run } : null;
  const thingGlass = useThingGlass({
    orgId,
    view,
    held: hands,
    edits,
    ask: ask(() => acts.run("ask", chosen)),
    run: acts.run,
    onMore: acts.things,
    onWrite: write,
    onPaint: () => setHands((now) => ({ ...now, paints: !now.paints })),
    onTone: (things, tone) => {
      haptics.selection();
      does(() => paintThings(doc, things, tone));
    },
    onDone: () => setHands((now) => ({ ...now, several: false })),
  });
  const glass = (): DockShape => {
    if (written)
      return wordsShape(
        tall,
        <WordsGlass
          key={`${written.as} ${written.id}`}
          doc={doc}
          read={() => wordsNow(doc, written)}
          write={(words) => attempt(() => writeWords(doc, written, words))}
          hint={t(thing ? hintOf(thing) : "live.canvas.placeholders.text")}
          label={t(thing ? fieldOf(thing, written.as) : "live.canvas.textBox.text")}
          ask={ask(() => {
            over(written);
            // A text with nothing in it goes as its writing ends, so there is nothing of it to ask about.
            if (thing?.type === "text" && !wordsNow(doc, written)?.trim()) talk.write();
            else acts.run("ask", [written.id]);
          })}
          onHeight={setTall}
          onClose={() => over(written)}
          onGone={() => lost(written)}
        />,
      );
    if (talk.shape && asking) return talk.shape;
    if (cutting && kept)
      return waitsShape(
        "crop",
        <WaitsGlass
          says={t("live.canvas.image.crop")}
          start={<IconButton soft icon="x" label={t("live.canvas.crop.cancel")} onPress={() => over(cutting)} />}
          end={
            <GlassDone
              size={SOFT_BUTTON}
              label={t("live.canvas.crop.apply")}
              onPress={() => {
                does(() => cropThing(doc, cutting.id, kept.get()));
                over(cutting);
              }}
            />
          }
        />,
      );
    if (doing && commenting)
      return waitsShape(
        "comment",
        <WaitsGlass
          says={t("mobile.live.canvas.commentHint")}
          end={<IconButton soft icon="x" label={t("mobile.common.cancel")} onPress={() => over(doing)} />}
        />,
      );
    if (thingGlass) return thingGlass;
    if (talk.shape) return talk.shape;
    if (tool)
      return toolsShape(
        tool === "pen" ? (
          <PenRow pen={pen} onPen={setPen} />
        ) : tool === "arrow" ? (
          <ArrowRow ink={pen.color} route={route} onInk={(color) => setPen({ ...pen, color })} onRoute={setRoute} />
        ) : tool === "forms" ? (
          <FormsRow onForm={addsForm} />
        ) : null,
        <ToolsGlass
          tool={tool}
          sending={photos.busy > 0}
          onTool={(next) => take(next === tool ? "pointer" : next)}
          onPut={adds}
          onClose={() => take(null)}
        />,
      );
    return talk.rest(
      may ? (
        <GlassInk
          icon="draw"
          size={SOFT_BUTTON}
          label={t("mobile.live.canvas.tools.label")}
          onPress={() => take("pen")}
        />
      ) : undefined,
    );
  };
  const shape = glass();

  // ── Where one looks ────────────────────────────────────────────────────────────────────────────────────────────
  const { covers } = usePageBar();
  const preview = detail?.content.kind === "canvas" ? detail.content.preview : undefined;
  const camera = usePlaneCamera({
    over: covers + SPACE[2],
    under: useDockRoom(shape.height),
    of: room ?? preview ?? null,
    opens: () => (room ? all : (preview?.bounds ?? null)),
  });
  // biome-ignore lint/correctness/useExhaustiveDependencies: as they come, in the first drawing that has them.
  useLayoutEffect(() => {
    const box = boundsOf(shown, view.byId);
    if (box) scheduleOnUI(brings, camera, box);
  }, [shown]);
  useLayoutEffect(() => {
    if (all) scheduleOnUI(grows, camera, all);
  }, [camera, all]);
  const watched = useMemo<Watched | null>(() => {
    if (written && thing) return wordsPlace(thing, written.as, view.byId);
    return cut ? { box: fullImageBox(cut), size: CUTS_AS } : null;
  }, [written, thing, cut, view]);
  useEffect(() => {
    scheduleOnUI(watches, camera, watched);
  }, [camera, watched]);
  useRevealHere(id, room !== null, ({ shapes = [], point }) => {
    const ids = stillThere(shapes, view.byId);
    const box = boundsOf(ids, view.byId) ?? (point ? around(point) : null);
    if (!box) return;
    choose(ids);
    scheduleOnUI(nears, camera, box, 1);
  });

  // ── Everyone else ──────────────────────────────────────────────────────────────────────────────────────────────
  const points = useCanvasPresence({
    room,
    camera,
    chosen,
    changes: edits && (chosen.length > 0 || doing !== null || draws !== null),
  });
  const goesTo = ({ view: theirs, sel, cursor }: PeerState) => {
    if (theirs) return scheduleOnUI(goes, camera, followCam(theirs, frameOf(camera)));
    const box = boundsOf(sel?.canvas ?? [], view.byId) ?? (cursor ? around(cursor) : null);
    if (box) scheduleOnUI(brings, camera, box);
  };
  const told = useCanvasTold({
    view,
    chosen,
    camera,
    edits,
    onChoose: choose,
    onInto: (on) => goesInto(on, false),
    onMenu: acts.things,
  });

  // ── The page ───────────────────────────────────────────────────────────────────────────────────────────────────
  const insets = useSafeAreaInsets();
  const screen = { width: useContentWidth(), height: useWindowDimensions().height };
  const { paper } = usePaper(useSharedValue(SCROLLED));
  const ground = useLiveSelector(room, canvasBackground) ?? preview?.bg ?? "dots";
  const { skeleton, landing } = useFirstLoad(room === null);
  // The slide begins without them.
  const bones = useDeferredValue(preview ?? null, null);
  const { undoes, redoes } = useUndo(room);
  const ofFile = useLiveActions({
    live,
    title,
    detail,
    menu: [
      { icon: "expand", sf: sfSymbolOf("expand") ?? "circle", label: t("live.canvas.zoom.fitAll"), onPress: fitsAll },
      {
        icon: "comment",
        sf: sfSymbolOf("comment") ?? "circle",
        label: t("mobile.live.canvas.tools.comment"),
        onPress: () =>
          leaves(() => {
            alone();
            setHands((now) => begins(now, { what: "comment" }));
          }),
      },
    ],
  });
  // With the tools open, what one just did is a touch away from being undone.
  const [undo, redo] = room ? undoItems(t, room) : [];
  const actions: HeaderAction[] =
    tool && undo && redo
      ? [
          { ...undo, disabled: !undoes },
          { ...redo, disabled: !redoes },
        ]
      : ofFile;
  const letsGoBack = useLatest(() => {
    if (written) Keyboard.dismiss();
    else setHands(backs);
  });
  const arrow = useMemo(() => ({ route, ink: pen.color }), [route, pen.color]);
  return (
    <View style={[styles.page, { backgroundColor: c.bg }]}>
      <Ground camera={camera} kind={ground} />
      {room ? (
        <Plane
          room={room}
          view={view}
          camera={camera}
          chosen={chosen}
          free={edits && doing === null && !draws}
          tool={commenting ? "comment" : draws}
          pen={pen}
          arrow={arrow}
          pins={pins}
          picture={picture}
          me={me}
          told={told}
          onTap={onTap}
          onHold={onHold}
          onMoved={alone}
          onDrop={(ids, by) => does(() => dropThings(doc, ids, by))}
          onStretch={(of, box) => does(() => stretchThing(doc, of, box))}
          onStroke={(line, zoom) => makes(() => addStroke(doc, line, zoom, pen, me))}
          onArrow={(from, to) => makes(() => addArrow(doc, from, to, arrow, me))}
        />
      ) : null}
      {skeleton && bones ? (
        <View pointerEvents="none" style={StyleSheet.absoluteFill}>
          <SkeletonOver leaving={landing}>
            <View style={screen}>
              <CanvasBones preview={bones} camera={camera} picture={picture} />
            </View>
          </SkeletonOver>
        </View>
      ) : null}
      {cut && kept ? <Crop shape={cut} kept={kept} camera={camera} picture={picture} /> : null}
      {room && !all && !draws && !commenting ? (
        <Animated.View
          {...(camera.still ? null : { entering: FADE_IN, exiting: FADE_OUT })}
          pointerEvents="none"
          style={[styles.empty, { top: covers, bottom: dockRoom(os, insets.bottom) }]}
        >
          <EmptyState
            size="panel"
            icon="canvas"
            title={t("live.canvas.empty.title")}
            subtitle={t(edits ? "mobile.live.canvas.emptyText" : "live.canvas.empty.readOnly")}
          />
        </Animated.View>
      ) : null}
      {written?.as === "write" && thing && holdsAll(thing) ? (
        <WordsHeight of={thing} onHeight={(height) => fitWords(doc, thing.id, height)} />
      ) : null}
      <PaperBar paper={paper} title={title} actions={actions} always joined />
      <FloatingChips top={covers + SPACE[2]} on={!cut}>
        <FileChips live={live} kind="canvas" detail={detail} leaves={leaves}>
          <ShowAll camera={camera} view={view} onPress={fitsAll} />
        </FileChips>
      </FloatingChips>
      <Dock shape={shape} ground={null} />
      <Lead
        live={live}
        fileId={id}
        quiet={doing !== null || talk.shape !== null}
        over={shape.height}
        place={placeOf}
        onGo={goesTo}
      />
      <BackClears filtered={holdsAny({ doing, chosen, tool })} onWhole={letsGoBack} />
    </View>
  );
}

/** What tells where someone is from where they were: what they see, else the things in their hands, else their pointer. */
const placeOf = ({ view, sel, cursor }: PeerState) =>
  view
    ? `${view.x} ${view.y} ${view.w} ${view.h} ${view.zoom}`
    : (sel?.canvas?.join(" ") ?? (cursor ? `${cursor.x} ${cursor.y}` : null));

const styles = StyleSheet.create({
  page: { flex: 1 },
  empty: { position: "absolute", left: 0, right: 0, justifyContent: "center" },
});
