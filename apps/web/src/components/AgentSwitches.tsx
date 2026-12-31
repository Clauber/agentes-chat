import { Icon, Switch } from "@agenteschat/ui";
import { useId } from "react";
import { useTranslation } from "react-i18next";
import { useDirectory } from "@/hooks/useDirectory";
import { softBreaks } from "@/lib/soft-breaks";
import { AgentAvatar } from "./AgentAvatar";
import { useOrg } from "./org-context";

/**
 * Which agents may use something (a browser profile, a Vault item, ADR 0144): the workspace's agents, each on or off,
 * the choice of all of them in the first row.
 *
 * Without `all`, that top row turns every agent on or off. With it, the top row is its own choice, every agent now
 * and the ones added later (a Vault item's "all agents"): while it is on, the agents' own switches show on and can't
 * be turned off one by one. `last`: a row after them, for something of its own (the agents made from now on).
 *
 * `locked`: an agent whose switch isn't theirs to touch, with why under it. Every agent leaves it as it is.
 */
export function AgentSwitches({
  value,
  onChange,
  all,
  last,
  detail,
  locked,
}: {
  value: string[];
  onChange: (ids: string[]) => void;
  all?: { checked: boolean; onChange: (on: boolean) => void; label: string; detail?: string };
  last?: { checked: boolean; onChange: (on: boolean) => void; label: string; detail: string };
  /** Quiet words beside an agent's name (its address, for the switches of their email). */
  detail?: (agentId: string) => string | undefined;
  locked?: { id: string; why: string };
}) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const dir = useDirectory(org.id);
  const agents = dir.agents;
  const free = agents.filter((a) => a.id !== locked?.id);
  const every = free.length > 0 && free.every((a) => value.includes(a.id));
  const kept = value.filter((id) => id === locked?.id);
  const topLabel = all?.label ?? t("browser.profiles.everyone");
  // Each name is its switch's label: a press on it toggles the switch.
  const ids = useId();
  return (
    <div>
      {(all || free.length > 1) && (
        <div className="cflow-agent cflow-agent--all">
          <span className="cflow-agent__all-icon" aria-hidden="true">
            <Icon name="members" size={16} />
          </span>
          <label className="cflow-agent__name" htmlFor={`${ids}-all`}>
            <span>{topLabel}</span>
            {all?.detail && <span className="small muted">{all.detail}</span>}
          </label>
          <Switch
            id={`${ids}-all`}
            checked={all ? all.checked : every}
            aria-label={topLabel}
            onCheckedChange={(on) =>
              all ? all.onChange(on) : onChange(on ? [...kept, ...free.map((a) => a.id)] : kept)
            }
          />
        </div>
      )}
      <ul className="cflow-agents">
        {agents.map((a) => {
          const face = <AgentAvatar agentId={a.id} name={a.name} size="sm" />;
          const toggle = (
            <Switch
              id={`${ids}-${a.id}`}
              checked={all?.checked || value.includes(a.id)}
              disabled={all?.checked || a.id === locked?.id}
              aria-label={a.name}
              onCheckedChange={(on) => onChange(on ? [...value, a.id] : value.filter((id) => id !== a.id))}
            />
          );
          // One markup for every row, with words beside its name or not: a row whose words come or go keeps its switch.
          if (detail) {
            const beside = detail(a.id);
            return (
              <li key={a.id} className="ac-mediarow ac-mediarow--dense cflow-agent-line">
                <span className="ac-mediarow__face">{face}</span>
                <label className="ac-mediarow__head" htmlFor={`${ids}-${a.id}`}>
                  <b>{a.name}</b>
                  {beside && <span className="ac-mediarow__meta">{softBreaks(beside, "@.")}</span>}
                </label>
                <span className="ac-mediarow__end">{toggle}</span>
              </li>
            );
          }
          return (
            <li key={a.id} className="cflow-agent">
              {face}
              <label className="cflow-agent__name" htmlFor={`${ids}-${a.id}`}>
                <span>{a.name}</span>
                {(all || last) && a.role && <span className="small muted">{a.role}</span>}
              </label>
              {toggle}
              {a.id === locked?.id && <span className="cflow-agent__why small muted">{locked.why}</span>}
            </li>
          );
        })}
        {last && (
          <li className="cflow-agent">
            <span className="cflow-agent__all-icon" aria-hidden="true">
              <Icon name="plus" size={16} />
            </span>
            <label className="cflow-agent__name" htmlFor={`${ids}-last`}>
              <span>{last.label}</span>
              <span className="small muted">{last.detail}</span>
            </label>
            <Switch id={`${ids}-last`} checked={last.checked} aria-label={last.label} onCheckedChange={last.onChange} />
          </li>
        )}
      </ul>
    </div>
  );
}
