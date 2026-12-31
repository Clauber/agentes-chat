import { type Agent, useQuickLevels } from "@agenteschat/client";
import { type AccessResource, type Level, levelWord } from "@agenteschat/client/lib/access-levels";
import { namesText } from "@agenteschat/client/lib/format";
import { useTranslation } from "react-i18next";
import { resourceName, useConnectedById } from "@/components/AccessLevels";
import { useOrg } from "@/components/org-context";
import { useToast } from "@/lib/toast";

/** How many apps a toast names before "and N more". */
const NAMED = 3;

/**
 * An agent's levels, each saved the moment it is picked: the toast says what the agent has now and takes it back
 * ("Desfazer"), whatever was open then still open or not. `asked` holds the ones on their way. A failure says itself
 * (the app's one toast for a save that failed), and the row is back at the level it had.
 */
export function useSaveLevels(agent: Agent) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const toast = useToast();
  const items = useConnectedById();
  const quick = useQuickLevels(org.id, agent.id);
  const failed = () => {};
  const said = (resources: AccessResource[], level: Level) => {
    const names = resources.map((r) => resourceName(t, r, items));
    const [first] = resources;
    return first?.kind === "builtin"
      ? t("access.levelNow", {
          agent: agent.name,
          resource: names[0],
          level: t(`access.level.${levelWord(first.area, level)}`),
        })
      : t(`agentPage.overview.appsNow.${level}`, { agent: agent.name, name: namesText(t, names, NAMED) });
  };
  return {
    asked: quick.asked,
    /** One level for one resource, or for several apps at once ("Mudar todos"). */
    save: (resources: AccessResource[], level: Level) =>
      void quick.set.mutateAsync(Object.fromEntries(resources.map((r) => [r.id, level]))).then(
        ({ before }) =>
          toast.show(said(resources, level), "info", {
            label: t("agentPage.undo"),
            run: () => void quick.undo.mutateAsync(before).catch(failed),
          }),
        failed,
      ),
  };
}
