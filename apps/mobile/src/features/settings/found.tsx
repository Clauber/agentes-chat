import { useAuthConfig, useLinksShown, useMe, useSignIns, useTakesBlocks } from "@agenteschat/client";
import { showsAbout } from "@agenteschat/client/lib/about";
import { markTerms, searchTerms } from "@agenteschat/client/lib/search-filters";
import type { Href } from "expo-router";
import { Fragment, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/providers/org";
import { GroupedHeader, GroupedList, GroupedRow } from "@/ui";
import { router } from "@/ui/navigation";
import { useAppIcon } from "../me/app-icon";
import { useMePickers } from "../me/pickers";
import { NoMatch } from "../shared/FirstUse";
import { useLatest } from "../shared/parts";
import { useBillingShown } from "./BillingScreen";
import { usePersonalView } from "./hooks";
import {
  type FoundSetting,
  findSettings,
  prepareSettings,
  type SettingEntry,
  type SettingScope,
  settingsIndex,
} from "./settings-search";

/** Between the parts of where a setting lives ("Você › Aparência"). */
export const PATH_SEPARATOR = " › ";

/** The settings this person has here, found by `q` (`findSettings`), in their language. */
export function useFoundSettings(q: string): FoundSetting[] {
  const { t } = useTranslation();
  const { org } = useOrg();
  const { others } = usePersonalView();
  const icon = useAppIcon();
  const server = useAuthConfig().data;
  const about = showsAbout(server);
  const contact = Boolean(server?.supportChat);
  const feedback = server?.feedback === true;
  const appIcon = icon.supported && icon.icon !== null;
  const links = useLinksShown() === true;
  const takesBlocks = useTakesBlocks();
  const twoStep = useMe().data?.user.twoStep !== undefined;
  const recentSignIns = useSignIns().data?.recent !== undefined;
  const billing = useBillingShown();
  const active = Boolean(q.trim());
  const index = useMemo(
    () =>
      active
        ? prepareSettings(
            settingsIndex({
              org,
              others,
              billing,
              appIcon,
              about,
              contact,
              feedback,
              links,
              takesBlocks,
              twoStep,
              recentSignIns,
            }),
            (key) => t(key),
          )
        : [],
    [active, org, others, billing, appIcon, about, contact, feedback, links, takesBlocks, twoStep, recentSignIns, t],
  );
  return useMemo(() => findSettings(q, index), [q, index]);
}

/**
 * Where a found setting goes: its screen, or the menu it changes in (the theme). The same function every render (the
 * menu reads the latest choice), so the rows that hold it are not drawn again.
 */
export function useOpenSetting(): (entry: SettingEntry) => void {
  const { pickTheme } = useMePickers();
  return useLatest((entry: SettingEntry) => {
    if (entry.pick === "theme") pickTheme();
    else if (entry.href) router.push(entry.href as Href);
  });
}

/** Whose settings lead: the workspace's, whose page asks. */
const SCOPES = [
  { scope: "workspace", title: "mobile.settingsSearch.workspace" },
  { scope: "me", title: "mobile.me.title" },
] as const satisfies readonly { scope: SettingScope; title: string }[];

/**
 * What the search at the foot of the workspace's settings finds, in the place of their rows: the workspace's own, then
 * the person's (Você), each with its tile, its name with the words looked for lit, and where it lives ("Configurações ›
 * Avançado"). Only what this person has here (ADR 0085).
 */
export function FoundSettings({ q, onClear }: { q: string; onClear: () => void }) {
  const { t } = useTranslation();
  const found = useFoundSettings(q);
  const openSetting = useOpenSetting();
  const terms = useMemo(() => searchTerms(q), [q]);
  if (found.length === 0) return <NoMatch q={q} onClear={onClear} />;
  return SCOPES.map(({ scope, title }) => {
    const rows = found.filter((f) => f.entry.scope === scope);
    if (rows.length === 0) return null;
    return (
      <Fragment key={scope}>
        <GroupedHeader>{t(title)}</GroupedHeader>
        <GroupedList>
          {rows.map((f) => (
            <GroupedRow
              key={f.entry.id}
              icon={f.entry.icon}
              label={f.name}
              labelParts={markTerms(f.name, terms)}
              sub={f.where.join(PATH_SEPARATOR)}
              {...(f.entry.pick ? { menu: true } : { chevron: true })}
              onPress={() => openSetting(f.entry)}
            />
          ))}
        </GroupedList>
      </Fragment>
    );
  });
}
