import type { WikiPageSummary } from "@agenteschat/client";
import { memo } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { Icon, ListRow, useRowSize } from "@/ui";
import { SPACE } from "@/ui/rhythm";
import { useLastChange } from "../drive/file-says";
import { heldRow } from "../shared/held-row";
import { useColors } from "../shared/hooks";
import { PickMark } from "../shared/parts";
import { elsewhere, pathSaid } from "./logic";
import { WikiThumb } from "./WikiThumb";

/**
 * A page of the wiki in a list (ADR 0339), in Conversas' own row: itself, small, where a face would be, its title, and a
 * quiet line, which says the folder it is in when that isn't the list's own (`at`), else who changed it last and when.
 * At its end a lock on one not everybody sees, and a pin on one the workspace pinned (`marked`). A press opens it, a
 * hold brings its menu; while several are being picked (`onPick`) a press picks it.
 */
export const WikiRow = memo(function WikiRow({
  page: p,
  at = "",
  marked = false,
  picked = false,
  onOpen,
  onHold,
  onPick,
}: {
  page: WikiPageSummary;
  at?: string;
  marked?: boolean;
  picked?: boolean;
  onOpen: (p: WikiPageSummary) => void;
  onHold?: ((p: WikiPageSummary) => void) | undefined;
  onPick?: ((p: WikiPageSummary) => void) | undefined;
}) {
  const { t } = useTranslation();
  const c = useColors();
  const { avatar, portrait } = useRowSize();
  const last = useLastChange();
  const line = pathSaid(elsewhere(p, at)) || last(p);
  const limited = Boolean(p.audience || p.agentIds);
  const said = [p.title, line, limited ? t("wiki.restricted") : "", marked ? t("searchPage.pinnedChip") : ""];
  return (
    <ListRow
      {...(onHold && !onPick ? heldRow(t("common.more"), () => onHold(p)) : {})}
      onPress={() => (onPick ?? onOpen)(p)}
      opens={!onPick}
      accessibilityRole={onPick ? "checkbox" : "button"}
      accessibilityLabel={said.filter(Boolean).join(", ")}
      {...(onPick ? { accessibilityState: { checked: picked } } : {})}
      leading={<WikiThumb title={p.title} excerpt={p.excerpt} size={avatar} radius={portrait.borderRadius} />}
      title={p.title}
      titleLines={2}
      sub={line}
      subLines={1}
      trailing={
        onPick ? (
          <PickMark on={picked} />
        ) : limited || marked ? (
          <View style={styles.marks}>
            {limited ? <Icon name="lock" size={14} color={c.faint} /> : null}
            {marked ? <Icon name="pin" filled size={15} color={c.faint} /> : null}
          </View>
        ) : null
      }
    />
  );
});

const styles = StyleSheet.create({
  marks: { flexDirection: "row", alignItems: "center", gap: SPACE[2] },
});
