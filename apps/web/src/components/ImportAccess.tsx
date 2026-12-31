import type { ImportItemResult } from "@agenteschat/client";
import { joinNames, namesText } from "@agenteschat/client/lib/format";
import { Icon, SettingRow, Switch, Tip } from "@agenteschat/ui";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { AUDIENCE_ICON } from "@/components/AgentAudience";
import type { ImportFlowState } from "@/components/ImportFlow";
import { usePersonalView } from "@/hooks/usePersonalView";
import { accessShown, KEPT_NAMES, notHere, notHereText, ownersAndRoles, saysAccess } from "@/lib/import-flow";

type Who = NonNullable<ReturnType<typeof accessShown>>;

/** Who will be able to use an agent the import makes, null when the file doesn't say it of any; who uses one it updates. */
export function accessOf(flow: ImportFlowState, item: ImportItemResult, t: TFunction): Who | null {
  return flow.planned && accessShown(t, flow.planned, item, flow.keepAccess);
}

/** Under an agent's role, who will be able to use them or does now: the names on hover and focus, then why it isn't ticked. */
export function WhoUses({ who }: { who: Who | null }) {
  if (!who) return null;
  const words = (
    <>
      <Icon name={AUDIENCE_ICON[who.mode]} size={14} />
      <span>{who.text}</span>
    </>
  );
  const line =
    who.more.length > 0 ? (
      <Tip
        look="ac-msg__tip imp-who__tip"
        className="imp-row__line imp-who ac-iconline"
        data-names
        tip={who.more.map((line) => <span key={line}>{line}</span>)}
        tabIndex={0}
        aria-description={who.more.join(". ")}
        // Inside the row's label: a tap for the names doesn't untick the agent.
        onClick={(e) => e.preventDefault()}
      >
        {words}
      </Tip>
    ) : (
      <span className="imp-row__line imp-who ac-iconline">{words}</span>
    );
  return (
    <>
      {who.text && line}
      {who.why && <span className="imp-row__note">{who.why}</span>}
    </>
  );
}

/** A line that names the first, every one of them on hover and focus. */
function Names({ names, text }: { names: string[]; text: string }) {
  const { t } = useTranslation();
  if (names.length === 0) return null;
  const all = joinNames(names, t);
  return names.length > KEPT_NAMES ? (
    <Tip look="ac-msg__tip" className="imp-access__line" data-names tip={all} tabIndex={0} aria-description={all}>
      {text}
    </Tip>
  ) : (
    <span className="imp-access__line">{text}</span>
  );
}

/**
 * Under the agents that come: keep who could use each one there, and while it is on, who of them isn't here yet and
 * which owners and roles stay behind. When the file doesn't say, one line: they are only the importer's.
 */
export function ImportAccess({ flow }: { flow: ImportFlowState }) {
  const { t } = useTranslation();
  const { solo } = usePersonalView();
  const planned = flow.planned;
  if (!planned?.items.some((i) => i.kind === "agent" && i.action === "create")) return null;
  const { bundle, items } = planned;
  if (!saysAccess(bundle, items)) {
    if (solo) return null;
    return (
      <p className="imp-note ac-iconline">
        <Icon name="audienceOwner" size={16} />
        <span>{t("onboarding.import.private")}</span>
      </p>
    );
  }
  const missing = flow.keepAccess ? notHere(items, flow.pick) : [];
  const left = flow.keepAccess ? ownersAndRoles(t, bundle, items, flow.pick) : [];
  return (
    <SettingRow
      title={t("onboarding.import.access.keep")}
      status={
        missing.length + left.length > 0 && (
          <>
            <Names names={missing} text={notHereText(t, missing)} />
            <Names names={left} text={t("onboarding.import.access.left", { names: namesText(t, left, KEPT_NAMES) })} />
          </>
        )
      }
    >
      <Switch checked={flow.keepAccess} onCheckedChange={flow.setKeepAccess} disabled={flow.accessSent} />
    </SettingRow>
  );
}
