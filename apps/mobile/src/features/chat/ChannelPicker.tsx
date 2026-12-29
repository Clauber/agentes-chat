import { codingStateKeys, sessionsNamed, useChannels, useMentionableSessions } from "@agenteschat/client";
import { channelOptions } from "@agenteschat/client/lib/channel-refs";
import { Fragment } from "react";
import { useTranslation } from "react-i18next";
import { ScrollView, StyleSheet, useWindowDimensions, View } from "react-native";
import { Icon, type IconName, OPTION_ROW, RowPressable, Text, useTheme } from "@/ui";
import { SessionLogo } from "../coding/session/SessionLogo";
import { useOrgId } from "../shared/hooks";
import { ComposerPopover } from "./ComposerPopover";

/**
 * The "#" picker (the "@" picker's card): channels I can see whose name has the query (`channelOptions`), each
 * with its topic. Under them, my own coding sessions, by app, for who connected one that has them. Tapping one
 * inserts "#name ". Nothing when none matches. Between the header and the keyboard there is room for about five rows:
 * more of them scroll.
 */
export function ChannelPicker({ query, pick }: { query: string; pick: (name: string) => void }) {
  const { t } = useTranslation();
  const { colors: c } = useTheme();
  const room = useWindowDimensions().height * PICKER_ROOM;
  const orgId = useOrgId();
  const sessions = sessionsNamed(useMentionableSessions(orgId, query) ?? [], query);
  // The sessions take part of the room, so the card never covers the conversation.
  const options = channelOptions(query, useChannels(orgId).data ?? [], sessions.length > 0 ? 3 : 6);
  if (options.length === 0 && sessions.length === 0) return null;
  return (
    <ComposerPopover label={t("mobile.channelRef.list")}>
      <ScrollView keyboardShouldPersistTaps="always" style={[styles.list, { maxHeight: room }]}>
        {options.map((o, i) => (
          <PickerRow
            key={o.id}
            first={i === 0}
            icon={o.visibility === "private" ? "lock" : "hash"}
            name={`#${o.name}`}
            line={[o.topic, o.isMember ? null : t("mobile.channelRef.notMember")].filter(Boolean).join(" · ")}
            said={t("mobile.channelRef.a11y", { name: o.name })}
            onPress={() => pick(o.name)}
          />
        ))}
        {sessions.map((s, i) => {
          const first = s.app.name !== sessions[i - 1]?.app.name;
          return (
            <Fragment key={`${s.connectionId}:${s.id}`}>
              {first ? (
                <Text variant="caption" style={[styles.heading, { color: c.faint }]}>
                  {t("coding.session.mine", { app: s.app.name })}
                </Text>
              ) : null}
              <RowPressable
                onPress={() => pick(s.handle)}
                accessibilityRole="button"
                accessibilityLabel={[s.title, s.project, t(codingStateKeys[s.state])].filter(Boolean).join(", ")}
                style={styles.row}
              >
                {first ? null : <View style={[styles.divider, { backgroundColor: c.line2 }]} />}
                <View style={styles.app}>
                  <SessionLogo app={s.app} />
                </View>
                <View style={styles.tx}>
                  <Text variant="body" numberOfLines={1} style={styles.name}>
                    {s.title}
                  </Text>
                  <Text variant="footnote" tone="muted" numberOfLines={1}>
                    {[s.project, t(codingStateKeys[s.state])].filter(Boolean).join(" · ")}
                  </Text>
                </View>
              </RowPressable>
            </Fragment>
          );
        })}
      </ScrollView>
    </ComposerPopover>
  );
}

/** A row of the "#" and the "/" pickers: its mark, its name and a line about it. */
export function PickerRow({
  first,
  icon,
  name,
  line,
  said,
  onPress,
}: {
  first: boolean;
  icon: IconName;
  name: string;
  line: string;
  said: string;
  onPress: () => void;
}) {
  const { colors: c } = useTheme();
  return (
    <RowPressable onPress={onPress} accessibilityRole="button" accessibilityLabel={said} style={styles.row}>
      {first ? null : <View style={[styles.divider, { backgroundColor: c.line2 }]} />}
      <Icon name={icon} size={MARK} color={c.muted} />
      <View style={styles.tx}>
        <Text variant="body" numberOfLines={1} style={styles.name}>
          {name}
        </Text>
        {line ? (
          <Text variant="footnote" tone="muted" numberOfLines={1}>
            {line}
          </Text>
        ) : null}
      </View>
    </RowPressable>
  );
}

/** The part of the screen a picker may take: a phone's header, composer and keyboard have the rest. */
export const PICKER_ROOM = 0.34;
/** A row's inset, its mark and the gap to the name: the hairline above starts where the name does. */
const INSET = 16;
const MARK = 18;
const GAP = 12;

const styles = StyleSheet.create({
  list: { flexGrow: 0 },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: GAP,
    paddingVertical: 8,
    paddingHorizontal: INSET,
    minHeight: OPTION_ROW.height,
  },
  divider: { position: "absolute", top: 0, left: INSET + MARK + GAP, right: 0, height: StyleSheet.hairlineWidth },
  heading: { paddingTop: 8, paddingHorizontal: INSET, paddingBottom: 4, fontWeight: "600" },
  app: { width: MARK, alignItems: "center" },
  tx: { flex: 1, minWidth: 0 },
  name: { fontWeight: "600" },
});
