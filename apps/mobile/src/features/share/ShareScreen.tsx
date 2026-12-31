import { keys, useAllAgents, useApi, useBlockedPeople, useChannels, useDms } from "@agenteschat/client";
import { type ForwardPlace, forwardPlaces, matchPlaces, placeName } from "@agenteschat/client/lib/forward";
import { makesAgents } from "@agenteschat/client/lib/permissions";
import { markTerms } from "@agenteschat/client/lib/search-filters";
import { useTrueSheetNavigation } from "@lodev09/react-native-true-sheet/navigation/expo-router";
import { useQueryClient } from "@tanstack/react-query";
import { Image } from "expo-image";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Keyboard, StyleSheet, View } from "react-native";
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { useOrg } from "@/providers/org";
import {
  Button,
  EmptyState,
  GroupedHeader,
  GroupedList,
  GroupedRow,
  haptics,
  Icon,
  PixelOrbit,
  SearchField,
  SheetFoot,
  SheetScreen,
  SheetTitle,
  SkeletonList,
  Text,
  useReducedMotion,
  useTheme,
} from "@/ui";
import { router } from "@/ui/navigation";
import { PlaceFace } from "../forward/PlaceFace";
import { chatHref } from "../links/logic";
import { LoadFailed, NoMatch } from "../shared/FirstUse";
import { useDirectory, useErrorToast, useMeId, useOrgId } from "../shared/hooks";
import { goBack } from "../shared/parts";
import { TextArea } from "../shared/TextArea";
import { handShare } from "./handoff";
import { clearShare, SHARE_MAX_FILES, type Shared, type SharedFile, shareMessage, useShared } from "./inbox";

/** The sheet at rest shows what came and the first conversations; typing takes the whole screen. */
const DETENTS_REST = [0.72, 1];
const DETENTS_TYPING = [1];
const THUMB = 64;
/** Thumbnails shown; past them, "+N" on the last one. */
const THUMBS = 4;
/** How long the face takes to catch what was sent before its conversation opens. */
const CATCH_MS = 280;
/** Shared, nothing arrived from the system after this long: say there's nothing to send. */
const WAIT_MS = 3000;
const EASE_OUT = Easing.bezier(0.23, 1, 0.32, 1);

/**
 * "Compartilhar com…": what another app shared through the system's share sheet (photos, a video, documents, a link,
 * some text), sent to one conversation. On top, what came (thumbnails, file names, the text), then an optional line of
 * your own, then where it can go: the places a message is forwarded to (`forwardPlaces`), people, agents and channels,
 * the latest talked in first; one tap picks, "Enviar para Dora" sends. What is typed in the search shows its
 * conversations right under it: what came and the line step out of the way until it is cleared.
 * Sending, the face catches it (a short pop, an agent's "thinking" look, one light tap) and the conversation opens,
 * where the photos and the words go out through its own sending, as one message, tried again there if it fails.
 * The send button is the sheet's foot (`SheetFoot`): it rises over the keyboard while the line is typed, so sending
 * never waits for the keyboard to go.
 */
export function ShareScreen() {
  const { t } = useTranslation();
  const navigation = useTrueSheetNavigation();
  const reduced = useReducedMotion();
  const api = useApi();
  const orgId = useOrgId();
  const { org } = useOrg();
  const creates = makesAgents(org);
  const qc = useQueryClient();
  const failed = useErrorToast();
  const dir = useDirectory();
  const everyone = useAllAgents(orgId);
  const channels = useChannels(orgId);
  const dms = useDms(orgId);
  const blocked = useBlockedPeople(orgId);
  const meId = useMeId();
  const shared = useShared();
  const places = useMemo(
    () =>
      org
        ? forwardPlaces({
            org,
            me: meId ?? "",
            channels: channels.data ?? [],
            dms: dms.data ?? [],
            members: [...dir.memberById.values()],
            agents: dir.agents,
            blocked,
          })
        : [],
    [org, meId, channels.data, dms.data, dir.memberById, dir.agents, blocked],
  );
  const unread = [channels, dms, everyone].filter((q) => q.isError && !q.data);
  const [query, setQuery] = useState("");
  const typed = query.trim();
  const shown = matchPlaces(places, query);
  /** The place picked, by its key: a person's or an agent's id, a channel's. */
  const [to, setTo] = useState<string | null>(null);
  const [line, setLine] = useState("");
  const [typing, setTyping] = useState(false);
  const [searching, setSearching] = useState(false);
  const [sending, setSending] = useState(false);
  // The system hands the share over a moment after the app opens: wait for it, then say there's nothing.
  const [gaveUp, setGaveUp] = useState(false);
  useEffect(() => {
    if (shared) return;
    const timer = setTimeout(() => setGaveUp(true), WAIT_MS);
    return () => clearTimeout(timer);
  }, [shared]);

  // Typing the line or a name, the sheet takes the whole screen; done, it may rest lower again. The route is a TrueSheet screen
  // (`app/(app)/_layout.tsx`): its heights are its `detents`.
  useEffect(() => {
    navigation.setOptions({ detents: typing || searching || typed ? DETENTS_TYPING : DETENTS_REST });
  }, [navigation, typing, searching, typed]);

  // What came moves toward the picked one as the face catches it: one gesture, the preview leading into the face.
  const sent = useSharedValue(0);
  const previewStyle = useAnimatedStyle(() => ({
    opacity: 1 - sent.get() * 0.6,
    transform: [{ translateY: sent.get() * 12 }, { scale: 1 - sent.get() * 0.04 }],
  }));

  const picked = places.find((p) => p.key === to) ?? null;
  // Picked among the share sheet's suggestions (ADR 0213): that one, chosen already, unless the person chose another.
  const suggested = shared?.to?.orgId === orgId ? shared.to.id : null;
  useEffect(() => {
    if (suggested && places.some((p) => p.key === suggested)) setTo((now) => now ?? suggested);
  }, [suggested, places]);
  // Cancelled or swiped away while the conversation opened: nothing is handed over, nothing replaces the screen.
  const left = useRef(false);
  useEffect(() => {
    left.current = false;
    return () => {
      left.current = true;
    };
  }, []);
  const cancel = () => {
    left.current = true;
    Keyboard.dismiss();
    clearShare();
    goBack();
  };
  // Handed over once, however fast the button is tapped.
  const going = useRef(false);
  const send = async () => {
    if (!shared || !picked || going.current) return;
    going.current = true;
    Keyboard.dismiss();
    setSending(true);
    haptics.light();
    const started = Date.now();
    sent.set(reduced ? 1 : withTiming(1, { duration: CATCH_MS - 60, easing: EASE_OUT }));
    try {
      let channelId = picked.channelId;
      if (!channelId) {
        const first = picked.kind === "person" ? { userId: picked.id } : { agentId: picked.id };
        ({ channelId } = await api.dms.open(orgId, first));
        void qc.invalidateQueries({ queryKey: keys.dms(orgId) });
      }
      if (left.current) return;
      handShare({ channelId, files: shared.files.slice(0, SHARE_MAX_FILES), text: shareMessage(line, shared) });
      clearShare();
      // The catch plays out (it started with the tap), then the conversation: no wait added past a slow network.
      const rest = reduced ? 0 : Math.max(0, CATCH_MS - (Date.now() - started));
      const href = chatHref(channelId);
      setTimeout(() => router.replace(href), rest);
    } catch (e) {
      going.current = false;
      sent.set(withTiming(0, { duration: 160, easing: EASE_OUT }));
      setSending(false);
      failed(e);
    }
  };

  return (
    <SheetScreen>
      <SheetTitle
        title={t("mobile.share.title")}
        onClose={cancel}
        under={
          shared && (places.length > 0 || typed) ? (
            <SearchField
              value={query}
              onChangeText={setQuery}
              onFocus={() => setSearching(true)}
              onBlur={() => setSearching(false)}
              placeholder={t("forward.search")}
              accessibilityLabel={t("forward.search")}
              autoCorrect={false}
              returnKeyType="search"
              editable={!sending}
            />
          ) : undefined
        }
      />
      {!shared ? (
        gaveUp ? (
          // The sheet's whole content, not a line of a list: its mark over the words, with room around them.
          <EmptyState
            size="panel"
            icon="share"
            title={t("mobile.share.nothing")}
            subtitle={t("mobile.share.nothingHint")}
          />
        ) : (
          <View style={styles.waiting}>
            <PixelOrbit color="sky" size={16} />
            <Text variant="subhead" tone="muted">
              {t("mobile.share.waiting")}
            </Text>
          </View>
        )
      ) : (
        <>
          {typed ? null : (
            <>
              <Animated.View style={previewStyle}>
                <Preview shared={shared} />
              </Animated.View>
              {/* The app's text field, one line here: a word to go with what came. */}
              <TextArea
                value={line}
                onChangeText={setLine}
                placeholder={t("mobile.share.line")}
                accessibilityLabel={t("mobile.share.line")}
                onFocus={() => setTyping(true)}
                onBlur={() => setTyping(false)}
                returnKeyType="done"
                submitBehavior="blurAndSubmit"
                multiline={false}
                minHeight={44}
                editable={!sending}
              />
            </>
          )}
          {unread.length > 0 ? (
            <LoadFailed error={unread[0]?.error} onRetry={() => void Promise.all(unread.map((q) => q.refetch()))} />
          ) : channels.isLoading || dms.isLoading || dir.loading ? (
            <SkeletonList rows={6} />
          ) : shown.length > 0 ? (
            <>
              <GroupedHeader>{t("mobile.share.to")}</GroupedHeader>
              <GroupedList>
                {shown.map((p) => (
                  <GroupedRow
                    key={p.key}
                    leading={<CatchingFace place={p} catching={sending && p.key === to} />}
                    label={p.name}
                    {...(typed ? { labelParts: markTerms(p.name, [typed]) } : {})}
                    {...(p.about ? { sub: p.about } : {})}
                    checked={p.key === to}
                    disabled={sending}
                    onPress={() => {
                      haptics.selection();
                      setTo(p.key);
                    }}
                  />
                ))}
              </GroupedList>
            </>
          ) : typed ? (
            <NoMatch q={typed} onClear={() => setQuery("")} />
          ) : dir.agents.length > 0 || dir.memberById.size > 1 ? (
            <EmptyState size="inline" title={t("mobile.share.noneTakes")} />
          ) : (
            <EmptyState
              size="inline"
              title={t("mobile.share.noAgents")}
              subtitle={t("mobile.share.noAgentsHint")}
              action={
                creates ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    label={t("mobile.share.createAgent")}
                    onPress={() => router.replace("/new-agent")}
                  />
                ) : undefined
              }
            />
          )}
        </>
      )}
      {shared ? (
        <SheetFoot>
          <Button
            variant="primary"
            wide
            label={picked ? t("mobile.share.send", { name: placeName(picked) }) : t("mobile.share.pick")}
            disabled={picked === null || sending}
            loading={sending}
            onPress={() => void send()}
          />
        </SheetFoot>
      ) : null}
    </SheetScreen>
  );
}

/**
 * The face in its row. Catching what was sent: it pops a little (in fast, settling on a soft spring) and an agent takes
 * its "thinking" look, already reading. Under reduced motion only the look changes.
 */
function CatchingFace({ place, catching }: { place: ForwardPlace; catching: boolean }) {
  const reduced = useReducedMotion();
  const scale = useSharedValue(1);
  useEffect(() => {
    if (!catching || reduced) return;
    scale.set(
      withSequence(
        withTiming(1.14, { duration: 140, easing: EASE_OUT }),
        withSpring(1, { duration: 360, dampingRatio: 0.55 }),
      ),
    );
  }, [catching, reduced, scale]);
  const style = useAnimatedStyle(() => ({ transform: [{ scale: scale.get() }] }));
  return (
    <Animated.View style={style}>
      <PlaceFace place={place} reading={catching} />
    </Animated.View>
  );
}

/** What came: up to four thumbnails ("+N" on the last), the other files as named lines, then the text. */
function Preview({ shared }: { shared: Shared }) {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const files = shared.files.slice(0, SHARE_MAX_FILES);
  const pictures = files.filter((f) => f.type.startsWith("image/") || f.type.startsWith("video/"));
  const others = files.filter((f) => !pictures.includes(f));
  const shown = pictures.slice(0, THUMBS);
  const extra = pictures.length - shown.length;
  return (
    <View style={[styles.preview, { backgroundColor: colors.raised }]}>
      {shown.length > 0 ? (
        <View style={styles.thumbs}>
          {shown.map((f, i) => (
            <Thumb key={f.uri} file={f} more={i === shown.length - 1 && extra > 0 ? extra : 0} />
          ))}
        </View>
      ) : null}
      {others.map((f) => (
        <View key={f.uri} style={styles.fileLine}>
          <Icon name="file" size={17} color={colors.muted} />
          <Text variant="body" numberOfLines={1} ellipsizeMode="middle" style={styles.grow}>
            {f.name}
          </Text>
        </View>
      ))}
      {shared.text ? (
        <Text variant="subhead" tone="muted" numberOfLines={3}>
          {shared.text}
        </Text>
      ) : null}
      {shared.files.length > SHARE_MAX_FILES ? (
        <Text variant="footnote" tone="faint">
          {t("mobile.share.firstTen", { count: SHARE_MAX_FILES })}
        </Text>
      ) : null}
    </View>
  );
}

function Thumb({ file, more }: { file: SharedFile; more: number }) {
  const { t } = useTranslation();
  const { colors } = useTheme();
  return (
    <View style={[styles.thumb, { backgroundColor: colors.sunken }]}>
      <Image source={{ uri: file.uri }} contentFit="cover" transition={0} style={StyleSheet.absoluteFill} />
      {file.type.startsWith("video/") ? (
        <View style={styles.play}>
          <Icon name="play" size={14} color="#fff" />
        </View>
      ) : null}
      {more > 0 ? (
        <View style={styles.more}>
          <Text variant="title" style={styles.moreText} maxFontSizeMultiplier={1.3}>
            {t("mobile.share.more", { count: more })}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  grow: { flex: 1, minWidth: 0 },
  waiting: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, paddingVertical: 32 },
  // What came, on the sheet's one soft card: thumbnails, names and text 8 apart.
  preview: { borderRadius: 20, borderBottomLeftRadius: 6, padding: 12, gap: 8 },
  thumbs: { flexDirection: "row", gap: 8 },
  // Concentric with the card: its 20 corner less the 12 inside.
  thumb: { width: THUMB, height: THUMB, borderRadius: 8, overflow: "hidden" },
  play: {
    position: "absolute",
    right: 4,
    bottom: 4,
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: "rgba(0, 0, 0, 0.45)",
    alignItems: "center",
    justifyContent: "center",
  },
  more: {
    ...StyleSheet.absoluteFill,
    backgroundColor: "rgba(0, 0, 0, 0.45)",
    alignItems: "center",
    justifyContent: "center",
  },
  moreText: { color: "#fff", fontVariant: ["tabular-nums"] },
  fileLine: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: 24 },
});
