import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { Button } from "@/ui";
import { PAGE_X } from "@/ui/page";

/** The rest of a list that shows its first ones: quiet words under them, at the page's side. `of`: whose, for who hears it. */
export function SeeMore({ of, onPress }: { of?: string; onPress: () => void }) {
  const { t } = useTranslation();
  return (
    <View style={styles.more}>
      <Button
        variant="text"
        size="sm"
        muted
        label={t("channel.long.more")}
        {...(of ? { hint: of } : {})}
        onPress={onPress}
      />
    </View>
  );
}

const styles = StyleSheet.create({ more: { paddingHorizontal: PAGE_X } });
