import type { WikiGitConflictDetail, WikiGitResolution } from "@agenteschat/client";
import { relativeTime } from "@agenteschat/client/lib/format";
import {
  committer,
  type SidePiece,
  type SyncSomeone,
  useWikiGitAction,
  useWikiGitConflict,
  wikiGitSides,
} from "@agenteschat/client/lib/wiki-git-sync";
import { type ReactNode, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { Button, Icon, Locked, SheetFoot, SheetTitle, Text, useFontScale, useTheme, useToast } from "@/ui";
import { withAlpha } from "@/ui/palette";
import { SOFT_RADIUS } from "@/ui/radius";
import { CARD_PAD, SPACE } from "@/ui/rhythm";
import { textLineOf } from "@/ui/Text";
import { useFailed } from "../../routines/hooks";
import { LoadFailed } from "../../shared/FirstUse";
import { useHoldWhileBusy } from "../../shared/hold-screen";
import { useOrgId } from "../../shared/hooks";
import { successHaptic } from "../../shared/parts";
import { useSheet } from "../../shared/SheetHost";
import { TextBones } from "../../shared/TextBones";
import { SomeoneFace, useSomeoneName } from "./parts";

/** A face as tall as the two lines beside it. */
const FACE = 36;

interface Comparing {
  /** A conflict's id, its page's title and the host as people call it. */
  id: string;
  title: string;
  host: string;
  /** The two are joined by hand, on a page of their own. */
  onJoin: () => void;
  /** One of them stayed. */
  onDone?: () => void;
}

/** The two versions of a page, one under the other: one of them stays, or the two are joined by hand. */
export function CompareTray(props: Comparing) {
  const { t } = useTranslation();
  const line = textLineOf("small", useFontScale()).height;
  const detail = useWikiGitConflict(useOrgId(), props.id);
  return (
    <>
      <SheetTitle title={props.title} subtitle={t("wiki.gitSync.compareHint")} />
      {detail.data ? (
        <Sides conflict={detail.data} {...props} />
      ) : detail.isError ? (
        <LoadFailed error={detail.error} onRetry={() => void detail.refetch()} />
      ) : (
        <TextBones line={line} />
      )}
    </>
  );
}

function Sides({ conflict, host, onJoin, onDone }: Comparing & { conflict: WikiGitConflictDetail }) {
  const { t, i18n } = useTranslation();
  const sheet = useSheet();
  const toast = useToast();
  const failed = useFailed();
  const nameOf = useSomeoneName();
  const action = useWikiGitAction(useOrgId());
  const settled = useHoldWhileBusy(action.isPending);
  const { id, kind, revision, wikiBy, gitBy, wikiBody, gitBody } = conflict;
  const deleted = kind === "deleted";
  const blocks = useMemo(() => wikiGitSides(wikiBody, gitBody), [wikiBody, gitBody]);
  const choose = (resolution: WikiGitResolution, said: string) =>
    void action.mutateAsync({ type: "resolve", id, resolution }).then(() => {
      successHaptic();
      toast({ title: said });
      settled(() => sheet.close(onDone));
    }, failed);
  const changed = (by: SyncSomeone, at: string) =>
    t("wiki.gitSync.changedBy", { name: nameOf(by), when: relativeTime(t, i18n.language, at) });
  const text = (side: "wiki" | "git") =>
    blocks.map((block, i) =>
      "fold" in block ? (
        // biome-ignore lint/suspicious/noArrayIndexKey: parts of a text can repeat, their order is their identity
        <Text key={i} variant="footnote" tone="muted">
          {t("wiki.gitSync.equalLines", { count: block.fold })}
        </Text>
      ) : (
        // biome-ignore lint/suspicious/noArrayIndexKey: parts of a text can repeat, their order is their identity
        <Marked key={i} pieces={block[side]} />
      ),
    );
  const there = gitBy && committer(gitBy);
  return (
    <>
      <Locked when={action.isPending} style={styles.sides}>
        <Side
          face={<SomeoneFace by={wikiBy} size={FACE} />}
          title={t("wiki.gitSync.inWiki")}
          by={changed(wikiBy, wikiBy.at)}
          action={
            <Button
              variant="secondary"
              wide
              label={t("wiki.gitSync.keepWiki")}
              onPress={() => choose({ choice: "wiki", revision }, t("wiki.gitSync.keptWiki"))}
            />
          }
        >
          {deleted ? <Text variant="small">{wikiBody}</Text> : text("wiki")}
        </Side>
        <Side
          face={there ? <SomeoneFace by={there} size={FACE} /> : <Icon name="gitPull" size={22} />}
          title={t("wiki.gitSync.onHost", { host })}
          by={there && gitBy && !deleted ? changed(there, gitBy.at) : undefined}
          action={
            deleted ? (
              <Button
                variant="secondary"
                danger
                wide
                label={t("wiki.gitSync.acceptDeletion")}
                onPress={() => choose({ choice: "git", revision }, t("wiki.gitSync.movedToTrash"))}
              />
            ) : (
              <Button
                variant="secondary"
                wide
                label={t("wiki.gitSync.keepGit")}
                onPress={() => choose({ choice: "git", revision }, t("wiki.gitSync.keptHost", { host }))}
              />
            )
          }
        >
          {deleted ? <Text variant="small">{t("wiki.gitSync.gitDeletedPreview")}</Text> : text("git")}
        </Side>
      </Locked>
      {deleted ? null : (
        <SheetFoot>
          <Button
            variant="primary"
            wide
            label={t("wiki.gitSync.joinBoth")}
            disabled={action.isPending}
            onPress={() => sheet.close(onJoin)}
          />
        </SheetFoot>
      )}
    </>
  );
}

/** A stretch of one version, what the other doesn't have on a tint. */
function Marked({ pieces }: { pieces: SidePiece[] }) {
  const { colors } = useTheme();
  const mark = { backgroundColor: withAlpha(colors.agent, 0.2) };
  if (!pieces.length) return null;
  return (
    <Text variant="small" selectable>
      {pieces.map(({ text, changed }, i) =>
        changed ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: parts of a text can repeat, their order is their identity
          <Text key={i} variant="small" style={mark}>
            {text}
          </Text>
        ) : (
          text
        ),
      )}
    </Text>
  );
}

function Side({
  face,
  title,
  by,
  action,
  children,
}: {
  face: ReactNode;
  title: string;
  by: string | undefined;
  action: ReactNode;
  children: ReactNode;
}) {
  const { colors } = useTheme();
  return (
    <View style={[styles.side, { backgroundColor: colors.raised }]}>
      <View style={styles.head}>
        {face}
        <View style={styles.words}>
          <Text variant="cardTitle">{title}</Text>
          {by ? (
            <Text variant="footnote" tone="muted">
              {by}
            </Text>
          ) : null}
        </View>
      </View>
      <View style={styles.text}>{children}</View>
      {action}
    </View>
  );
}

const styles = StyleSheet.create({
  sides: { gap: SPACE[3] },
  side: { borderRadius: SOFT_RADIUS, borderCurve: "continuous", padding: CARD_PAD, gap: SPACE[3] },
  head: { flexDirection: "row", alignItems: "center", gap: SPACE[3] },
  words: { flex: 1 },
  text: { gap: SPACE[2] },
});
