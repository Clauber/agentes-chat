import type { AgentAccess } from "@agenteschat/client";
import { useTakeConnectionOffAgent } from "@agenteschat/client";
import { type AccessResource, toolLabel, toolsAt } from "@agenteschat/client/lib/access-levels";
import { errorText } from "@agenteschat/client/lib/errors";
import { Button, Dialog, DialogBody, DialogFooter, SettingRows } from "@agenteschat/ui";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { LevelSetting, levelText, ResourceIcon, resourceName, useConnectedById } from "@/components/AccessLevels";
import { PersonalOf } from "@/components/OwnerScope";
import { useOrg } from "@/components/org-context";
import { useToast } from "@/lib/toast";
import { AlwaysApprove } from "./AlwaysApprove";
import { useAgentEdit } from "./context";
import { MergeReposBlock, ReposBlock } from "./Repos";

/**
 * One app of the agent, from its row on Aplicativos: its level, for GitHub which repositories, and what it does there
 * without asking. Every change saves at once and its toast takes it back, so Pronto only closes.
 */
export function AppDialog({ resource: r, onClose }: { resource: AccessResource; onClose: () => void }) {
  const { t } = useTranslation();
  const { g, levels, saveLevels, can } = useAgentEdit();
  const items = useConnectedById();
  const name = resourceName(t, r, items);
  const level = levels[r.id] ?? "none";
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      leading={<ResourceIcon resource={r} items={items} name={name} />}
      title={name}
      description={r.personal ? t("connectors.personal.worksWhenAsked") : undefined}
      closeLabel={t("common.close")}
    >
      <DialogBody>
        <SettingRows dialog>
          <LevelSetting
            name={name}
            hint={levelText(t, r, level, g)}
            levels={r.levels}
            value={level}
            onChange={can("levels") ? (l) => saveLevels([r], l) : undefined}
          />
          {r.connector === "github" && level !== "none" && (
            <>
              <ReposBlock />
              <MergeReposBlock />
            </>
          )}
        </SettingRows>
        <AlwaysApprove
          connectionId={r.connectionId}
          tools={toolsAt(r, level).filter((x) => x.sensitive)}
          labelOf={(x) => toolLabel(t, r, x)}
          mine={r.personal}
        />
      </DialogBody>
      <DialogFooter>
        <Button variant="primary" onClick={onClose}>
          {t("newAgentCard.app.done")}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}

/**
 * Another person's personal connection the agent holds: whose it is, and Desligar, for who manages connectors or
 * agents and the agent's owner. Its tools and level stay its person's, so none show.
 */
export function OthersAppDialog({
  connection: c,
  icon,
  owner,
  onClose,
}: {
  connection: AgentAccess["connectors"][number];
  icon: ReactNode;
  owner: string;
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const { agent } = useAgentEdit();
  const toast = useToast();
  const takeOff = useTakeConnectionOffAgent(org.id);
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      size="sm"
      leading={icon}
      title={c.label}
      description={<PersonalOf name={owner} />}
      closeLabel={t("common.close")}
    >
      <DialogFooter>
        <Button onClick={onClose}>{t("common.cancel")}</Button>
        <Button
          variant="danger"
          aria-label={t("connectors.personal.turnOffName", { name: c.label })}
          loading={takeOff.isPending}
          onClick={() =>
            takeOff.mutate(
              { connectionId: c.connectionId, agentId: agent.id },
              {
                onSuccess: () => {
                  onClose();
                  toast.show(t("connectors.personal.takenOff", { name: c.label, agent: agent.name }));
                },
                onError: (e) => toast.show(errorText(t, e, i18n.language), "error"),
              },
            )
          }
        >
          {t("connectors.personal.turnOff")}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}
