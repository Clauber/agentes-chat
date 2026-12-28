import { PEOPLE_SEARCH_FROM } from "@agenteschat/client/lib/roles";
import { matchesWords } from "@agenteschat/ui/search";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { GROUPED_ROW, GroupedList, GroupedRow, SearchField } from "@/ui";
import { Gap } from "../settings/parts";
import { Face } from "../shared/Face";
import { NoMatch } from "../shared/FirstUse";
import { PaperScreen } from "../shared/PaperScreen";
import { goBack, tapHaptic } from "../shared/parts";
import { choosePerson, usePersonChoose } from "./person-choose";

/**
 * A person to choose, pushed from a form (ADR 0135: screens, never sheets), drawn as the agent picker: "Ninguém" first
 * when the form offers it, then each person with their photo and a quieter line, the one chosen checked, a search past
 * a handful. A choice goes back at once.
 */
export function PersonChooseScreen() {
  const { t } = useTranslation();
  const pick = usePersonChoose();
  const [query, setQuery] = useState("");
  // Opened with no form under it (its address on its own): nothing to choose for.
  useEffect(() => {
    if (!pick) goBack();
  }, [pick]);
  const people = pick?.people ?? [];
  const searching = query.trim() !== "";
  const shown = searching ? people.filter((p) => matchesWords(`${p.name} ${p.sub ?? ""}`, query)) : people;
  const choose = (userId: string | null) => {
    tapHaptic();
    choosePerson(userId);
    goBack();
  };
  return (
    <PaperScreen title={pick?.title ?? ""}>
      <View style={styles.in}>
        {people.length > PEOPLE_SEARCH_FROM ? (
          <View style={styles.search}>
            <SearchField
              value={query}
              onChangeText={setQuery}
              placeholder={t("rolesPage.searchPeople")}
              accessibilityLabel={t("rolesPage.searchPeople")}
            />
          </View>
        ) : (
          <Gap />
        )}
        {pick && (shown.length > 0 || (pick.none && !searching)) ? (
          <GroupedList>
            {pick.none && !searching ? (
              <GroupedRow
                key="none"
                icon="x"
                label={pick.none}
                checked={pick.picked === null}
                onPress={() => choose(null)}
              />
            ) : null}
            {shown.map((p) => (
              <GroupedRow
                key={p.userId}
                leading={<Face who={{ type: "person", id: p.userId }} size={GROUPED_ROW.lead} live={false} />}
                label={p.name}
                {...(p.sub ? { sub: p.sub } : {})}
                checked={p.userId === pick.picked}
                onPress={() => choose(p.userId)}
              />
            ))}
          </GroupedList>
        ) : null}
        {pick && searching && shown.length === 0 ? (
          // A search that names nobody says so, and offers to clear it.
          <NoMatch q={query} onClear={() => setQuery("")} />
        ) : null}
      </View>
    </PaperScreen>
  );
}

const styles = StyleSheet.create({
  in: { paddingHorizontal: 16 },
  search: { paddingBottom: 12 },
});
