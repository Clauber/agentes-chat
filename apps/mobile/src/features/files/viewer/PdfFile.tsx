import type { ArtifactDetail } from "@agenteschat/client";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { type AccessibilityActionEvent, type HostInstance, Keyboard, StyleSheet, View } from "react-native";
import { PdfUtil } from "react-native-pdf-light";
import Animated, { useAnimatedReaction, useDerivedValue } from "react-native-reanimated";
import { scheduleOnRN, scheduleOnUI } from "react-native-worklets";
import { useScreenReaderOn } from "@/lib/screen-reader";
import { Dock, haptics, SkeletonOver, useDockRoom, useFirstLoad } from "@/ui";
import { NavBarScrim } from "@/ui/navigation";
import { SPACE } from "@/ui/rhythm";
import { touchHeld } from "@/ui/touched";
import { type Cam, type Pt, toWorld } from "../../live-files/canvas/camera";
import { useTwice } from "../../live-files/shared/useTwice";
import { useFileDock } from "../../live-files/talk/FileDock";
import { useMediaPins, useOpenFileTalk, useRevealHere } from "../../live-files/talk/hooks";
import { commentSelection, draftPin, pointMark } from "../../live-files/talk/logic";
import { LoadFailed } from "../../shared/FirstUse";
import { useColors, useMeId, useOrgId } from "../../shared/hooks";
import { PaperBar, PaperHead, usePaper } from "../../shared/PaperPage";
import { PaperScreen } from "../../shared/PaperScreen";
import { useLatest } from "../../shared/parts";
import { usePageBar } from "../../shared/usePageBar";
import { supportsDocumentTalk } from "../document-preview";
import { pdfCopyKey } from "../logic";
import { readablePages } from "../pdf";
import { usePdfCopy } from "../pdf-preview";
import { NoPreview } from "./NoPreview";
import { PdfPlace, PdfScrub, pagesShape } from "./PdfPlace";
import { FIRST_SHEETS, GoesWithPages, PdfBones, PdfPlane, type PdfSource } from "./PdfPlane";
import { pageRead, shows, turns, usePdfCamera, useRides } from "./pdf-camera";
import { pdfLayout, pinAt, sheetAt, spotOn } from "./pdf-view";
import { useFilePage } from "./useFilePage";

/** From the page's facts to the gap over its first sheet. */
const UNDER_HEAD = SPACE[3];

const NONE: ReadonlySet<number> = new Set();

/**
 * A PDF (ADR 0208, ADR 0339): its pages under the file's title, which goes up with them, from a copy in the phone's
 * cache, read once per version. The glass at the foot says what one may ask about it and which page one is on, and is
 * the way through them all. A finger held on a page marks that spot, and the glass takes the words about it with the
 * pin in sight over the keyboard. A tap on a pin opens what was said there.
 */
export function PdfFile({ detail }: { detail: ArtifactDetail }) {
  const { t } = useTranslation();
  const c = useColors();
  const meId = useMeId();
  const [page] = useFilePage(detail);

  // ── The file ───────────────────────────────────────────────────────────────────────────────────────────────────
  const copy = usePdfCopy(detail);
  const path = copy.data?.path;
  const sizes = useQuery({
    queryKey: [...pdfCopyKey(useOrgId(), detail.id, detail.shownVersion), "sizes"],
    queryFn: async () => {
      if (!path) throw new Error("no PDF");
      const read = await PdfUtil.getPageSizes(path);
      if (!readablePages(read)) throw new Error("invalid PDF pages");
      return read;
    },
    enabled: !!path,
    staleTime: Number.POSITIVE_INFINITY,
    retry: false,
  });
  const sheets = useMemo(() => (sizes.data ? pdfLayout(sizes.data) : FIRST_SHEETS), [sizes.data]);
  const count = path && sizes.data ? sheets.length : 0;
  const [failed, setFailed] = useState(NONE);
  const again = async () => {
    // The system may have taken the copy out of the cache since.
    const fresh = await copy.refetch();
    if (fresh.isSuccess) setFailed(NONE);
  };
  const onFailed = useLatest((i: number) => setFailed((all) => new Set(all).add(i)));
  const busy = copy.isFetching;
  const source = useMemo<PdfSource | null>(
    () => (path ? { path, failed, onFailed, busy } : null),
    [path, failed, onFailed, busy],
  );

  // ── Where it stands ────────────────────────────────────────────────────────────────────────────────────────────
  const { bar, covers } = usePageBar();
  const head = useRef<HostInstance>(null);
  const [tall, setTall] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: measured as it is drawn, and again under another title.
  useLayoutEffect(() => {
    head.current?.measure((_x, _y, _width, height) => setTall(Math.round(height)));
  }, [page.title]);
  const lead = tall > bar ? tall + UNDER_HEAD : 0;
  const [foot, setFoot] = useState(0);
  const camera = usePdfCamera(sheets, { over: covers, lead, under: useDockRoom(foot) });
  const { cam, lead: from, held: writes } = camera;
  const { paper } = usePaper(useDerivedValue(() => cam.get().y * cam.get().s + from.get(), [cam, from]));
  const [index, setIndex] = useState(0);
  useAnimatedReaction(
    () => pageRead(camera),
    (now, was) => {
      if (now !== was) scheduleOnRN(setIndex, now);
    },
    [camera],
  );
  const { skeleton, landing } = useFirstLoad(count === 0);

  // ── What is said about it ──────────────────────────────────────────────────────────────────────────────────────
  const file = supportsDocumentTalk("pdf", detail) ? detail : undefined;
  const pins = useMediaPins(file);
  const openTalk = useOpenFileTalk(file);
  const about = (where: Parameters<typeof commentSelection>[1]) => commentSelection(pins, where, detail.shownVersion);
  const talk = useFileDock(file, { edits: false, inSight: count > 0 ? about({ page: index + 1 }) : null });
  const { about: on } = talk;
  const draft = useMemo(
    () =>
      on &&
      draftPin(
        { artifactId: detail.id, kind: "pdf", title: detail.title, selection: on },
        detail.id,
        meId ? { type: "user", id: meId } : null,
      ),
    [on, detail.id, detail.title, meId],
  );
  useEffect(() => {
    const sheet = on?.page ? sheets[on.page - 1] : undefined;
    writes.set(sheet && on?.mark ? spotOn(sheet, on.mark) : null);
  }, [on, sheets, writes]);
  useRevealHere(detail.id, count > 0, ({ page: to = 0, mark }) => {
    const sheet = sheets[to - 1];
    if (sheet) scheduleOnUI(shows, camera, to - 1, mark ? spotOn(sheet, mark) : null);
  });

  // ── What a finger does ─────────────────────────────────────────────────────────────────────────────────────────
  /** The glass is the way through the pages. */
  const [through, setThrough] = useState(false);
  const isTwice = useTwice();
  const moved = useLatest(() => setThrough(false));
  const tapped = useLatest((p: Pt, now: Cam) => {
    const at = toWorld(p, now);
    const pin = pinAt(sheets, pins, at, now.s);
    const broken = !pin && failed.has(sheetAt(sheets, at).index);
    const twice = isTwice(p, pin !== null || broken);
    if (pin) openTalk({ messageId: pin.messageId, selection: null });
    else if (broken) void again();
    else if (twice) scheduleOnUI(turns, camera, p);
    else {
      Keyboard.dismiss();
      setThrough(false);
    }
  });
  const held = useLatest((p: Pt, now: Cam) => {
    if (!file) return;
    const { index: i, at } = sheetAt(sheets, toWorld(p, now));
    const mark = pointMark(at);
    if (!mark) return;
    haptics.medium();
    touchHeld();
    setThrough(false);
    talk.write(about({ mark, page: i + 1 }));
  });
  const reads = useScreenReaderOn();
  const told = reads
    ? ({
        accessible: true,
        accessibilityRole: "adjustable",
        accessibilityLabel: page.title,
        accessibilityValue: { text: t("mobile.files.talk.pdfPage", { page: index + 1, count }) },
        accessibilityHint: file ? t("mobile.files.talk.hint.pdf") : undefined,
        accessibilityActions: [
          { name: "increment" },
          { name: "decrement" },
          ...(failed.has(index) ? [{ name: "activate", label: t("mobile.common.retry") }] : []),
        ],
        onAccessibilityAction: ({ nativeEvent: { actionName } }: AccessibilityActionEvent) => {
          if (actionName === "activate") void again();
          const to = index + (actionName === "increment" ? 1 : actionName === "decrement" ? -1 : 0);
          if (to !== index && to >= 0 && to < count) scheduleOnUI(shows, camera, to, null);
        },
      } as const)
    : null;

  const place = (open: boolean, onPress: (() => void) | null) =>
    count > 1 ? <PdfPlace index={index} count={count} open={open} onPress={onPress} /> : undefined;
  const pages = (onPress: (() => void) | null) =>
    count > 1
      ? pagesShape(
          <PdfScrub camera={camera} index={index} count={count}>
            {place(true, onPress)}
          </PdfScrub>,
        )
      : null;
  const glass = file
    ? (talk.shape ?? (through ? pages(() => setThrough(false)) : talk.rest(place(false, () => setThrough(true)))))
    : pages(null);
  const height = glass?.height ?? 0;
  if (height !== foot) setFoot(height);

  const rides = useRides(camera);
  // It came and can't be read, damaged or closed by a password: another app may open it.
  if (sizes.isError && !sizes.data) return <NoPreview detail={detail} title={t("mobile.files.talk.pdfFailed")} />;
  if (copy.isError && !path)
    return (
      <PaperScreen {...page}>
        <LoadFailed
          size="page"
          title={t("mobile.files.talk.pdfFailed")}
          error={copy.error}
          busy={busy}
          onRetry={() => void again()}
        />
      </PaperScreen>
    );
  return (
    <View style={[styles.page, { backgroundColor: c.bg }]}>
      {source && count > 0 ? (
        <PdfPlane
          camera={camera}
          lead={lead}
          source={source}
          pins={pins}
          draft={draft}
          told={told}
          tapped={tapped}
          held={held}
          moved={moved}
        />
      ) : null}
      {skeleton ? (
        <Animated.View pointerEvents="none" style={[styles.bones, { top: lead }, rides]}>
          <SkeletonOver leaving={landing}>
            <PdfBones />
          </SkeletonOver>
        </Animated.View>
      ) : null}
      <GoesWithPages camera={camera} onMoved={moved}>
        <View ref={head} collapsable={false} onLayout={(e) => setTall(Math.round(e.nativeEvent.layout.height))}>
          <PaperHead paper={paper} title={page.title || " "} chips={page.chips} />
        </View>
      </GoesWithPages>
      <PaperBar paper={paper} title={page.title} actions={page.actions} />
      {glass ? null : <NavBarScrim color={c.bg} />}
      <Dock shape={glass} bright />
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  bones: { position: "absolute", left: 0, right: 0 },
});
