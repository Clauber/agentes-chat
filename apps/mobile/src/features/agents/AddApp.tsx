import { matchesWords } from "@agenteschat/ui/search";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { SearchField, SheetTitle, Shelf, Text } from "@/ui";
import { SPACE } from "@/ui/rhythm";
import { APP_TILE, AppTile } from "../connectors/AppTile";
import { useConnectedById } from "../settings/hooks";
import { useSheet } from "../shared/SheetHost";
import { useSteadyHeight } from "../shared/steady";
import type { FreeApp } from "./logic";

/** Past this many, a field to look for one: three rows of them are read at a glance. */
const AT_A_GLANCE = 12;

/**
 * "Add an app": the workspace's apps an agent doesn't use yet, on a shelf, and the store after them for one the
 * workspace hasn't connected. A tap gives it one and the tray goes: its row is on the page already.
 */
export function AddApp({
  apps,
  give,
  store,
}: {
  apps: readonly FreeApp[];
  give: (app: FreeApp) => void;
  store: (() => void) | null;
}) {
  const { t } = useTranslation();
  const sheet = useSheet();
  const connected = useConnectedById();
  const [query, setQuery] = useState("");
  const searched = apps.length > AT_A_GLANCE;
  const steady = useSteadyHeight(searched);
  const typed = query.trim();
  const shown = typed ? apps.filter((app) => matchesWords(app.name, typed)) : apps;
  return (
    <>
      <SheetTitle
        title={t("connectors.add")}
        under={
          searched ? (
            <SearchField
              value={query}
              onChangeText={setQuery}
              placeholder={t("connectors.search")}
              accessibilityLabel={t("connectors.search")}
              returnKeyType="search"
            />
          ) : undefined
        }
      />
      <View {...steady}>
        {shown.length === 0 ? (
          <Text variant="subhead" tone="muted" style={styles.none}>
            {t("common.noMatch", { q: typed })}
          </Text>
        ) : null}
        <Shelf tile={APP_TILE} gap={SPACE[4]}>
          {shown.map((app) => {
            const item = app.connectionId ? connected.get(app.connectionId) : undefined;
            return (
              <AppTile
                key={app.key}
                name={app.name}
                def={item?.def ?? null}
                image={item?.image ?? null}
                onPress={() => {
                  sheet.close();
                  give(app);
                }}
              />
            );
          })}
          {store ? <AppTile name={t("appStore.title")} icon="apps" onPress={() => sheet.close(store)} /> : null}
        </Shelf>
      </View>
    </>
  );
}

const styles = StyleSheet.create({ none: { textAlign: "center", paddingBottom: SPACE[6] } });
