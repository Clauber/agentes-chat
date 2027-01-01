import type { Artifact, LivePresent } from "@agenteschat/client";
import type { DriveSort, DriveView } from "@agenteschat/client/lib/drive";
import { upperFirst } from "@agenteschat/client/lib/format";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import Animated from "react-native-reanimated";
import { PAGE_X, SectionHeader, usePulse, useReducedMotion } from "@/ui";
import { AMONG_OTHERS } from "@/ui/entrances";
import { SPACE } from "@/ui/rhythm";
import { useColors, useOverTime } from "../shared/hooks";
import { useCardGrid } from "./card-grid";
import { DriveRow, type FileDoors } from "./DriveRow";
import { FileCard } from "./FileCard";
import { type DriveSectionLabel, driveSections } from "./logic";

/** A list up to this long glides its files to their new places, as Conversas'; past it they jump. */
const MOVING = 30;

const dayOf = (now: number) => new Date(now).setHours(0, 0, 0, 0);

/** A month's heading format per language and whether it says the year, made once: a format is costly to build. */
const monthFormats = new Map<string, Intl.DateTimeFormat>();
function monthName(locale: string, year: number, month: number, withYear: boolean): string {
  const key = `${locale}\n${withYear}`;
  let format = monthFormats.get(key);
  if (!format) {
    format = new Intl.DateTimeFormat(locale, { month: "long", ...(withYear ? { year: "numeric" as const } : {}) });
    monthFormats.set(key, format);
  }
  return upperFirst(format.format(new Date(year, month, 1)), locale);
}

/**
 * The Drive's files, in their order, as Conversas' own rows or as cards side by side: under the day they changed, under
 * what they are, or by name with nothing over them. A file that changes goes to its new place, one that leaves lets
 * the others close up, and one that comes among them (a type's files from the other folders, once the server says
 * them) shows after they made room for it.
 */
export function DriveList({
  files,
  order,
  look,
  marked,
  presence,
  doors,
}: {
  files: readonly Artifact[];
  order: DriveSort;
  look: DriveView;
  /** The file someone came to the Drive to see. */
  marked?: string | null;
  presence: Readonly<Record<string, readonly LivePresent[]>> | undefined;
  doors: FileDoors;
}) {
  const { t, i18n } = useTranslation();
  const today = useOverTime(dayOf, Object.is);
  const sections = useMemo(() => driveSections(files, order, new Date(today)), [files, order, today]);
  const { width, gap, across } = useCardGrid("file");
  const moves = useReducedMotion() ? null : AMONG_OTHERS;
  let place = 0;
  const motion = () => (place++ < MOVING ? moves : null);
  const word = (label: DriveSectionLabel) => {
    switch (label.kind) {
      case "month":
        return monthName(i18n.language, label.year, label.month, label.year !== new Date(today).getFullYear());
      case "type":
        return t(`drive.kindMany.${label.type}`);
      default:
        return t(`mobile.drive.section.${label.kind}`);
    }
  };
  // One flat list of headings and rows, each under its own key: a file that changes section goes there as itself.
  return sections.flatMap(({ key, label, files }) => [
    label ? (
      <Animated.View key={`over ${key}`} {...motion()}>
        <SectionHeader title={word(label)} />
      </Animated.View>
    ) : null,
    ...(look === "list"
      ? files.map((a) => (
          <Animated.View key={a.id} {...motion()}>
            <DriveRow artifact={a} present={presence?.[a.id]} marked={a.id === marked} doors={doors} />
          </Animated.View>
        ))
      : [
          <Animated.View key={`cards ${key}`} {...motion()} style={[styles.cards, { gap, width: across }]}>
            {files.map((a) => (
              <Animated.View key={a.id} {...motion()}>
                <FileCard
                  artifact={a}
                  width={width}
                  present={presence?.[a.id]}
                  marked={a.id === marked}
                  doors={doors}
                />
              </Animated.View>
            ))}
          </Animated.View>,
        ]),
  ]);
}

/** The cards' shape while they load. */
export function CardBones() {
  const c = useColors();
  const { width, gap, across } = useCardGrid("file");
  const pulse = usePulse();
  const bone = [styles.bone, { width, backgroundColor: c.plate }];
  return (
    <Animated.View
      style={[styles.cards, { gap, width: across }, pulse]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <View style={bone} />
      <View style={bone} />
      <View style={bone} />
      <View style={bone} />
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  cards: { flexDirection: "row", flexWrap: "wrap", marginTop: SPACE[2], marginHorizontal: PAGE_X },
  bone: { height: 180, borderRadius: 20, borderBottomLeftRadius: 6, borderCurve: "continuous" },
});
