import { createsRoutinesFor } from "@agenteschat/client/lib/audience";
import { FIELD_LIMITS } from "@agenteschat/client/lib/field-limits";
import { LinearGradient } from "expo-linear-gradient";
import { useIsFocused } from "expo-router";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  findNodeHandle,
  Keyboard,
  StyleSheet,
  TextInput,
  type TextInputInstance,
  useWindowDimensions,
  View,
} from "react-native";
import { useOrg } from "@/providers/org";
import { focusField, Icon, IconButton, PressScale, SOFT_BUTTON, Text, useSystemText, useTheme } from "@/ui";
import { dockFill } from "@/ui/field-surface";
import { router } from "@/ui/navigation";
import { withAlpha } from "@/ui/palette";
import { SPACE, TOUCH } from "@/ui/rhythm";
import { os, useFieldText } from "@/ui/Text";
import { CHROME_MAX_SCALE, CONTENT_MAX_SCALE, weights } from "@/ui/type-scale";
import { BackClears } from "../shared/BackClears";
import { useDirectory, useMeId } from "../shared/hooks";
import { HandsKeysOn, letKeysGo, onceDrawn, TAKES_KEYS } from "../shared/KeepsKeys";
import { pickOne } from "../shared/PickerSheet";
import { useLatest } from "../shared/parts";
import { useKeysGone } from "../shared/useKeysGone";
import type { BarControl } from "../tabs/control";
import { type BarMotion, NO_FIELD } from "../tabs/use-bar-motion";
import { EventWrite } from "./EventWrite";
import { createItems } from "./logic";
import { RoutineWrite } from "./RoutineWrite";
import { TaskWrite } from "./TaskWrite";
import { WordPlates } from "./WordPlates";
import type { Made } from "./WriteFoot";
import {
  type Begun,
  namesOf,
  pickOver,
  platesOf,
  readWords,
  standing,
  WRITE_KINDS,
  type WriteKind,
  type WritePicks,
} from "./write";
import { leave, leftOf } from "./written";

/** The glass's edge, and what the words keep around them inside it: a finger there is on them too. */
const PAD = SPACE[3];
const BESIDE = SPACE[2];
/** The words' room with a line in it, and the most they take before they scroll: at any size of letters, `lines`. */
const ROOM = { least: 60, most: 148, lines: 3 } as const;
/** The glass with one line written. */
export const WRITE_LEAST = PAD + SOFT_BUTTON + ROOM.least + 36 + PAD;

const PARTS = { task: TaskWrite, event: EventWrite, routine: RoutineWrite } as const;
const KINDS = ["task", "event", "routine"] as const satisfies readonly WriteKind[];
/** The most each one's words may be: they may all go to what describes it. */
const MOST = {
  task: FIELD_LIMITS.issueDescription,
  event: FIELD_LIMITS.eventDescription,
  routine: FIELD_LIMITS.routinePrompt,
} as const;

/**
 * Where a task, an event or a routine is written in one line (ADR 0339): what it is, the words, and under them what they
 * make, which they say as they are typed and a touch changes (`write.ts`). The line may turn into another of the three,
 * and nothing of it is lost: closed, it waits for the next time.
 *
 * With words in it the glass stays when its keyboard goes, to be read and sent; with none it closes with it.
 */
export function WriteGlass({
  begun,
  keys,
  door,
  onHeight,
  onMade,
  onClose,
}: {
  begun: Begun;
  /** The bar's own motion, which has to know whose the keyboard is as it starts to come up (`useBarMotion`). */
  keys?: Pick<BarMotion, "rides" | "writeTag">;
  /** Whoever ends it from outside asks here: its keyboard goes first. */
  door?: BarControl["writing"];
  onHeight: (height: number) => void;
  onMade: (made: Made, from: Begun) => void;
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  const { colors, scheme, fieldEdges } = useTheme();
  const { orgId, org } = useOrg();
  const dir = useDirectory();
  const meId = useMeId();
  const input = useRef<TextInputInstance | null>(null);
  const [kind, setKind] = useState(begun.kind);
  const [words, setWords] = useState(begun.words);
  const [picked, setPicked] = useState(begun.picked);
  const { base } = begun;
  const [today] = useState(() => new Date());
  const names = useMemo(
    () => namesOf(kind, dir.agents, [...dir.memberById.values()], meId ?? null),
    [kind, dir.agents, dir.memberById, meId],
  );
  const reading = useMemo(
    () => readWords(kind, words, i18n.language, today, names),
    [kind, words, i18n.language, today, names],
  );
  const picks = useMemo(() => standing(kind, picked, reading), [kind, picked, reading]);
  const marks = useMemo(() => platesOf(kind, reading, picks), [kind, reading, picks]);
  const pick = useLatest((patch: WritePicks) => setPicked((was) => pickOver(kind, was, reading, patch)));
  useEffect(() => leave(kind, orgId, words, picked), [kind, orgId, words, picked]);

  // ── How it ends: what follows waits for the keyboard to be let go of, once ──

  const next = useRef<(() => void) | null>(null);
  const ended = useRef(false);
  /** What is being asked of the person over it, whose own keyboard comes back after. */
  const asking = useRef(0);
  const hadKeys = useRef(false);
  const blurred = useLatest(() => {
    if (ended.current || asking.current > 0) return;
    const then = next.current ?? (words.trim() ? null : onClose);
    if (!then) return;
    ended.current = true;
    then();
  });
  const goes = useCallback(
    (then: () => void) => {
      next.current = then;
      letKeysGo(input, blurred);
    },
    [blurred],
  );
  const close = useCallback(() => goes(onClose), [goes, onClose]);
  useEffect(() => door?.hand(close), [door, close]);
  useKeysGone(() => {
    if (asking.current === 0) input.current?.blur();
  });
  const front = useIsFocused();
  useEffect(() => {
    if (!front) input.current?.blur();
  }, [front]);

  const holds = useCallback(async <T,>(asks: () => Promise<T>): Promise<T> => {
    if (asking.current === 0) hadKeys.current = Keyboard.isVisible();
    asking.current += 1;
    try {
      return await asks();
    } finally {
      // Some ask again with what was picked.
      setTimeout(() => {
        asking.current -= 1;
        if (asking.current === 0 && hadKeys.current && !ended.current) focusField(input.current);
      }, 0);
    }
  }, []);
  const ask = useCallback<typeof pickOne>((asked) => holds(() => pickOne({ acts: true, ...asked })), [holds]);

  const makes = useRef<(() => Made) | null>(null);
  const onMake = () => {
    const make = makes.current;
    if (make) goes(() => onMade(make(), { kind, words, picked, base }));
  };
  const onWhole = (at: () => string) =>
    goes(() => {
      const href = at();
      leave(kind, orgId);
      onClose();
      router.push(href as never);
    });

  // ── What it is ──

  const kinds = createItems(org, { createsRoutines: dir.agents.some(createsRoutinesFor) }, KINDS) as WriteKind[];
  const turn = (to: WriteKind) => {
    if (to === kind) return;
    const theirs = leftOf(to, orgId);
    if (words.trim()) leave(kind, orgId, theirs.words, theirs.picked);
    else if (theirs.words) {
      setWords(theirs.words);
      setPicked(theirs.picked);
    }
    setKind(to);
  };
  const pickKind = async () => {
    const to = await ask({
      title: t("mobile.new.kind"),
      value: kind,
      options: kinds.map((key) => {
        const { name, icon } = WRITE_KINDS[key];
        return { key, label: t(name), leading: { kind: "icon", name: icon } };
      }),
    });
    if (to) turn(to as WriteKind);
  };
  const { icon, name } = WRITE_KINDS[kind];
  const label = t(name);

  // The iPhone's field adds its line's height under the words (`fieldText`); Android's stand on the type's own.
  const iosText = useFieldText("title3", weights.regular);
  const androidText = useSystemText("title3", weights.regular);
  const letters = os === "ios" ? iosText : { ...androidText, includeFontPadding: false };
  // With no height of its own a line is the letters and a fifth, as the iPhone draws them.
  const { fontSize = 20, lineHeight = fontSize * 1.2 } = letters;
  const line = Math.ceil(lineHeight * Math.min(useWindowDimensions().fontScale, CONTENT_MAX_SCALE));
  const least = Math.max(ROOM.least, line + 2 * PAD);
  const most = Math.max(ROOM.most, ROOM.lines * line + 2 * PAD);
  /** Whether some of the words are up past their room, where they fade out. */
  const [past, setPast] = useState(false);
  const fill = dockFill(colors, fieldEdges);
  const hint = t(`mobile.new.write.${kind}`);
  const { rides, writeTag } = keys ?? {};
  useLayoutEffect(() => {
    writeTag?.set(findNodeHandle(input.current) ?? NO_FIELD);
    return () => writeTag?.set(NO_FIELD);
  }, [writeTag]);
  const Part = PARTS[kind];
  return (
    <View style={styles.box} onLayout={(e) => onHeight(Math.round(e.nativeEvent.layout.height))}>
      <BackClears filtered onWhole={close} />
      <View style={styles.head}>
        <PressScale
          fill={false}
          disabled={kinds.length < 2}
          onPress={() => void pickKind()}
          accessibilityRole="button"
          accessibilityLabel={`${label}, ${t("mobile.new.kind")}`}
          hitSlop={{ top: REACH, bottom: REACH }}
          style={[styles.kind, { backgroundColor: colors.tonal }]}
          contentStyle={styles.kindIn}
        >
          <Icon name={icon} size={18} color={colors.ink} />
          <Text variant="cardTitle" maxFontSizeMultiplier={CHROME_MAX_SCALE} style={styles.strong}>
            {label}
          </Text>
          {kinds.length > 1 ? <Icon name="chev" size={16} color={colors.ink2} weight="semibold" /> : null}
        </PressScale>
        <IconButton soft icon="x" label={t("mobile.common.close")} onPress={close} />
      </View>
      <View>
        <WordPlates
          words={words}
          marks={marks}
          letters={letters}
          cap={CONTENT_MAX_SCALE}
          room={most - 2 * PAD}
          style={styles.words}
        />
        {words ? null : (
          <View pointerEvents="none" style={styles.words}>
            <Text
              variant="title3"
              numberOfLines={1}
              adjustsFontSizeToFit
              maxFontSizeMultiplier={CHROME_MAX_SCALE}
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
              style={[letters, { color: colors.faint }]}
            >
              {hint}
            </Text>
          </View>
        )}
        <HandsKeysOn input={input}>
          <TextInput
            ref={input}
            autoFocus={TAKES_KEYS}
            multiline
            value={words}
            onChangeText={setWords}
            onScroll={(e) => setPast(e.nativeEvent.contentOffset.y > 1)}
            onFocus={() => rides?.set(true)}
            onBlur={() => onceDrawn(blurred)}
            onSubmitEditing={onMake}
            submitBehavior="submit"
            returnKeyType="send"
            maxLength={MOST[kind]}
            keyboardAppearance={scheme}
            accessibilityLabel={hint}
            maxFontSizeMultiplier={CONTENT_MAX_SCALE}
            // The iPhone measures an emptied field too tall.
            style={[letters, styles.input, { color: colors.ink, minHeight: least, maxHeight: words ? most : least }]}
          />
        </HandsKeysOn>
        {past && words ? (
          <LinearGradient pointerEvents="none" colors={[fill, withAlpha(fill, 0)]} style={styles.past} />
        ) : null}
      </View>
      <Part
        key={kind}
        words={words}
        reading={reading}
        picks={picks}
        base={base}
        pick={pick}
        ask={ask}
        holds={holds}
        onWhole={onWhole}
        makes={makes}
        onMake={onMake}
      />
    </View>
  );
}

/** What a finger's target has past what is as tall as a soft button. */
const REACH = (TOUCH - SOFT_BUTTON) / 2;

const styles = StyleSheet.create({
  // As tall as its words: the glass follows them, from its foot up.
  box: { position: "absolute", left: 0, right: 0, bottom: 0, padding: PAD },
  head: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  kind: { borderRadius: SOFT_BUTTON / 2 },
  kindIn: {
    height: SOFT_BUTTON,
    flexDirection: "row",
    alignItems: "center",
    gap: SPACE[2],
    paddingHorizontal: SPACE[3],
  },
  strong: { fontWeight: weights.semibold },
  // Android cuts scrolled words at the field's own padding, the iPhone at its edge.
  past: { position: "absolute", top: os === "android" ? PAD : 0, left: 0, right: 0, height: SPACE[4] },
  // Where the field's words stand in it: what lies under them does too.
  words: { position: "absolute", top: PAD, left: BESIDE, right: BESIDE },
  input: {
    width: "100%",
    paddingTop: PAD,
    paddingBottom: PAD,
    paddingHorizontal: BESIDE,
    ...(os === "android" ? { textAlignVertical: "top" as const } : null),
  },
});
