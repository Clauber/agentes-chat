import type { Artifact, LivePresent } from "@agenteschat/client";
import { formatPercent } from "@agenteschat/client/lib/format";
import { memo } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { Icon, IconButton, LIST_PREVIEW, ListRow, PixelOrbit, Text, useRowSize } from "@/ui";
import { SPACE } from "@/ui/rhythm";
import { useOpenBeside } from "../columns/store";
import { FileThumb } from "../files/FileThumb";
import { wrappingName } from "../files/file-row";
import { fileRoute } from "../files/logic";
import { PresentFaces } from "../live-files/shared/HereFaces";
import { useColors } from "../shared/hooks";
import { useFileSays } from "./file-says";
import { driveRef } from "./logic";
import type { Uploading } from "./useDriveUpload";

export interface FileDoors {
  open: (a: Artifact) => void;
  /** Its menu, at the finger that holds it. */
  hold: (a: Artifact) => void;
}

/**
 * A file in the Drive's list (ADR 0339), in Conversas' own row: its page where a face would be, its name, and who
 * changed it last or who is changing it now, by their faces. At its end a quiet lock on one not everyone sees (its
 * share page says who does) and who has it open. A tap opens it, a hold brings its menu.
 */
export const DriveRow = memo(function DriveRow({
  artifact: a,
  present,
  marked = false,
  doors,
}: {
  artifact: Artifact;
  present?: readonly LivePresent[] | undefined;
  /** The one someone came to the Drive to see. */
  marked?: boolean;
  doors: FileDoors;
}) {
  const c = useColors();
  const { avatar, portrait } = useRowSize();
  const says = useFileSays(a, present);
  // The file open beside the list (ADR 0212) keeps its row lit.
  const open = useOpenBeside(fileRoute(driveRef(a)));
  return (
    <ListRow
      onPress={() => doors.open(a)}
      onLongPress={() => doors.hold(a)}
      accessibilityRole="button"
      accessibilityLabel={says.said}
      accessibilityActions={[says.more]}
      onAccessibilityAction={() => doors.hold(a)}
      lit={marked || open}
      leading={<FileThumb artifact={a} size={avatar} radius={portrait.borderRadius} />}
      title={a.kind === "file" ? wrappingName(a.title) : a.title}
      titleLines={2}
      sub={
        says.editing.length > 0 ? (
          <View style={styles.writes}>
            <View style={styles.faces}>
              <PresentFaces present={says.editing} ring={c.bg} said worded />
            </View>
            <Text variant="small" tone="ink2" numberOfLines={1} style={[LIST_PREVIEW, styles.words]}>
              {says.line}
            </Text>
          </View>
        ) : (
          says.line
        )
      }
      subLines={1}
      trailing={
        says.whose || says.looking.length > 0 ? (
          <View style={styles.end}>
            {says.whose ? <Icon name="lock" size={14} color={c.faint} /> : null}
            <PresentFaces present={says.looking} ring={c.bg} said />
          </View>
        ) : null
      }
    />
  );
});

const PIXELS = 5;

/**
 * A file on its way into the Drive, on the first of its rows until it is there: a square that fills with pixels as it
 * goes, its name, how much of it went, and the × that stops it.
 */
export function UploadingRow({ file, onCancel }: { file: Uploading; onCancel: () => void }) {
  const { name, percent } = file;
  const { t, i18n } = useTranslation();
  const c = useColors();
  const { gap, portrait, row } = useRowSize();
  const filled = percent === null ? 0 : Math.round((percent / 100) * PIXELS * PIXELS);
  return (
    <View style={[styles.sending, row, { gap }]}>
      <View style={[styles.square, portrait, { backgroundColor: c.raised }]}>
        {percent === null ? (
          <PixelOrbit color="graphite" size={14} />
        ) : (
          // From its foot up, as something that fills.
          <View style={styles.pixels}>
            {Array.from({ length: PIXELS * PIXELS }, (_, i) => (
              <View
                // biome-ignore lint/suspicious/noArrayIndexKey: a grid's own places
                key={i}
                style={[styles.pixel, { backgroundColor: i < filled ? c.ink : c.sunken, borderColor: c.raised }]}
              />
            ))}
          </View>
        )}
      </View>
      <View style={styles.name}>
        <Text variant="title" numberOfLines={1}>
          {name}
        </Text>
        <Text
          variant="small"
          tone="muted"
          numberOfLines={1}
          style={LIST_PREVIEW}
          accessibilityLabel={t("mobile.chat.attach.sending", { name })}
        >
          {percent === null ? t("mobile.chat.uploading") : formatPercent(i18n.language, percent)}
        </Text>
      </View>
      <IconButton small icon="x" label={t("drive.cancelUpload", { name })} onPress={onCancel} />
    </View>
  );
}

const styles = StyleSheet.create({
  writes: { flexDirection: "row", alignItems: "center", gap: SPACE[2] },
  // The faces with their rings are a little taller than the line they stand on: they go past it, the row stays as tall.
  faces: { height: 18, justifyContent: "center" },
  words: { flexShrink: 1 },
  end: { flexDirection: "row", alignItems: "center", gap: SPACE[2] },
  sending: { flexDirection: "row", alignItems: "center" },
  square: { alignItems: "center", justifyContent: "center", borderCurve: "continuous" },
  pixels: { width: PIXELS * 6, height: PIXELS * 6, flexDirection: "row", flexWrap: "wrap-reverse" },
  // Its edge is the ground it lies on, so each one stands apart from the next.
  pixel: { width: 6, height: 6, borderRadius: 1.5, borderWidth: 0.5 },
  name: { flex: 1, minWidth: 0 },
});
