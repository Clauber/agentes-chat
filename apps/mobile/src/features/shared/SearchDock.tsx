import { useCallback, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, type TextInputInstance, View } from "react-native";
import { DOCK, type DockShape, Icon, IconButton, PressScale, Text, useTheme } from "@/ui";
import { FIELD_COLUMNS } from "@/ui/Composer";
import { SPACE } from "@/ui/rhythm";
import { CHROME_MAX_SCALE } from "@/ui/type-scale";
import { FIELD_LEAST, GlassField } from "./GlassField";
import { letKeysGo } from "./KeepsKeys";
import { useLatest } from "./parts";

export interface SearchDock {
  /** What is looked for, as it is typed. */
  q: string;
  /** Something is looked for, or about to be: a page whose glass is for something else at rest gives it to the search. */
  on: boolean;
  /** To the field, from a button of the page's own. */
  open: () => void;
  /** The page's glass (`Dock`), in the shape of what is in one's hands: the search at rest, or its field. */
  shape: DockShape;
  clear: () => void;
  /** Out of the field, what is looked for kept: the glass is for something else for a moment. */
  close: () => void;
  /** Out of the search, with nothing looked for: the page's glass is about to be for something else. */
  leave: () => void;
}

/**
 * A page's search as the one glass at its foot (ADR 0339), under the thumb: at rest it says what may be looked for, or
 * what is; pressed, it is the field, over the keyboard, and the page shows what it finds as one types. Leaving the field
 * keeps what was typed, and the × takes it off. `onOpen`: the page goes to where it shows what is found.
 */
export function useSearchDock(hint: string, onOpen?: () => void): SearchDock {
  const [q, setQ] = useState("");
  const [writing, setWriting] = useState(false);
  const [tall, setTall] = useState<number>(FIELD_LEAST);
  const opens = useLatest(() => {
    onOpen?.();
    setWriting(true);
  });
  const clear = useCallback(() => setQ(""), []);
  const close = useCallback(() => setWriting(false), []);
  const leave = useCallback(() => {
    setQ("");
    setWriting(false);
  }, []);
  const shape = useMemo<DockShape>(
    () =>
      writing
        ? {
            key: "search-field",
            height: Math.max(FIELD_LEAST, tall),
            side: DOCK.keys.side,
            content: <Field q={q} hint={hint} onChange={setQ} onHeight={setTall} onClose={close} />,
          }
        : { key: "search", height: DOCK.height, content: <Rests q={q} hint={hint} onOpen={opens} onClear={clear} /> },
    [writing, tall, q, hint, opens, clear, close],
  );
  return { q, on: writing || q.trim() !== "", open: opens, shape, clear, close, leave };
}

function Field({
  q,
  hint,
  onChange,
  onHeight,
  onClose,
}: {
  q: string;
  hint: string;
  onChange: (q: string) => void;
  onHeight: (height: number) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const input = useRef<TextInputInstance | null>(null);
  return (
    <GlassField
      input={input}
      value={q}
      onChangeText={onChange}
      hint={hint}
      onHeight={onHeight}
      onClose={onClose}
      returnKeyType="search"
      submitBehavior="blurAndSubmit"
      autoCorrect={false}
      start={<Mark />}
      end={
        <View style={styles.end}>
          {/* Takes off what was typed, then the field itself. */}
          <IconButton
            soft
            icon="x"
            label={q ? t("mobile.a11y.clearSearch") : t("mobile.common.close")}
            onPress={() => (q ? onChange("") : letKeysGo(input, onClose))}
          />
        </View>
      }
    />
  );
}

function Rests({ q, hint, onOpen, onClear }: { q: string; hint: string; onOpen: () => void; onClear: () => void }) {
  const { t } = useTranslation();
  const { colors } = useTheme();
  return (
    <View style={styles.rest}>
      <PressScale
        haptic={false}
        onPress={onOpen}
        accessibilityRole="button"
        accessibilityLabel={q ? `${hint}, ${q}` : hint}
        style={styles.fill}
        contentStyle={styles.ask}
      >
        <Mark />
        <Text
          variant="body"
          numberOfLines={1}
          maxFontSizeMultiplier={CHROME_MAX_SCALE}
          style={[styles.fill, { color: q ? colors.ink : colors.muted }]}
        >
          {q || hint}
        </Text>
      </PressScale>
      {q ? <IconButton soft icon="x" label={t("mobile.a11y.clearSearch")} onPress={onClear} /> : null}
    </View>
  );
}

/** Where a face stands in a glass one asks an agent from. */
function Mark() {
  const { colors } = useTheme();
  return (
    <View style={styles.mark}>
      <Icon name="search" size={21} color={colors.muted} />
    </View>
  );
}

const styles = StyleSheet.create({
  rest: { flex: 1, flexDirection: "row", alignItems: "center", paddingEnd: SPACE[2] },
  fill: { flex: 1, minWidth: 0 },
  ask: { flexDirection: "row", alignItems: "center", gap: SPACE[3], paddingStart: SPACE[2], height: DOCK.height },
  mark: { width: 32, height: 32, alignItems: "center", justifyContent: "center" },
  end: { height: FIELD_COLUMNS.button, justifyContent: "center" },
});
