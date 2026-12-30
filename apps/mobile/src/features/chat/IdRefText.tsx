import { useIdRef } from "@agenteschat/client";
import type { ReactElement } from "react";
import { Text as RNText, StyleSheet } from "react-native";
import { useOrg } from "@/providers/org";
import { type ChipLine, Icon, InlineChip, InlineMark, type TextVariant } from "@/ui";
import { router } from "@/ui/navigation";
import { os } from "@/ui/Text";
import { weightOn, weights } from "@/ui/type-scale";
import { useColors } from "../shared/hooks";
import { FilePillText } from "./FileRefText";
import { LinkWords } from "./LinkWords";
import { useChipLine, useNamedLook, useRefLook } from "./look";
import { MessageRefText } from "./MessageRefText";

/**
 * An internal id written in a text (the web's `IdRef`), as the pill of what it names for this reader: a file (its
 * `FilePillText`, as a file's link shows it), a task ("#13 title", opens it), a message (its link's pill). While it
 * loads, a quiet pill, so the id never shows on its way to its name; one that names nothing the reader sees stays as
 * written (`shown`, a code span's when it was one). `ink`: over a solid bubble of mine (`useRefLook`).
 */
export function IdRefText({
  id,
  shown,
  line,
  ink,
}: {
  id: string;
  shown: ReactElement;
  line: ChipLine | TextVariant;
  ink?: string | undefined;
}) {
  const c = useColors();
  const chip = useChipLine(line);
  const { orgId } = useOrg();
  const query = useIdRef(orgId, id);
  const ref = query.data;
  const look = useRefLook(ink);
  const named = useNamedLook(ink);
  if (query.isPending) {
    return (
      <InlineChip line={chip} color={look.color} plate={look.backgroundColor}>
        <Icon name="more" size={14} color={ink ?? c.muted} />
      </InlineChip>
    );
  }
  if (!ref) return shown;
  if (ref.kind === "message") {
    const m = ref.message;
    return (
      <MessageRefText
        link={{ orgId, messageId: m.id, channelId: m.threadId ? null : m.channelId, threadId: m.threadId }}
        line={line}
        ink={ink}
      />
    );
  }
  if (ref.kind === "file") return <FilePillText orgId={orgId} id={ref.id} title={ref.title} line={line} ink={ink} />;
  const words = `#${ref.number} ${ref.title}`;
  return (
    <LinkWords
      accessibilityLabel={words}
      onPress={() => router.push(`/issues/${ref.number}`)}
      style={[styles.ref, named.pill]}
    >
      <InlineMark line={chip}>{(size) => <Icon name="issue" size={size} color={named.pill.color} />}</InlineMark>{" "}
      <RNText style={named.words}>{words}</RNText>
    </LinkWords>
  );
}

const styles = StyleSheet.create({
  // Raw text in the message's paragraph, which the kit's `Text` doesn't reach: semibold on iOS, Material's medium on
  // Android.
  ref: { fontWeight: weightOn(os, weights.semibold), borderRadius: 4 },
});
