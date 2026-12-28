import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { type DockShape, IconButton } from "@/ui";
import { SPACE } from "@/ui/rhythm";
import { CHOSEN_H, ChosenGlass } from "../shared/ChosenGlass";
import { type GlassAsk, GlassAsks, GlassDone, GlassTool, GlassTools } from "../shared/GlassTools";
import { allHave, formOfChoice, hasWords, type Part, quoteOfChoice } from "./choice";
import type { Choosing, ChoosingState } from "./choosing";
import { Forms, FormTool } from "./FormatGlass";

/** What is chosen as the glass says it, and a message about it: its first words, or what it is when it has none. */
export function choiceName(t: TFunction, parts: readonly Part[]): string {
  const [part] = parts;
  if (part && parts.length === 1) {
    const { type } = part.block;
    if (type === "image") return t("mobile.files.type.image");
    if (type === "table") return t("mobile.table.title");
    if (type === "horizontal_rule") return t("mobile.live.canvas.shapes.line");
  }
  const { label, text } = quoteOfChoice(parts);
  return text || parts.length < 2 ? label : t("live.canvas.count.items", { count: parts.length });
}

/** What the glass does with what is chosen. */
export interface ChoiceDoes {
  /** Null: it says nothing that can be copied. */
  copy: (() => void) | null;
  /** Null: this person only reads the document. */
  remove: (() => void) | null;
  lets: () => void;
}

/**
 * The glass at a document's foot with a part of it chosen (ADR 0200, ADR 0339). Who may change it has the tools for its
 * words, which go on all of them: "Aa" turns it into everything they can be. Who only reads it, or has chosen what isn't
 * words, is told what is chosen, beside the file's agent and the few things there are to do with it.
 */
export function choiceShape({
  choosing,
  state,
  parts,
  name,
  ask,
  does,
}: {
  choosing: Choosing;
  state: ChoosingState;
  parts: readonly Part[];
  name: string;
  ask: GlassAsk | null;
  does: ChoiceDoes;
}): DockShape {
  if (!does.remove || !hasWords(parts))
    return { key: "chosen-part", height: CHOSEN_H, content: <PartGlass name={name} ask={ask} does={does} /> };
  if (state.over === "styles")
    return {
      key: "chosen-styles",
      height: CHOSEN_H,
      side: SPACE[3],
      content: <Forms now={formOfChoice(parts)} onForm={choosing.restyle} onBack={() => choosing.styles(false)} />,
    };
  return {
    key: "chosen",
    height: CHOSEN_H,
    side: SPACE[3],
    content: <WordsTools choosing={choosing} parts={parts} ask={ask} does={does} />,
  };
}

function WordsTools({
  choosing,
  parts,
  ask,
  does: { copy, remove, lets },
}: {
  choosing: Choosing;
  parts: readonly Part[];
  ask: GlassAsk | null;
  does: ChoiceDoes;
}) {
  const { t } = useTranslation();
  return (
    <GlassTools>
      <FormTool form={formOfChoice(parts)} onPress={() => choosing.styles(true)} />
      <GlassTool
        icon="bold"
        label={t("mobile.live.doc.bold")}
        on={allHave(parts, "bold")}
        onPress={() => choosing.toggle("bold")}
      />
      <GlassTool
        icon="italic"
        label={t("mobile.live.doc.italic")}
        on={allHave(parts, "italic")}
        onPress={() => choosing.toggle("italic")}
      />
      {copy ? <GlassTool icon="copy" label={t("mobile.chat.copy")} onPress={copy} /> : null}
      {remove ? <GlassTool icon="trash" label={t("live.canvas.actions.delete")} onPress={remove} /> : null}
      {ask ? <GlassAsks {...ask} /> : null}
      <GlassDone label={t("mobile.common.done")} onPress={lets} />
    </GlassTools>
  );
}

function PartGlass({
  name,
  ask,
  does: { copy, remove, lets },
}: {
  name: string;
  ask: GlassAsk | null;
  does: ChoiceDoes;
}) {
  const { t } = useTranslation();
  return (
    <ChosenGlass words={{ over: null, shown: name, empty: false }} ask={ask} onPress={null}>
      {copy ? <IconButton soft icon="copy" label={t("mobile.chat.copy")} onPress={copy} /> : null}
      {remove ? <IconButton soft icon="trash" label={t("live.canvas.actions.delete")} onPress={remove} /> : null}
      <GlassDone label={t("mobile.common.done")} onPress={lets} />
    </ChosenGlass>
  );
}
