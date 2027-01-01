import { useUpdateAgent } from "@agenteschat/client";
import { amountProblem, amountText } from "@agenteschat/client/lib/amounts";
import { actsAloneLine, approvalsLevelOf, sensitiveAsks } from "@agenteschat/client/lib/approvals-level";
import {
  agentsReach,
  audienceModeKey,
  audienceOf,
  consultableLocked,
  editsAgent,
  managesAgent,
  modeOf,
  offersConsultable,
  reachShortKey,
} from "@agenteschat/client/lib/audience";
import { engineOfBrain } from "@agenteschat/client/lib/brain";
import { FIELD_LIMITS } from "@agenteschat/client/lib/field-limits";
import { agentGrammar } from "@agenteschat/client/lib/grammar";
import {
  cleanHandle,
  handleAfterRename,
  handleProblemText,
  readBudget,
  takenHandles,
} from "@agenteschat/client/lib/new-agent";
import { isRightHand } from "@agenteschat/client/lib/right-hand";
import { modeKey } from "@agenteschat/client/lib/workspace-mode";
import { useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, TextInput, View } from "react-native";
import type { KeyboardAwareScrollViewRef } from "react-native-keyboard-controller";
import { useOrg } from "@/providers/org";
import {
  AgentAvatar,
  fieldText,
  GROUPED_ROW,
  GroupedFooter,
  GroupedHeader,
  GroupedList,
  GroupedRow,
  Text,
  useToast,
} from "@/ui";
import { router } from "@/ui/navigation";
import { MessageText } from "../chat/MessageText";
import { useWidenAsk } from "../chat/ReachLines";
import { OwnInstructionsRow } from "../right-hand/Instructions";
import { useFailed } from "../routines/hooks";
import { usePersonalView } from "../settings/hooks";
import { Gap, NEXT_FIELD, SettingsPage, useUnsavedGuard } from "../settings/parts";
import { useColors, useDirectory, useOrgId, useOwnsAgent } from "../shared/hooks";
import { FocusLive, successHaptic } from "../shared/parts";
import { SheetHostProvider } from "../shared/SheetHost";
import { overLimit, TextArea } from "../shared/TextArea";
import { AgentMissing } from "./AgentMissing";
import { BudgetSection } from "./BudgetSection";
import { EditorsSection } from "./EditorsSection";
import { type AgentDraft, agentChanges, editableFields, fullLook } from "./edit";
import { HandleInput } from "./HandleInput";
import { LookRow } from "./LookRow";
import { openAgentMore } from "./more-link";
import { RoleInput } from "./RoleInput";
import { openSetupStep } from "./setup/SetupStepScreen";

const INSTRUCTIONS_LIMIT = { max: FIELD_LIMITS.instructions };

/** Opens "Editar" for an agent. */
export const openAgentEdit = (id: string) => router.push({ pathname: "/agent-edit", params: { id } });

/**
 * "Editar agente", as the web's Configurações › Identidade and Instruções: name, its @ (Menções, which follows a
 * new name until typed), role, look and instructions for who manages it; role and instructions for who edits it (its
 * owner and its "Quem pode editar", ADR 0085 addendum of 2026-11-17); the look for the agent's own person (the
 * server's rules). One Salvar. The team's right hand (ADR 0137) is its look and instructions, its name and @ read
 * only: it is never archived or deleted. A settings page (the bar's Salvar,
 * its spinner while it saves, the page locked under it), in the same groups, headers and fields as "Create agent".
 */
export function AgentEditScreen({ id }: { id: string }) {
  return (
    <SheetHostProvider>
      <EditForm id={id} />
    </SheetHostProvider>
  );
}

function EditForm({ id }: { id: string }) {
  const { t, i18n } = useTranslation();
  const c = useColors();
  const toast = useToast();
  const failed = useFailed();
  const dir = useDirectory();
  const org = useOrg().org;
  const agent = dir.agentById.get(id);
  const update = useUpdateAgent(useOrgId(), id);
  const ask = useWidenAsk(agent);
  // Who manages this agent (the server's `canManage`: "Editar qualquer agente" where it reaches).
  const admin = managesAgent(agent);
  const rightHand = isRightHand(agent);
  // Its owner, or one who holds the role that answers for it (ADR 0085, addendum of 2026-11-21).
  const owns = useOwnsAgent();
  const owner = owns(agent);
  // The right hand's name and @ are read where their fields would be.
  const fields = editableFields({ admin, editor: editsAgent(agent), owner, rightHand, writes: agent?.canWrite });
  const onPlan = engineOfBrain(agent?.brain?.kind) !== "agent";
  const { personal, others } = usePersonalView();
  const saved = useMemo<AgentDraft | null>(
    () =>
      agent
        ? {
            name: agent.name,
            handle: agent.handle,
            role: agent.role,
            instructions: agent.instructions,
            look: fullLook(agent.appearance),
            audience: audienceOf(agent),
          }
        : null,
    [agent],
  );
  const [edits, setEdits] = useState<Partial<AgentDraft>>({});
  const [typedBudget, setBudget] = useState<string | null>(null);
  const draft = saved
    ? { ...saved, ...edits, handle: handleAfterRename(saved, edits.name ?? saved.name, edits.handle) }
    : null;
  const budgetText =
    typedBudget ?? (agent?.monthlyBudgetUsd == null ? "" : amountText(i18n.language, agent.monthlyBudgetUsd));
  const budget = readBudget(budgetText, i18n.language);
  const budgetMoved =
    typedBudget !== null && (budget.invalid || budget.amount !== (agent?.monthlyBudgetUsd ?? null)) && admin;
  const edited = saved && draft ? agentChanges(saved, draft, fields) : null;
  const changes = budgetMoved ? { ...edited, monthlyBudgetUsd: budget.amount } : edited;
  const reach = draft ? agentsReach(draft.audience, onPlan, agent?.ownerUserId ?? null) : null;
  const nameMissing = Boolean(draft && fields.has("name") && !draft.name.trim());
  const tooLong = Boolean(draft && fields.has("instructions") && overLimit(draft.instructions, INSTRUCTIONS_LIMIT));
  const taken = useMemo(
    () => takenHandles([...dir.agentById.values()], [...dir.memberById.values()], id),
    [dir.agentById, dir.memberById, id],
  );
  const moved = Boolean(saved && draft && draft.handle !== saved.handle);
  const handleIssue = moved && draft ? handleProblemText(t, draft.handle, taken) : null;
  // Leaving with changes asks first (as writing a wiki page); a finished save leaves without asking.
  const leave = useUnsavedGuard(Boolean(changes));
  const page = useRef<KeyboardAwareScrollViewRef>(null);

  if (!agent || !draft) {
    return (
      <SettingsPage title={t("agent.edit")}>
        <AgentMissing />
      </SettingsPage>
    );
  }

  const set = <K extends keyof AgentDraft>(key: K, value: AgentDraft[K]) => setEdits((e) => ({ ...e, [key]: value }));
  const instructions = (
    <>
      <GroupedHeader>{t(rightHand ? "rightHand.instructions.everyone" : "agent.instructions")}</GroupedHeader>
      {/* The list draws the field's surface (radius 14, raised), as on "Create agent". */}
      <GroupedList>
        {fields.has("instructions") ? (
          <TextArea
            value={draft.instructions}
            limit={INSTRUCTIONS_LIMIT}
            onChangeText={(v) => set("instructions", v)}
            placeholder={t("newAgent.instructionsPlaceholder")}
            accessibilityLabel={t("agent.instructions")}
            minHeight={180}
            scrollEnabled={false}
            style={styles.bare}
          />
        ) : agent.instructions.trim() ? (
          // Read as the chat reads Markdown: an imported agent's "## Papel" and "**sempre**" never show as marks.
          <View style={styles.field}>
            <MessageText body={agent.instructions} />
          </View>
        ) : (
          <Text variant="body" tone="ink2" selectable style={styles.field}>
            {t("agentPage.none")}
          </Text>
        )}
      </GroupedList>
      {!fields.has("instructions") ? (
        <GroupedFooter>
          {rightHand
            ? t(modeKey(org, "agentPage.lock.rightHand"), { name: agent.name })
            : t("mobile.agentEdit.adminsOnly")}
        </GroupedFooter>
      ) : rightHand ? (
        <GroupedFooter>{t("rightHand.instructions.everyoneNote", agentGrammar(agent.name))}</GroupedFooter>
      ) : null}
      {rightHand ? (
        <>
          <Gap />
          <GroupedList>
            <OwnInstructionsRow agentId={id} />
          </GroupedList>
        </>
      ) : null}
    </>
  );

  const save = async () => {
    if (!changes || nameMissing || tooLong || handleIssue || budget.invalid || update.isPending) return;
    if (changes.audience && !(await ask(changes.audience)([]))) return;
    update.mutate(changes, {
      onSuccess: () => {
        leave();
        successHaptic();
        toast({ title: t("mobile.agentEdit.saved"), agentId: id });
        router.back();
      },
      onError: failed,
    });
  };
  const field = [fieldText("body"), styles.field, { color: c.ink }];
  // What only an admin changes, read where its field would be.
  const readOnly = (label: string, value: string) => (
    <>
      <GroupedHeader>{label}</GroupedHeader>
      <GroupedList>
        <Text variant="body" tone="ink2" selectable style={styles.field}>
          {value || t("agentPage.none")}
        </Text>
      </GroupedList>
    </>
  );

  return (
    <SettingsPage
      title={t("agent.edit")}
      // Saving: the bar's spinner where Save was, the page locked under it.
      busy={update.isPending}
      // Several fields, a number pad among them (the budget has no return key): the system's bar over the keyboard
      // walks them and closes it.
      toolbar
      scroll={page}
      action={{
        label: t("common.save"),
        onPress: () => void save(),
        disabled: !changes || nameMissing || tooLong || Boolean(handleIssue) || budget.invalid,
      }}
    >
      {/* The agent alive as it is edited; still while a screen opened from here is over it. */}
      <FocusLive>
        <View style={styles.hero}>
          {/* Its handle is in its field below: said once. */}
          <AgentAvatar agent={{ ...draft.look, id }} size={96} name={draft.name} />
        </View>
      </FocusLive>

      {fields.has("name") ? (
        <>
          <GroupedHeader
            hint={{ name: t("common.about", { label: t("agent.nameLabel") }), text: t("agent.identityHelp") }}
          >
            {t("agent.nameLabel")}
          </GroupedHeader>
          <GroupedList>
            <TextInput
              value={draft.name}
              onChangeText={(v) => set("name", v)}
              maxLength={32}
              autoCorrect={false}
              {...NEXT_FIELD}
              placeholder={t("newAgent.namePlaceholder")}
              placeholderTextColor={c.faint}
              accessibilityLabel={t("agent.nameLabel")}
              style={field}
            />
          </GroupedList>
          {nameMissing ? (
            <GroupedFooter wrong>{t("newAgent.errors.nameRequired")}</GroupedFooter>
          ) : moved && !handleIssue ? (
            <GroupedFooter>{t("agent.handleMoves", { handle: draft.handle, old: agent.handle })}</GroupedFooter>
          ) : null}
          <GroupedHeader>{t("agent.handleLabel")}</GroupedHeader>
          <GroupedList>
            <HandleInput
              value={draft.handle}
              onChangeText={(v) => set("handle", cleanHandle(v))}
              label={t("agent.handleLabel")}
              next
            />
          </GroupedList>
          {moved && !handleIssue && agent.email ? (
            <GroupedFooter>
              {t("agentEmail.addressStays", { ...agentGrammar(draft.name), address: agent.email.address })}
            </GroupedFooter>
          ) : null}
          {handleIssue ? <GroupedFooter wrong>{handleIssue}</GroupedFooter> : null}
        </>
      ) : rightHand ? (
        <>
          {readOnly(t("agent.nameLabel"), agent.name)}
          {readOnly(t("agent.handleLabel"), `@${agent.handle}`)}
          <GroupedFooter>{t("rightHand.settings.nameHelp", agentGrammar(agent.name))}</GroupedFooter>
        </>
      ) : (
        readOnly(t("agent.nameLabel"), agent.name)
      )}

      {rightHand ? null : fields.has("role") ? (
        <RoleInput value={draft.role} onChangeText={(v) => set("role", v)} placeholder={t("agent.roleHelp")} next />
      ) : (
        readOnly(t("agent.roleLabel"), agent.role)
      )}

      {fields.has("look") ? (
        <LookRow
          look={draft.look}
          onChange={(look) => set("look", look)}
          onOpen={() => page.current?.scrollTo({ y: 0 })}
        />
      ) : null}

      {/* With family in a personal workspace (ADR 0159), who talks to it is a row here for whoever may change
              it, to its step's screen (otherwise only the setup card opens it). The same audience, one more way in. */}
      {personal && (others ?? 0) > 0 && !rightHand && agent.setup && (admin || owner) ? (
        <>
          <Gap />
          <GroupedList>
            <GroupedRow
              icon="members"
              label={t("audience.title", agentGrammar(agent.name))}
              value={t(audienceModeKey(org, modeOf(agent)))}
              chevron
              onPress={() => openSetupStep(id, "who")}
            />
          </GroupedList>
        </>
      ) : null}

      {/* Only an audience that leaves someone out has anyone to be consulted for, and says whether it holds for agents. */}
      {!rightHand && reach ? (
        <>
          <Gap />
          {offersConsultable(draft.audience, onPlan) ? (
            <GroupedList>
              <GroupedRow
                icon="agent"
                label={t("audience.consultable", agentGrammar(agent.name))}
                hint={{
                  name: t("common.about", { label: t("audience.consultable", agentGrammar(agent.name)) }),
                  text: sensitiveAsks(approvalsLevelOf(agent))
                    ? t("audience.consultableHint", agentGrammar(agent.name))
                    : t("common.joinSentences", {
                        a: t("audience.consultableHintAlone", agentGrammar(agent.name)),
                        b: actsAloneLine(t, agent),
                      }),
                }}
                toggle={draft.audience.consultable !== false}
                disabled={
                  !fields.has("consultable") || (!!saved && consultableLocked(saved.audience, { owner, onPlan }))
                }
                onPress={() =>
                  set("audience", { ...draft.audience, consultable: draft.audience.consultable === false })
                }
              />
            </GroupedList>
          ) : null}
          <GroupedFooter
            hint={{
              name: t("common.about", { label: t("audience.title", agentGrammar(agent.name)) }),
              text: t(`audience.agents.${reach}`, agentGrammar(agent.name)),
            }}
          >
            {t(reachShortKey(reach))}
          </GroupedFooter>
        </>
      ) : null}

      {/* Who edits how it works, after who talks to it, as on the web (ADR 0085 addendum of 2026-11-17). */}
      <EditorsSection agent={agent} />

      {rightHand ? (
        <>
          {instructions}
          <Gap />
          <GroupedFooter>{t("rightHand.settings.lock", agentGrammar(agent.name))}</GroupedFooter>
        </>
      ) : (
        <>
          {admin ? (
            <>
              <BudgetSection agent={agent} value={budgetText} onChangeText={setBudget} />
              {budget.invalid ? (
                <GroupedFooter wrong>{amountProblem(t, i18n.language, budgetText)}</GroupedFooter>
              ) : null}
            </>
          ) : null}
          {instructions}
        </>
      )}

      {/* Its brakes, who it reports to, deleting it: each saves on its own, apart from this form's Save. */}
      {!rightHand ? (
        <>
          <Gap />
          <GroupedList>
            <GroupedRow icon="more" label={t("agentPage.tabs.advanced")} chevron onPress={() => openAgentMore(id)} />
          </GroupedList>
        </>
      ) : null}
    </SettingsPage>
  );
}

// "Create agent"'s numbers: a field row of a group.
const styles = StyleSheet.create({
  hero: { alignItems: "center", gap: 6, paddingVertical: 12 },
  field: {
    minHeight: GROUPED_ROW.minHeight,
    paddingHorizontal: GROUPED_ROW.padX,
    paddingVertical: GROUPED_ROW.tallPadY,
  },
  bare: { borderWidth: 0, borderRadius: 0, backgroundColor: "transparent" },
});
