import { useSetPersonBlock } from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import { useLocalSearchParams } from "expo-router";
import { useTranslation } from "react-i18next";
import { View } from "react-native";
import {
  Button,
  GroupedFooter,
  GroupedList,
  GroupedRow,
  SheetFoot,
  SheetScreen,
  SheetTitle,
  useSheetWay,
  useToast,
} from "@/ui";
import { useDirectory, useOrgId } from "../shared/hooks";

/** Blocking a person, from the menu of the direct conversation with them (ADR 0347). */
export function BlockScreen() {
  const { userId = "" } = useLocalSearchParams<{ userId?: string }>();
  return (
    <SheetScreen fit>
      <BlockForm userId={userId} />
    </SheetScreen>
  );
}

/**
 * What blocking them does, said before it is done: the web's `BlockDialog` on the phone. Done, the whole sheet goes,
 * whichever page of it this is.
 */
export function BlockForm({ userId }: { userId: string }) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const { close } = useSheetWay();
  const block = useSetPersonBlock(useOrgId());
  const name = useDirectory().nameOf({ type: "person", id: userId });
  const confirm = () =>
    block.mutate(
      { userId, on: true },
      {
        onSuccess: () => {
          toast({ title: t("moderation.block.blocked", { name }) });
          close?.();
        },
        onError: (error) => toast({ title: errorText(t, error, i18n.language), icon: "x" }),
      },
    );
  return (
    <>
      <SheetTitle title={t("moderation.block.title", { name })} />
      <View>
        <GroupedList>
          <GroupedRow
            icon="message"
            label={t("moderation.block.noContact")}
            labelLines={0}
            sub={t("moderation.block.noContactNote")}
          />
          <GroupedRow icon="bell" label={t("moderation.block.noMentions", { name })} labelLines={0} />
          <GroupedRow
            icon="eyeoff"
            label={t("moderation.block.folded", { name })}
            labelLines={0}
            sub={t("moderation.block.foldedNote")}
          />
        </GroupedList>
        <GroupedFooter>{t("moderation.block.stays", { name })}</GroupedFooter>
      </View>
      <SheetFoot>
        <Button
          variant="primary"
          wide
          label={t("moderation.block.confirm")}
          loading={block.isPending}
          onPress={confirm}
        />
      </SheetFoot>
    </>
  );
}
