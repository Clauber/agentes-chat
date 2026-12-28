import { usePersonBlocks, useTakesBlocks } from "@agenteschat/client";
import { formatInt } from "@agenteschat/client/lib/format";
import { useTranslation } from "react-i18next";
import { View } from "react-native";
import { useOrg } from "@/providers/org";
import { EmptyState, GroupedFooter, GroupedList, GroupedRow, SkeletonList } from "@/ui";
import { router } from "@/ui/navigation";
import { SPACE } from "@/ui/rhythm";
import { Page } from "../me/parts";
import { Face } from "../shared/Face";
import { LoadFailed } from "../shared/FirstUse";
import { useDirectory, useOrgId } from "../shared/hooks";
import { useBlocks } from "./hooks";

const FACE = 32;

/** Conta's way to them, with how many there are. Null (no row at all) on a server that takes no blocks. */
export function useBlockedPeopleRow() {
  const { t, i18n } = useTranslation();
  const takes = useTakesBlocks();
  const count = usePersonBlocks(useOrgId()).data?.userIds.length ?? 0;
  if (!takes) return null;
  return (
    <GroupedRow
      icon="hand"
      label={t("moderation.block.list")}
      {...(count ? { value: formatInt(i18n.language, count), figure: true } : {})}
      chevron
      onPress={() => router.push("/me/blocked")}
    />
  );
}

/** The people I blocked in this workspace, pushed from Conta: each with the way back. */
export function BlockedPeoplePage() {
  const { t } = useTranslation();
  const { org, orgId } = useOrg();
  const dir = useDirectory();
  const blocks = usePersonBlocks(orgId);
  const { unblock, pending } = useBlocks();
  const people = blocks.data?.userIds ?? [];
  return (
    <Page title={t("moderation.block.list")} onRefresh={() => blocks.refetch()}>
      <View style={{ paddingTop: SPACE[4] }}>
        {blocks.isError && !blocks.data ? (
          <LoadFailed onRetry={() => void blocks.refetch()} />
        ) : !blocks.data ? (
          <SkeletonList rows={3} />
        ) : people.length ? (
          <GroupedList>
            {people.map((id) => {
              const name = dir.nameOf({ type: "person", id });
              return (
                <GroupedRow
                  key={id}
                  leading={<Face who={{ type: "person", id }} size={FACE} live={false} />}
                  label={name}
                  action={{
                    label: t("moderation.block.undo"),
                    said: t("moderation.block.undoName", { name }),
                    disabled: pending,
                    onPress: () => unblock(id),
                  }}
                />
              );
            })}
          </GroupedList>
        ) : (
          <EmptyState icon="hand" title={t("moderation.block.none")} />
        )}
        <GroupedFooter>{t("moderation.block.listNote", { workspace: org?.name ?? "" })}</GroupedFooter>
      </View>
    </Page>
  );
}
