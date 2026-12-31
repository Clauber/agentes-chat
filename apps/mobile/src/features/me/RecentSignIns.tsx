import { type RecentSignIn, useMe, useSignIns, useSignOutOthers } from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import { signInLine, signInPlace, signInProgram, signInWhen } from "@agenteschat/client/lib/sign-ins";
import { anyFlagSvg } from "@agenteschat/ui/brand/all-flags";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { type LayoutChangeEvent, StyleSheet, View } from "react-native";
import { SvgXml } from "react-native-svg";
import { useOrg } from "@/providers/org";
import {
  Button,
  CHROME_MAX_SCALE,
  FACT_MARK,
  Fact,
  Facts,
  GroupedFooter,
  GroupedList,
  GroupedRow,
  Icon,
  RowPressable,
  SheetFoot,
  SheetTitle,
  SkeletonList,
  Text,
  useFontScale,
  useTheme,
  useToast,
} from "@/ui";
import { GROUPED_ROW, SPACE } from "@/ui/rhythm";
import { openWebPath } from "../links/open-web";
import { LoadFailed } from "../shared/FirstUse";
import { useCopyText } from "../shared/parts";
import { SheetHostProvider, useSheet } from "../shared/SheetHost";
import { Page } from "./parts";

/** A column as wide as the widest of its cells: a row can't see the others'. A cell measures itself (`onLayout`). */
function useColumn() {
  const [width, setWidth] = useState(0);
  const onLayout = (e: LayoutChangeEvent) => {
    const { width: cell } = e.nativeEvent.layout;
    setWidth((was) => Math.max(was, Math.ceil(cell)));
  };
  return { width, cell: { onLayout, style: { minWidth: width } } };
}
type Column = ReturnType<typeof useColumn>;

const rowKey = (s: RecentSignIn) => `${s.at} ${s.client} ${s.program} ${s.address}`;

/** The device's icon, and its country's flag. */
const MARK = 18;
const GAP = SPACE[2];

const Flag = ({ country, width }: { country: string | null; width: number }) => {
  const { colors } = useTheme();
  const xml = anyFlagSvg(country);
  return xml ? (
    <View style={[styles.flag, { borderColor: colors.line2 }]}>
      <SvgXml xml={xml} width={width} height={(width * 2) / 3} />
    </View>
  ) : null;
};

/** The table's columns: what a row of this list has room for; null, the whole column gave its room to the others. */
interface Columns {
  name: Column;
  /** What is left of the row for the name, once known: a longer one ends in "…". */
  nameRoom: number | undefined;
  system: Column | null;
  way: Column | null;
  day: Column;
  /** A list with no country at all has no column for the flags. */
  flags: boolean;
  address: Column | null;
}

/**
 * One sign-in, one line at any width, with the day alone: its time would cost the device its name. This device says so
 * in the day's place. What the line doesn't say, or says short, is in the tray a tap opens.
 */
function SignInRow({ signIn: s, columns }: { signIn: RecentSignIn; columns: Columns }) {
  const { t, i18n } = useTranslation();
  const { colors } = useTheme();
  const sheet = useSheet();
  const { icon, name, system, way, day, address } = signInLine(t, i18n.language, s);
  const here = s.current ? t("signIns.recent.here") : null;
  const { width: nameWidth, cell } = columns.name;
  const { nameRoom = nameWidth } = columns;
  return (
    <RowPressable
      style={styles.row}
      accessibilityRole="button"
      accessibilityLabel={[signInProgram(t, s), here, signInWhen(t, i18n.language, s), signInPlace(s)]
        .filter(Boolean)
        .join(", ")}
      onPress={() => sheet.open(<SignInTray signIn={s} />)}
    >
      <Icon name={icon === "phone" ? "phone" : "computerLaptop"} size={MARK} color={colors.ink2} />
      <View {...cell} style={{ minWidth: Math.min(nameWidth, nameRoom), maxWidth: columns.nameRoom }}>
        <Text variant="subhead" numberOfLines={1}>
          {name}
        </Text>
      </View>
      {columns.system && (
        <View {...columns.system.cell}>
          <Text variant="subhead" tone="muted" numberOfLines={1}>
            {system}
          </Text>
        </View>
      )}
      {columns.way && (
        <View {...columns.way.cell}>
          <Text variant="subhead" tone="muted" numberOfLines={1}>
            {way}
          </Text>
        </View>
      )}
      <View style={styles.day}>
        <View {...columns.day.cell}>
          <Text variant="footnote" tone="muted" numberOfLines={1} maxFontSizeMultiplier={CHROME_MAX_SCALE}>
            {here ?? day}
          </Text>
        </View>
      </View>
      {columns.flags && (
        <View style={styles.mark}>
          <Flag country={s.country} width={MARK} />
        </View>
      )}
      {columns.address && (
        <View {...columns.address.cell}>
          <Text
            variant="footnote"
            tone="muted"
            numberOfLines={1}
            maxFontSizeMultiplier={CHROME_MAX_SCALE}
            style={styles.figures}
          >
            {address}
          </Text>
        </View>
      )}
    </RowPressable>
  );
}

/**
 * The sign-ins as a table: every kind of thing starts at one place in all of them. The name and the day come first; the
 * address, the system and how are there, in that order, where a whole column of them has room.
 */
function SignInTable({ signIns }: { signIns: RecentSignIn[] }) {
  const [room, setRoom] = useState(0);
  const name = useColumn();
  const system = useColumn();
  const way = useColumn();
  const day = useColumn();
  const address = useColumn();
  const flags = signIns.some((s) => anyFlagSvg(s.country));
  const nameRoom = room - (MARK + GAP) - (GAP + day.width) - (flags ? GAP + MARK : 0);
  let left = nameRoom - name.width;
  const fits = (column: Column) => {
    if (!room) return column;
    const need = GAP + column.width;
    if (need > left) return null;
    left -= need;
    return column;
  };
  const columns: Columns = {
    name,
    nameRoom: room ? nameRoom : undefined,
    day,
    flags,
    address: fits(address),
    system: fits(system),
    way: fits(way),
  };
  return (
    <View
      // Unseen until it knows its widths: a column never shows only to go.
      style={room && day.width ? null : styles.unmeasured}
      onLayout={(e) => setRoom(Math.max(0, e.nativeEvent.layout.width - 2 * GROUPED_ROW.padX))}
    >
      <GroupedList>
        {signIns.map((s) => (
          <SignInRow key={rowKey(s)} signIn={s} columns={columns} />
        ))}
      </GroupedList>
    </View>
  );
}

/** A sign-in whole: its time and way, its country by name and its address, to copy. */
function SignInTray({ signIn: s }: { signIn: RecentSignIn }) {
  const { t, i18n } = useTranslation();
  const copyText = useCopyText();
  const place = signInPlace(s);
  const { address } = s;
  return (
    <>
      <SheetTitle title={signInProgram(t, s)} {...(s.current ? { subtitle: t("signIns.recent.here") } : {})} />
      <Facts>
        <Fact icon="clock" label={signInWhen(t, i18n.language, s)} />
        {place ? (
          anyFlagSvg(s.country) ? (
            <Fact
              mark={
                <View style={styles.factFlag}>
                  <Flag country={s.country} width={FACT_MARK} />
                </View>
              }
              label={place}
            />
          ) : (
            <Fact icon="globe" label={place} />
          )
        ) : null}
      </Facts>
      {address ? (
        <SheetFoot>
          <Button
            variant="secondary"
            wide
            label={t("agentEmail.copy")}
            onPress={() => copyText(address, t("agentEmail.copied"))}
          />
        </SheetFoot>
      ) : null}
    </>
  );
}

/**
 * My last sign-ins, pushed from Conta (ADR 0353): each with its browser or app, how and from where, and under them the
 * two ways out for one that wasn't mine. A new password is set on the web, as adding one is.
 */
export function RecentSignInsPage() {
  const { t, i18n } = useTranslation();
  const { orgId } = useOrg();
  const toast = useToast();
  const list = useSignIns();
  const others = useSignOutOthers();
  const hasPassword = useMe().data?.user.hasPassword !== false;
  const recent = list.data?.recent ?? [];
  const refused = list.data?.refused ?? 0;
  const fontScale = useFontScale();
  return (
    <SheetHostProvider>
      <Page
        title={t("signIns.recent.title")}
        onRefresh={() => list.refetch()}
        footer={
          <Button
            variant="primary"
            wide
            label={t("signIns.recent.signOutOthers")}
            loading={others.isPending}
            onPress={() =>
              others.mutate(undefined, {
                onSuccess: () => toast({ title: t("signIns.recent.signedOutOthers") }),
                onError: (error) => toast({ title: errorText(t, error), icon: "x" }),
              })
            }
          />
        }
      >
        <View style={{ paddingTop: SPACE[4] }}>
          {list.isError && !list.data ? (
            <LoadFailed onRetry={() => void list.refetch()} />
          ) : !list.data ? (
            <SkeletonList rows={3} />
          ) : (
            // Another list, text size or language: its columns are measured anew, since one only grows.
            <SignInTable key={[fontScale, i18n.language, ...recent.map(rowKey)].join()} signIns={recent} />
          )}
          {refused > 0 ? <GroupedFooter>{t("signIns.recent.refused", { count: refused })}</GroupedFooter> : null}
          <GroupedFooter>{t("signIns.recent.notYou")}</GroupedFooter>
          <View style={{ paddingTop: SPACE[6] }}>
            <GroupedList>
              <GroupedRow
                icon="lock"
                label={t(hasPassword ? "shell.newPassword" : "shell.addPassword")}
                chevron
                onPress={() => openWebPath(`/org/${orgId}?account=password`)}
              />
            </GroupedList>
          </View>
        </View>
      </Page>
    </SheetHostProvider>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: GAP,
    minHeight: GROUPED_ROW.minHeight,
    paddingHorizontal: GROUPED_ROW.padX,
  },
  day: { marginStart: "auto" },
  mark: { width: MARK },
  figures: { fontVariant: ["tabular-nums"] },
  unmeasured: { opacity: 0 },
  factFlag: { height: FACT_MARK, justifyContent: "center" },
  flag: { borderRadius: 2, borderWidth: StyleSheet.hairlineWidth, overflow: "hidden" },
});
