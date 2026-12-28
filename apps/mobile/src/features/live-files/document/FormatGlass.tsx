import type { DocBlock } from "@agenteschat/live/document";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Keyboard, StyleSheet, TextInput, type TextInputInstance, View } from "react-native";
import { type DockShape, PressScale, SideScroll, Text, useTheme } from "@/ui";
import { inputText } from "@/ui/Composer";
import { SPACE } from "@/ui/rhythm";
import { CHROME_MAX_SCALE } from "@/ui/type-scale";
import { HandsKeysOn, onceDrawn, TAKES_KEYS } from "../../shared/KeepsKeys";
import { useKeysGone } from "../../shared/useKeysGone";
import { type GlassAsk, GlassAsks, GlassDone, GlassTool, GlassTools, TOOLS_H, toolsShape } from "../shared/GlassTools";
import { wordsStyle } from "./DocWords";
import { BLOCK_FORMS, type BlockForm, formOf, inForm, toggledList } from "./logic";
import type { Lit, Writing, WritingState } from "./writing";

/**
 * The glass over the keyboard while one writes in a document (ADR 0200, ADR 0339): the tools for the words in one's
 * hands. "Aa" turns it into everything their block can be, a link into the place for its address, and either back.
 */
export function formatShape({
  writing,
  state: { lit, over },
  block,
  ask,
  onChoose,
}: {
  writing: Writing;
  state: WritingState;
  /** The one written in. */
  block: DocBlock;
  ask: GlassAsk | null;
  /** Goes on from the words in one's hands to choosing across the document. */
  onChoose: () => void;
}): DockShape {
  switch (over) {
    case "styles":
      return toolsShape(
        "styles",
        <Forms
          now={formOf(block)}
          onForm={(form) => writing.restyle((b) => inForm(b, form))}
          onBack={() => writing.styles(false)}
        />,
      );
    case "address":
      return toolsShape("link", <Address writing={writing} />);
    case "tools":
      return toolsShape("format", <Tools writing={writing} lit={lit} block={block} ask={ask} onChoose={onChoose} />);
  }
}

/** What the tool for the words' style is drawn as, in every language. */
const LETTERS = "Aa";

/** The tool for what the words are. `form`: what all of them are now. */
export function FormTool({ form, onPress }: { form: BlockForm | null; onPress: () => void }) {
  const { t } = useTranslation();
  const style = t("mobile.live.doc.style");
  return (
    <GlassTool label={form ? `${style}, ${t(FORMS[form])}` : style} onPress={onPress}>
      <Text variant="title" maxFontSizeMultiplier={1}>
        {LETTERS}
      </Text>
    </GlassTool>
  );
}

function Tools({
  writing,
  lit,
  block,
  ask,
  onChoose,
}: {
  writing: Writing;
  lit: Lit;
  block: DocBlock;
  ask: GlassAsk | null;
  onChoose: () => void;
}) {
  const { t } = useTranslation();
  const form = formOf(block) ?? "paragraph";
  const numbered = form === "numbers";
  // Code holds words alone.
  const plain = form === "code";
  return (
    <GlassTools>
      <FormTool form={form} onPress={() => writing.styles(true)} />
      <GlassTool
        icon="bold"
        label={t("mobile.live.doc.bold")}
        on={lit.bold}
        disabled={plain}
        onPress={() => writing.toggle("bold")}
      />
      <GlassTool
        icon="italic"
        label={t("mobile.live.doc.italic")}
        on={lit.italic}
        disabled={plain}
        onPress={() => writing.toggle("italic")}
      />
      <GlassTool
        icon={numbered ? "numberedList" : "bulletList"}
        label={t(numbered ? FORMS.numbers : FORMS.bullets)}
        on={numbered || form === "bullets"}
        onPress={() => writing.restyle((b) => toggledList(b, numbered ? "ordered" : "bullet"))}
      />
      <GlassTool icon="link" label={t("mobile.live.doc.link")} on={lit.link} disabled={plain} onPress={writing.link} />
      <GlassTool icon="choose" label={t("channel.selectText")} onPress={onChoose} />
      {ask ? <GlassAsks {...ask} /> : null}
      <GlassDone label={t("mobile.common.done")} onPress={() => Keyboard.dismiss()} />
    </GlassTools>
  );
}

const FORMS = {
  paragraph: "mobile.live.doc.styles.paragraph",
  h1: "mobile.live.doc.styles.h1",
  h2: "mobile.live.doc.styles.h2",
  h3: "mobile.live.doc.styles.h3",
  bullets: "mobile.live.doc.bullets",
  numbers: "mobile.live.doc.numbers",
  quote: "mobile.live.doc.styles.quote",
  code: "mobile.live.doc.styles.code",
} as const satisfies Record<BlockForm, string>;

/** Each form's words at the size a page has them. */
const SIZE = { app: 1, system: 1 };
const BLANK: DocBlock = { type: "paragraph", runs: [] };

/** Everything words can be, each in the look it gives, the one they all are `now` on a plate. */
export function Forms({
  now,
  onForm,
  onBack,
}: {
  now: BlockForm | null;
  onForm: (form: BlockForm) => void;
  onBack: () => void;
}) {
  const { t } = useTranslation();
  const { colors: c } = useTheme();
  const [at, setAt] = useState<{ x: number; width: number }>();
  return (
    <GlassTools>
      <GlassTool icon="left" label={t("mobile.common.back")} onPress={onBack} />
      <SideScroll
        fade={null}
        reveal={at}
        keyboardShouldPersistTaps="always"
        style={styles.forms}
        contentContainerStyle={styles.formsIn}
      >
        {BLOCK_FORMS.map((form) => {
          const on = form === now;
          return (
            <View
              key={form}
              onLayout={({ nativeEvent: { layout } }) => {
                if (on) setAt({ x: layout.x, width: layout.width });
              }}
            >
              <PressScale
                haptic={false}
                onPress={() => onForm(form)}
                accessibilityRole="button"
                accessibilityLabel={t(FORMS[form])}
                accessibilityState={{ selected: on }}
                hitSlop={FORM_SLOP}
                style={[styles.form, on ? { backgroundColor: c.tonal } : null]}
                contentStyle={styles.formIn}
              >
                <Text
                  numberOfLines={1}
                  maxFontSizeMultiplier={CHROME_MAX_SCALE}
                  style={[wordsStyle(inForm(BLANK, form), c, SIZE).style, { color: c.ink }]}
                >
                  {t(FORMS[form])}
                </Text>
              </PressScale>
            </View>
          );
        })}
      </SideScroll>
    </GlassTools>
  );
}

/** The place for a link's address. */
function Address({ writing }: { writing: Writing }) {
  const { t } = useTranslation();
  const { colors: c } = useTheme();
  const input = useRef<TextInputInstance>(null);
  const [typed, setTyped] = useState("");
  const put = () => writing.address(typed);
  useKeysGone(() => input.current?.blur());
  return (
    <GlassTools>
      <GlassTool icon="x" label={t("mobile.common.cancel")} onPress={() => writing.address(null)} />
      <HandsKeysOn input={input}>
        <TextInput
          ref={input}
          autoFocus={TAKES_KEYS}
          value={typed}
          onChangeText={setTyped}
          onSubmitEditing={put}
          // It keeps the keyboard, which goes back to the words once the address is one.
          submitBehavior="submit"
          onBlur={() => onceDrawn(() => writing.left(null))}
          keyboardType="url"
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="done"
          placeholder={t("mobile.live.doc.linkPlaceholder")}
          placeholderTextColor={c.faint}
          accessibilityLabel={t("mobile.live.doc.link")}
          maxFontSizeMultiplier={CHROME_MAX_SCALE}
          style={[inputText, styles.address, { color: c.ink }]}
        />
      </HandsKeysOn>
      <GlassDone label={t("mobile.live.doc.linkApply")} onPress={put} />
    </GlassTools>
  );
}

const FORM = 38;
const FORM_SLOP = { top: (TOOLS_H - FORM) / 2, bottom: (TOOLS_H - FORM) / 2 };
const styles = StyleSheet.create({
  // To the glass's own end, which its round corner cuts. Each part said: a strip's own `flexGrow` wins over a `flex`.
  forms: { flexGrow: 1, flexShrink: 1, flexBasis: 0, marginEnd: -SPACE[2] },
  formsIn: { alignItems: "center", paddingEnd: SPACE[2] },
  form: { height: FORM, borderRadius: FORM / 2 },
  formIn: { justifyContent: "center", paddingHorizontal: SPACE[3] },
  address: { flex: 1, minWidth: 0, height: TOOLS_H, marginHorizontal: SPACE[2] },
});
