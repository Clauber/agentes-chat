import { type Message, newClientId, useChannels, useDms, useForwardMessage } from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import {
  type ForwardPlace,
  forwardAuthor,
  forwardExcerpt,
  forwardPlaces,
  MAX_FORWARD_PLACES,
  matchPlaces,
  placeName,
} from "@agenteschat/client/lib/forward";
import { markTerms } from "@agenteschat/client/lib/search-filters";
import { formatList } from "@agenteschat/i18n/format";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Keyboard, StyleSheet, View } from "react-native";
import { useOrg } from "@/providers/org";
import {
  Button,
  EmptyState,
  GROUPED_ROW,
  GroupedHeader,
  GroupedList,
  GroupedRow,
  haptics,
  SearchField,
  SheetFoot,
  SheetScreen,
  SheetTitle,
  SkeletonList,
  Text,
  useToast,
} from "@/ui";
import { router } from "@/ui/navigation";
import { corners, RADIUS } from "@/ui/radius";
import { SPACE } from "@/ui/rhythm";
import { chatHref } from "../links/logic";
import { AgentFace, Face } from "../shared/Face";
import { LoadFailed, NoMatch } from "../shared/FirstUse";
import { useDirectory, useMeId } from "../shared/hooks";
import { ChannelTile, goBack, useSurface } from "../shared/parts";
import { TextArea } from "../shared/TextArea";
import { forwardingNow } from "./draft";

/** The conversations a sentence names one by one; past them it counts. */
const NAMED = 2;
/** What goes, in the shape the share sheet gives it too (`ShareScreen`): the app's own card, its one corner near square. */
const SHAPE = corners(RADIUS.section, RADIUS.section, RADIUS.section, RADIUS.sm);

/**
 * "Forward" (ADR 0337), the web's `ForwardDialog` on the phone: the message that goes, a line of the person's own if
 * they want, then their conversations, the latest first, and the people and agents they never wrote to. Several at
 * once; the ones it couldn't reach stay checked. What is typed in the search shows its conversations right under it: the
 * message and the line step out of the way until it is cleared.
 */
export function ForwardScreen() {
  const { t, i18n } = useTranslation();
  const { org, orgId } = useOrg();
  const meId = useMeId();
  const dir = useDirectory();
  const toast = useToast();
  const channels = useChannels(orgId);
  const dms = useDms(orgId);
  const send = useForwardMessage(orgId);
  const [message] = useState(forwardingNow);
  // One attempt per opening: sending again to the ones that failed never writes a message twice.
  const [attempt] = useState(newClientId);
  const [query, setQuery] = useState("");
  const [comment, setComment] = useState("");
  const [picked, setPicked] = useState<readonly ForwardPlace[]>([]);

  const places = useMemo(
    () =>
      message && org
        ? forwardPlaces({
            org,
            me: meId ?? "",
            from: message.channelId,
            channels: channels.data ?? [],
            dms: dms.data ?? [],
            members: [...dir.memberById.values()],
            agents: dir.agents,
          })
        : [],
    [org, meId, message, channels.data, dms.data, dir.memberById, dir.agents],
  );
  const typed = query.trim();
  const shown = matchPlaces(places, query);
  const full = picked.length >= MAX_FORWARD_PLACES;
  const failed = [channels, dms].filter((q) => q.isError && !q.data);
  const busy = send.isPending;

  const toggle = (place: ForwardPlace) => {
    haptics.selection();
    setPicked((list) =>
      list.some((p) => p.key === place.key) ? list.filter((p) => p.key !== place.key) : [...list, place],
    );
  };
  const forward = async () => {
    if (!message || picked.length === 0 || busy) return;
    Keyboard.dismiss();
    haptics.light();
    const went = await send.mutateAsync({ message, to: [...picked], body: comment.trim(), attempt });
    const first = went.failed[0];
    const names = (list: readonly { place: ForwardPlace }[]) =>
      formatList(
        i18n.language,
        list.map((x) => placeName(x.place)),
      );
    if (first) {
      setPicked(went.failed.map((f) => f.place));
      toast({
        title: t("forward.failed", { names: names(went.failed), reason: errorText(t, first.error, i18n.language) }),
        icon: "x",
      });
      return;
    }
    const only = went.sent.length === 1 ? went.sent[0]?.message : undefined;
    goBack();
    toast({
      title:
        went.sent.length <= NAMED
          ? t("forward.sentTo", { names: names(went.sent) })
          : t("forward.sentToMany", { count: went.sent.length }),
      icon: "check",
      ...(only
        ? {
            action: {
              label: t("contextMenu.open"),
              onPress: () => router.push(chatHref(only.channelId, null, only.id)),
            },
          }
        : {}),
    });
  };

  const source = message ? forwardAuthor(message) : null;
  if (!message || !source)
    return (
      <SheetScreen>
        <SheetTitle title={t("forward.title")} onClose={goBack} />
        <EmptyState size="panel" icon="message" title={t("errors.forwardGone")} />
      </SheetScreen>
    );
  return (
    <SheetScreen>
      <SheetTitle
        title={t("forward.title")}
        onClose={goBack}
        under={
          <SearchField
            value={query}
            onChangeText={setQuery}
            placeholder={t("forward.search")}
            accessibilityLabel={t("forward.search")}
            autoCorrect={false}
            returnKeyType="search"
            editable={!busy}
          />
        }
      />
      {typed ? null : (
        <>
          <Going name={source.name || dir.nameOf(source.author) || t("mobile.chat.someone")} author={source.author}>
            {forwardExcerpt(t, message)}
          </Going>
          <TextArea
            value={comment}
            onChangeText={setComment}
            placeholder={t("forward.comment")}
            accessibilityLabel={t("forward.comment")}
            returnKeyType="done"
            submitBehavior="blurAndSubmit"
            multiline={false}
            minHeight={44}
            editable={!busy}
          />
        </>
      )}
      {channels.isLoading || dms.isLoading || dir.loading ? (
        <SkeletonList rows={6} />
      ) : failed.length > 0 ? (
        <LoadFailed size="panel" onRetry={() => void Promise.all(failed.map((q) => q.refetch()))} />
      ) : shown.length === 0 && typed ? (
        <NoMatch q={typed} onClear={() => setQuery("")} />
      ) : (
        <View>
          <GroupedHeader {...(full ? { note: t("forward.most", { count: MAX_FORWARD_PLACES }) } : {})}>
            {t("forward.to")}
          </GroupedHeader>
          <GroupedList>
            {shown.map((p) => {
              const checked = picked.some((x) => x.key === p.key);
              return (
                <GroupedRow
                  key={p.key}
                  leading={<PlaceFace place={p} />}
                  label={p.name}
                  {...(typed ? { labelParts: markTerms(p.name, [typed]) } : {})}
                  {...(p.about ? { sub: p.about } : {})}
                  checked={checked}
                  many
                  disabled={busy || (full && !checked)}
                  onPress={() => toggle(p)}
                />
              );
            })}
          </GroupedList>
        </View>
      )}
      <SheetFoot>
        <Button
          variant="primary"
          wide
          label={t("forward.action")}
          disabled={picked.length === 0}
          loading={busy}
          onPress={() => void forward()}
        />
      </SheetFoot>
    </SheetScreen>
  );
}

/** The message that goes: whose it is, and how it starts. */
function Going({ name, author, children }: { name: string; author: Message["author"]; children: string }) {
  const surface = useSurface();
  return (
    <View style={[surface, SHAPE, styles.going]}>
      {author.id ? <Face who={author} size={24} live={false} /> : null}
      <View style={styles.grow}>
        <Text variant="subhead" numberOfLines={1} style={styles.strong}>
          {name}
        </Text>
        <Text variant="subhead" tone="muted" numberOfLines={2}>
          {children}
        </Text>
      </View>
    </View>
  );
}

const PlaceFace = ({ place }: { place: ForwardPlace }) =>
  place.kind === "channel" ? (
    <ChannelTile channelId={place.id} size={GROUPED_ROW.lead} />
  ) : place.kind === "agent" ? (
    <AgentFace agentId={place.id} size={GROUPED_ROW.lead} live={false} />
  ) : (
    <Face who={{ type: "person", id: place.id }} size={GROUPED_ROW.lead} live={false} />
  );

const styles = StyleSheet.create({
  grow: { flex: 1, minWidth: 0 },
  strong: { fontWeight: "600" },
  going: { flexDirection: "row", gap: SPACE[2], padding: SPACE[3] },
});
