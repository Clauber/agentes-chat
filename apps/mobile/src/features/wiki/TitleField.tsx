import { useTranslation } from "react-i18next";
import { View } from "react-native";
import { GroupedHeader, Text, TOUCH, useFontScale } from "@/ui";
import { SPACE } from "@/ui/rhythm";
import { textLineOf } from "@/ui/Text";
import { TextArea } from "../shared/TextArea";
import { brokenTitle, WIKI_TITLE } from "./logic";

/**
 * What a page is called, in a tray. What no title may have is said as it is typed, before anything is written, on a line
 * of its own that is there already: nothing under it moves. `note`: something else to know about this title.
 */
export function TitleField({
  title,
  onTitle,
  note,
  autoFocus = false,
}: {
  title: string;
  onTitle: (title: string) => void;
  note?: string | undefined;
  autoFocus?: boolean;
}) {
  const { t } = useTranslation();
  const label = t("wiki.form.title");
  const line = textLineOf("footnote", useFontScale()).height;
  const wrong = brokenTitle(title);
  const says = wrong ? t("errors.wiki.titleCharacters") : note;
  return (
    <View>
      <GroupedHeader>{label}</GroupedHeader>
      <TextArea
        plain
        autoFocus={autoFocus}
        scrollEnabled={false}
        value={title}
        onChangeText={onTitle}
        placeholder={t("wiki.form.titlePlaceholder")}
        accessibilityLabel={label}
        limit={WIKI_TITLE}
        minHeight={TOUCH}
      />
      <View style={{ minHeight: line + SPACE[1] }}>
        {says ? (
          <Text variant="footnote" tone={wrong ? "danger" : "muted"} accessibilityLiveRegion="polite">
            {says}
          </Text>
        ) : null}
      </View>
    </View>
  );
}
