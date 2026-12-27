import { useSetPersonBlock } from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import { useLocalSearchParams } from "expo-router";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { Button, GroupedFooter, GroupedList, GroupedRow, SheetScreen, useToast } from "@/ui";
import { SPACE } from "@/ui/rhythm";
import { useDirectory, useOrgId } from "../shared/hooks";
import { SheetTitle } from "../shared/PromptForm";
import { goBack } from "../shared/parts";

/** Blocking a person, from the menu of the direct conversation with them (ADR 0347). */
export function BlockScreen() {
  const { userId = "" } = useLocalSearchParams<{ userId?: string }>();
  return <BlockForm userId={userId} />;
}

/** What blocking them does, said before it is done: the web's `BlockDialog` on the phone. */
export function BlockForm({ userId }: { userId: string }) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const block = useSetPersonBlock(useOrgId());
  const name = useDirectory().nameOf({ type: "person", id: userId });
  const confirm = () =>
    block.mutate(
      { userId, on: true },
      {
        onSuccess: () => {
          toast({ title: t("moderation.block.blocked", { name }) });
          goBack();
        },
        onError: (error) => toast({ title: errorText(t, error, i18n.language), icon: "x" }),
      },
    );
  return (
    <SheetScreen fit>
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
      <View style={styles.acts}>
        <Button
          variant="primary"
          wide
          label={t("moderation.block.confirm")}
          loading={block.isPending}
          onPress={confirm}
        />
        <Button variant="secondary" wide label={t("common.cancel")} onPress={() => goBack()} />
      </View>
    </SheetScreen>
  );
}

const styles = StyleSheet.create({ acts: { gap: SPACE[2] } });
