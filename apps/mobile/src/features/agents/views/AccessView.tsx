import {
  useAgentAccess,
  useAgentBrain,
  useAgentBrowserSettings,
  useAiStatus,
  useCatalog,
  useComputer,
  useModels,
  useTakeConnectionOffAgent,
} from "@agenteschat/client";
import { levelWord } from "@agenteschat/client/lib/access-levels";
import { managesAgent, startsDm } from "@agenteschat/client/lib/audience";
import { agentThinks, runCodeNote } from "@agenteschat/client/lib/brain";
import { effortLevel } from "@agenteschat/client/lib/brain-advanced";
import { computerNameOf, ownMcpSummary } from "@agenteschat/client/lib/computer";
import { personalOfText } from "@agenteschat/client/lib/connected";
import { agentGrammar } from "@agenteschat/client/lib/grammar";
import { planLabel, planOfAccount } from "@agenteschat/client/lib/no-ai";
import { can } from "@agenteschat/client/lib/permissions";
import { isAuto } from "@agenteschat/client/lib/providers";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import {
  GroupedFooter,
  GroupedHeader,
  GroupedList,
  GroupedRow,
  type IconName,
  ProviderLogo,
  ROW_ICON,
  RoleMark,
  useToast,
} from "@/ui";
import { router } from "@/ui/navigation";
import { SPACE } from "@/ui/rhythm";
import { openAgentAi } from "../../ai/AgentAiScreen";
import { ConnectorIcon } from "../../connectors/ConnectorIcon";
import { useOpenDm } from "../../new/useOpenDm";
import { LoadFailed } from "../../shared/FirstUse";
import { useErrorToast, useMeId, useOrgId } from "../../shared/hooks";
import { AgentDatabasesRows } from "../AgentAccessExtras";
import { mailboxRow, useAgentMailboxes } from "../AgentMailSection";
import { openAgentTools } from "../AgentToolServersScreen";
import { AlwaysApproved } from "../AlwaysApproved";
import { useAppLevels } from "../AppLevels";
import { ApprovalsLevelRow } from "../ApprovalsLevelRow";
import { CodingSettings } from "../CodingSettings";
import { othersPersonalOf, type UseLine } from "../logic";
import { MergeReposSection } from "../MergeReposSection";
import { openAgentMore } from "../more-link";
import { useAgentRights } from "../rights";
import { TabPage } from "./TabPage";

/** Built-in areas in "Can use": their mark. */
const AREA_ICON: Record<string, IconName> = {
  context: "brain",
  drive: "drive",
  issues: "issue",
  calendar: "clock",
  wiki: "doc",
  skills: "sparkle",
  schedule: "clock",
  sandbox: "laptop",
  browser: "globe",
  setup: "pen",
  desktop: "laptop",
};

/**
 * What an agent can reach, on its own screen: what it thinks with, what it can use and how much of it, what it runs
 * without asking and the repositories it merges in.
 */
export function AccessView({ id }: { id: string }) {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const toast = useToast();
  const failed = useErrorToast();
  const meId = useMeId();
  const { agent, dir, org, details, rightHand, personal, mine, decides, owner, ownerRole } = useAgentRights(id);
  const name = agent?.name ?? "";
  const models = useModels();
  const aiStatus = useAiStatus(orgId);
  const openDm = useOpenDm();
  const access = useAgentAccess(orgId, id, details);
  // Its browser is on, but its computer has no Google Chrome: said on the browser's row.
  const browserNow = useAgentBrowserSettings(orgId, id, details).data;
  const noChromeOn =
    browserNow?.chromeMissing && browserNow.machine
      ? computerNameOf(t, org?.name ?? "", browserNow.machine.name, personal)
      : null;
  const mailboxes = useAgentMailboxes(id, details);
  const apps = useAppLevels(agent, access.data);
  // The MCP servers on its person's computer: a setting of their own, apart from Run code (ADR 0252 addendum).
  const pc = useComputer(orgId, id, decides && details);
  const ownMcp = pc.data?.target.kind === "machine" ? pc.data.ownMcp : null;
  const ownMcpMachine = pc.data?.target.kind === "machine" ? pc.data.target.name : "";
  const areaName = (area: string) => t(`mobile.intentAgents.uses.area.${area}`, { defaultValue: area });
  // A built-in area's line: what its CLI's own shell and files do with "Run code" or "Files only", a browser with no
  // Chrome on its computer, else what its level gives behind an ⓘ, as the web's row says them.
  const areaHelp = (area: string, level: UseLine["level"]) => {
    const note = runCodeNote(t, area, agent?.brain?.kind, level);
    if (note) return { sub: note, subLines: 3 };
    if (area === "browser" && noChromeOn) {
      return { sub: t("browser.chrome.notFound", { computer: noChromeOn }), subLines: 2 };
    }
    // What each level means is the area's own screen's to say: the row is its name and its level.
    return {};
  };
  // Other people's personal connections it holds: who manages connectors or agents and its owner may only turn them off.
  const takesOff = details && (decides || can(org, "manage_connectors"));
  const theirs = othersPersonalOf(useAgentAccess(orgId, id, takesOff, { others: true }).data, meId);
  const catalog = useCatalog();
  const takeOff = useTakeConnectionOffAgent(orgId);
  // A computer brain: its maker's mark and the model by the plan that pays for it ("Sonnet pelo plano do Claude"; its
  // computer only where it tells two apart).
  const thinks =
    agent?.brain && agent.brain.kind !== "model"
      ? agentThinks(t, agent, {
          agents: dir.agents,
          models: models.data?.models ?? [],
          ...(aiStatus.data ? { status: aiStatus.data } : {}),
        })
      : null;
  // As the web's cell: the plan as the row's name ("Pensa com" › "Claude"), the model under it, and its effort for who
  // sees it (its owner and admins) where the model is fixed (Automático picks the effort too).
  const effortView = useAgentBrain(orgId, id, decides && thinks !== null).data;
  const brainKind = agent?.brain?.kind;
  const thinksPlan =
    brainKind && brainKind !== "model"
      ? planLabel(t, planOfAccount({ kind: brainKind, provider: agent?.brain?.provider ?? null }))
      : null;
  const thinksModel = isAuto(agent?.brain?.model) ? t("brain.auto.label") : (agent?.brain?.model ?? null);
  const thinksEffort =
    effortView && effortView.brain !== "model" && !isAuto(effortView.effectiveModel)
      ? t("agentPage.work.cell.effort", {
          level: t(`agentPage.work.brain.effortsLower.${effortLevel(effortView.effort)}`),
        })
      : null;
  const thinksSpeed = agent?.brain?.speed ? t("agentPage.work.brain.speeds.fast") : null;
  const thinksUnder = [thinksModel, thinksEffort, thinksSpeed].filter(Boolean).join(" · ");
  // A role is named even to who holds it: others answer for it too.
  const ownerLine = rightHand
    ? null
    : mine && !agent?.ownerRoleId
      ? t("mobile.intentAgents.ownerYou")
      : owner
        ? t("mobile.intentAgents.owner", { name: owner })
        : null;
  // Who approves is the Approvals row's and the owner's line below: only an empty list gets a line.
  const usesNote = apps.lines.length === 0 && mailboxes.length === 0 ? t("mobile.intentAgents.uses.empty") : null;

  // The right hand's AI is each person's, on its settings ("Sua IA"): its access shows only what it may use.
  return (
    <TabPage loading={access.isLoading} bones={2}>
      {thinks && !rightHand ? (
        <>
          <GroupedHeader>{t("mobile.intentAgents.thinks")}</GroupedHeader>
          <GroupedList>
            {/* Its owner and admins change its AI and model on its AI page, pushed from here or the profile.
              Anyone else reads it. */}
            <GroupedRow
              logo={thinks.mark ? <ProviderLogo id={thinks.mark} size="row" /> : undefined}
              label={thinksPlan ?? thinks.text}
              {...(thinksUnder ? { sub: thinksUnder, subLines: 2 } : {})}
              {...(decides && agent ? { chevron: true, onPress: () => openAgentAi(agent.id) } : {})}
            />
          </GroupedList>
        </>
      ) : null}
      {access.isError && !access.data ? (
        <LoadFailed error={access.error} onRetry={() => void access.refetch()} />
      ) : null}
      {access.data || mailboxes.length > 0 ? (
        <>
          <GroupedHeader>{t("mobile.agent.canUse")}</GroupedHeader>
          <GroupedList>
            {apps.lines.map((line) => {
              if ("text" in line.label) return <GroupedRow key={line.key} {...apps.app(line, line.label.text)} />;
              const { area } = line.label;
              return (
                <GroupedRow
                  key={line.key}
                  icon={AREA_ICON[area] ?? "doc"}
                  label={areaName(area)}
                  {...areaHelp(area, line.level)}
                  value={
                    line.level === "read" && levelWord(area, "read") === "files"
                      ? t("access.level.files")
                      : t(`mobile.intentAgents.uses.level.${line.level}`)
                  }
                  {...apps.press(line, areaName(area))}
                />
              );
            })}
            {/* Someone else's personal connection: whose it is and Desligar, never its tools or level. */}
            {takesOff
              ? theirs.map((c) => (
                  <GroupedRow
                    key={`theirs:${c.connectionId}`}
                    logo={
                      <ConnectorIcon
                        def={catalog.data?.connectors.find((d) => d.id === c.connector) ?? null}
                        label={c.label}
                        size="row"
                      />
                    }
                    label={c.label}
                    labelLines={0}
                    sub={personalOfText(t, dir.memberById.get(c.ownerUserId ?? "")?.name ?? t("channel.unknownPerson"))}
                    subLines={0}
                    // Its × takes it off this agent (gone while that save is on its way), as a mailbox's does.
                    {...(takeOff.isPending
                      ? {}
                      : {
                          remove: {
                            label: t("connectors.personal.turnOff"),
                            onPress: () =>
                              takeOff.mutate(
                                { connectionId: c.connectionId, agentId: id },
                                {
                                  onSuccess: () =>
                                    toast({
                                      title: t("connectors.personal.takenOff", { name: c.label, agent: name }),
                                      agentId: id,
                                    }),
                                  onError: failed,
                                },
                              ),
                          },
                        })}
                  />
                ))
              : null}
            {/* Its mailboxes beside its apps (ADR 0038). */}
            {mailboxes.map((m) => (
              <GroupedRow key={`mail:${m.id}`} {...mailboxRow(m)} />
            ))}
            {ownMcp ? (
              // Its own screen, beside the apps and the approvals level: what the agent can reach, in one place.
              <GroupedRow
                key="own-mcp"
                icon="plug"
                label={t("agentPage.toolServers.title", { machine: ownMcpMachine })}
                status={ownMcpSummary(t, ownMcp)}
                subLines={2}
                chevron
                onPress={() => openAgentTools(id)}
              />
            ) : null}
            {apps.add ? (
              // One of the workspace's apps it doesn't use yet, or the store, as the web overview's "Add an app".
              <GroupedRow key="add" icon="plus" label={t("connectors.add")} onPress={apps.add} />
            ) : decides ? (
              // A new app for this agent starts in the app store (who uses it is chosen as it connects).
              <GroupedRow
                key="connect"
                icon="plus"
                label={t("connectors.add")}
                chevron
                onPress={() => router.push("/connectors/store")}
              />
            ) : null}
          </GroupedList>
          {usesNote ? <GroupedFooter>{usesNote}</GroupedFooter> : null}
        </>
      ) : null}
      {agent ? (
        <View style={styles.apart}>
          <AgentDatabasesRows agent={agent} />
        </View>
      ) : null}
      {agent ? (
        <View style={styles.apart}>
          <ApprovalsLevelRow agent={agent} />
        </View>
      ) : null}
      {managesAgent(agent) ? (
        <View style={styles.apart}>
          <CodingSettings
            agentId={id}
            agentName={name}
            onChat={startsDm(org, agent) ? () => void openDm({ agentId: id }, { push: true }) : undefined}
          />
        </View>
      ) : null}
      {personal ? (
        // A personal workspace keeps its rules, repositories and the rest in Advanced (ADR 0159 §3).
        rightHand ? null : (
          <View style={styles.apart}>
            <GroupedList>
              <GroupedRow icon="more" label={t("agentPage.tabs.advanced")} chevron onPress={() => openAgentMore(id)} />
            </GroupedList>
          </View>
        )
      ) : (
        <>
          <AlwaysApproved agentId={id} name={name} mayRemove={mine || can(org, "approve_actions")} />
          <MergeReposSection agentId={id} mayEdit={decides} />
          {ownerLine ? (
            <View style={styles.apart}>
              <GroupedList>
                {/* A role that answers for it shows its mark, and under it who that means (ADR 0085, addendum of
                  2026-11-21). */}
                <GroupedRow
                  {...(ownerRole
                    ? { logo: <RoleMark color={ownerRole.color} icon={ownerRole.icon} size={ROW_ICON} /> }
                    : { icon: "person" as const })}
                  label={ownerLine}
                />
              </GroupedList>
              {ownerRole ? (
                <GroupedFooter>
                  {t("newAgent.ownerRoleHelp", { ...agentGrammar(name), role: ownerRole.name })}
                </GroupedFooter>
              ) : null}
            </View>
          ) : null}
        </>
      )}
    </TabPage>
  );
}

const styles = StyleSheet.create({ apart: { marginTop: SPACE[6] } });
