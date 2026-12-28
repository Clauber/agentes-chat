import { useTranslation } from "react-i18next";
import { EmptyState, Locked, SkeletonList } from "@/ui";
import { RoomyPage } from "@/ui/RoomyPage";
import { LoadFailed } from "../shared/FirstUse";
import { PaperScreen } from "../shared/PaperScreen";
import { SheetHostProvider } from "../shared/SheetHost";
import { AppRow } from "./AppRow";
import { useGallery } from "./ConnectorsScreen";
import { type AppState, galleryTiles, shelfState } from "./logic";
import type { StoreDef } from "./plugins";

/**
 * A whole category of the app store, from its shelf's "Ver todos" (`/connectors/category?c=<category>`, `personal=1` on
 * Pessoal): a row each, with what it does, a pixel on what is connected.
 */
export function CategoryScreen({ category, personal }: { category: string; personal: boolean }) {
  return (
    <SheetHostProvider>
      <RoomyPage>
        <Category category={category} personal={personal} />
      </RoomyPage>
    </SheetHostProvider>
  );
}

function Category({ category, personal }: { category: string; personal: boolean }) {
  const { t } = useTranslation();
  const { catalog, failed, connections, servers, tabs, list, frozen, open, plugins, coding } = useGallery(
    personal ? "personal" : "team",
  );
  const here = <T extends { category: string }>(all: readonly T[]) => all.filter((x) => x.category === category);
  const rows: { def: StoreDef; state: AppState | null }[] = [
    ...here(coding).map((def) => ({ def, state: shelfState(def) })),
    ...galleryTiles(here(list), tabs.items).filter((x) => x.opens),
    ...here(plugins).map((def) => ({ def, state: shelfState(def) })),
  ];
  return (
    <PaperScreen title={t(`connectors.category.${category}`)}>
      {failed && catalog.data ? <LoadFailed error={failed.error} onRetry={failed.retry} /> : null}
      {catalog.isLoading || connections.isLoading || servers.isLoading ? (
        <SkeletonList rows={6} />
      ) : failed && !catalog.data ? (
        <LoadFailed error={failed.error} onRetry={failed.retry} />
      ) : rows.length === 0 ? (
        <EmptyState size="inline" title={t("connectors.emptyCategory")} />
      ) : (
        <Locked when={frozen} readable>
          {rows.map(({ def, state }) => (
            <AppRow key={def.id} def={def} state={state} onPress={() => open(def)} />
          ))}
        </Locked>
      )}
    </PaperScreen>
  );
}
