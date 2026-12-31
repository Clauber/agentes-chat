import { StyleSheet, View } from "react-native";
import { useFontScale } from "@/ui";
import { PAGE_X } from "@/ui/page";
import { SPACE } from "@/ui/rhythm";
import { textLineOf } from "@/ui/Text";
import { TextBones } from "../shared/TextBones";

/** A skill's text on its way, where it will stand on the page. */
export function TextWaits() {
  const { height } = textLineOf("body", useFontScale());
  return (
    <View style={styles.words}>
      <TextBones line={height} />
    </View>
  );
}

const styles = StyleSheet.create({ words: { paddingHorizontal: PAGE_X, paddingTop: SPACE[6] } });
