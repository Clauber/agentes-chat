import { pluginName, pluginWords } from "@agenteschat/client/lib/plugins";
import { connectorDescription, connectorName } from "@agenteschat/client/lib/scopes";
import type { TFunction } from "i18next";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { type StoreKind, useKindWord } from "./KindTag";
import type { AppState } from "./logic";
import { isPluginTile, type StoreDef } from "./plugins";

/** What an app of the store is: a plugin, an MCP server or a computer's. */
export const kindOf = (d: StoreDef): StoreKind =>
  "provider" in d && d.target === "computer" ? "computer" : isPluginTile(d) ? "plugin" : "mcp";

/** An app's name and the line of what it does, in the app's language: a catalog service's, or a plugin's. */
export function useStoreWords() {
  const { t } = useTranslation();
  return useMemo(
    () => ({
      name: (d: StoreDef) =>
        "provider" in d ? d.label : isPluginTile(d) ? pluginName(t, d.recipe.id) : connectorName(t, d),
      text: (d: StoreDef) =>
        "provider" in d
          ? t(d.description)
          : isPluginTile(d)
            ? t(`plugins.${pluginWords(d.recipe.id)}.text`)
            : connectorDescription(t, d),
    }),
    [t],
  );
}

/** What a connected app waits for the person to do; nothing while it works. */
export const needsText = (t: TFunction, state: AppState) =>
  state === "reconnect"
    ? t("connectors.composio.needsReconnect")
    : state === "noTools"
      ? t("connectors.noToolsNow")
      : null;

/** An app's name for a screen reader, which hears what the pixel on its mark shows. */
export const standingName = (t: TFunction, name: string, state: AppState | null | undefined) =>
  state === "on" ? t("connectors.tileConnected", { name }) : state ? `${name}, ${needsText(t, state)}` : name;

/** What a screen reader says of an app in the store: its name, how it stands, what it is and what it does. */
export function useAppSaid() {
  const { t } = useTranslation();
  const words = useStoreWords();
  const kind = useKindWord();
  return (def: StoreDef, state: AppState | null) =>
    `${standingName(t, words.name(def), state)}, ${kind(kindOf(def))}. ${words.text(def)}`;
}
