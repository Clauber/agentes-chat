import type { WikiAuthor } from "@agenteschat/client";
import { useTranslation } from "react-i18next";
import { useDirectory } from "../shared/hooks";

/** Who wrote in the wiki: a person, or an agent and whoever asked it to. `by`: "por Theo, a pedido de Ana". */
export function useWikiAuthor() {
  const { t } = useTranslation();
  const dir = useDirectory();
  return (a: WikiAuthor) => {
    const name = dir.nameOf(a) || t(a.type === "agent" ? "channel.unknownAgent" : "channel.unknownPerson");
    if (!a.onBehalfOf) return { name, asked: false, by: t("wiki.by", { name }) };
    const person = dir.memberById.get(a.onBehalfOf)?.name ?? t("channel.unknownPerson");
    return { name, asked: true, by: t("wiki.byFor", { name, person }) };
  };
}
