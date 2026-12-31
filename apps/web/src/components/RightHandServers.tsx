import { type Agent, useRightHandServers, useSetRightHandServer } from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import { agentGrammar } from "@agenteschat/client/lib/grammar";
import { AGENT_PAGE } from "@agenteschat/i18n/agent-page";
import { Dialog, DialogBody, InfoHint, SettingRow, SettingRows, Switch } from "@agenteschat/ui";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/components/org-context";
import { useToast } from "@/lib/toast";

/**
 * "Tool servers on <computer>" in "Just for you" (ADR 0137, addendum of 2026-12-29): how many the viewer's own right
 * hand uses, on a row that opens them, each with the agent it comes from, a switch that is the viewer's alone and, on
 * one that is on and doesn't start, why.
 * Nothing where it can have none.
 */
export function RightHandServersRow({ agent }: { agent: Agent }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const value = useRightHandServers(org.id).data;
  const set = useSetRightHandServer(org.id);
  if (!AGENT_PAGE.rightHandServers.shows({ rightHandServers: Boolean(value) })) return null;
  if (!value) return null;
  const title = t("agentPage.toolServers.title", { machine: value.computer });
  return (
    <>
      <SettingRow
        id="rh-tool-servers"
        title={title}
        value={t("agentPage.overview.builtinCount", {
          count: value.servers.filter((s) => s.on).length,
          total: value.servers.length,
        })}
        onOpen={() => setOpen(true)}
      />
      <Dialog
        open={open}
        onOpenChange={setOpen}
        title={title}
        description={agent.name}
        descriptionAside={
          <InfoHint name={t("common.about", { label: title })}>
            {t("rightHand.servers.hint", agentGrammar(agent.name))}
          </InfoHint>
        }
        closeLabel={t("common.close")}
      >
        <DialogBody>
          <SettingRows dialog>
            {value.servers.map((s) => (
              <SettingRow
                key={s.name}
                htmlFor={`rh-tool-server-${s.name}`}
                title={<code>{s.name}</code>}
                status={
                  <>
                    {s.from ? t("rightHand.servers.from", { agent: s.from }) : t("rightHand.servers.own")}
                    {s.waits && (
                      <>
                        <br />
                        {t(`rightHand.servers.waits.${s.waits}`)}
                      </>
                    )}
                  </>
                }
              >
                <Switch
                  id={`rh-tool-server-${s.name}`}
                  checked={s.on}
                  disabled={set.isPending}
                  onCheckedChange={(on) =>
                    set.mutate({ server: s.name, on }, { onError: (e) => toast.show(errorText(t, e), "error") })
                  }
                />
              </SettingRow>
            ))}
          </SettingRows>
        </DialogBody>
      </Dialog>
    </>
  );
}
