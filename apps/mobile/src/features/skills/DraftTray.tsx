import { type SkillDraft, useDraftSkill, useSaveDraftedSkill } from "@agenteschat/client";
import { opensDetails } from "@agenteschat/client/lib/audience";
import { joinNames } from "@agenteschat/client/lib/format";
import { agentGrammar } from "@agenteschat/client/lib/grammar";
import { agentsToTeach, RIGHT_HAND_DEFAULT, rightHandOf } from "@agenteschat/client/lib/right-hand";
import { skillBodyToRead } from "@agenteschat/client/lib/skills";
import { useRef } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import Animated from "react-native-reanimated";
import { drafts } from "@/lib/drafts";
import {
  Button,
  GroupedHeader,
  GroupedList,
  Locked,
  SHEET_PICTURE,
  SheetFoot,
  SheetTitle,
  usePulse,
  useSheetWay,
  useToast,
} from "@/ui";
import { router } from "@/ui/navigation";
import { SPACE } from "@/ui/rhythm";
import { openAgentView } from "../agents/view-link";
import { Note } from "../ai/parts";
import { MessageText } from "../chat/MessageText";
import { AGENT_SEARCH_FROM } from "../dashboards/logic";
import { useFailed } from "../routines/hooks";
import { AgentStrip } from "../shared/AgentStrip";
import { AgentsTray } from "../shared/AgentsTray";
import { useHoldWhileBusy } from "../shared/hold-screen";
import { useDirectory, useOrgId } from "../shared/hooks";
import { PromptForm } from "../shared/PromptForm";
import { successHaptic } from "../shared/parts";
import { useSheet } from "../shared/SheetHost";
import { SkillMark } from "./SkillFace";
import { useSecretGuard } from "./useSecretGuard";
import { skillHref } from "./useSkillActs";
import { WhoseRow } from "./WhoseRow";
import { useWriting, writings } from "./writings";

/** A skill as an agent wrote it from somebody's words, and what was chosen for it, until it is saved. */
export interface Drafted {
  draft: SkillDraft;
  /** What it was asked with. */
  words: string;
  /** Everything it was written from, what was adjusted too. */
  told: string;
  /** Who will know it. */
  who: string[];
  /** Only for the person who asked. */
  personal: boolean;
}

/** As many agents as a draft is written for (the server's own limit): it says which apps each of them doesn't have. */
export const DRAFT_AGENTS = 50;

/**
 * A skill just written, to read before it is saved: what it is called and what it is for, who will know it (a tap on
 * each face), what they still miss to do it, and its steps. "Adjust" says what to change in words, and it is written
 * again here. Closed, it waits in the page's glass (`useWritesGlass`).
 *
 * `at`: where it is kept (`writings`), with the words it came from. `scopes`: the team's or the person's own is theirs
 * to say.
 */
export function DraftTray({ at, scopes }: { at: string; scopes: boolean }) {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const dir = useDirectory();
  const sheet = useSheet();
  const { push } = useSheetWay();
  const toast = useToast();
  const failed = useFailed();
  const write = useDraftSkill(orgId);
  const save = useSaveDraftedSkill(orgId);
  const kept = useHoldWhileBusy(save.isPending);
  const guard = useSecretGuard();
  const writing = useWriting<Drafted>(at);
  // Saved, it is let go while the tray is still leaving.
  const last = useRef<Drafted | null>(null);
  if (writing?.at === "written") last.current = writing.result;
  const now = last.current;
  if (!now) return null;
  const { draft, personal } = now;
  const change = (part: Partial<Drafted>) => writings.change<Drafted>(at, (d) => ({ ...d, ...part }));
  const pick = (agentId: string, on: boolean) =>
    writings.change<Drafted>(at, (d) => ({ ...d, who: on ? [...d.who, agentId] : d.who.filter((x) => x !== agentId) }));

  const nameOf = (id: string) => dir.agentById.get(id)?.name ?? t("channel.unknownAgent");
  // Those who have every app it uses come first.
  const lacks = (id: string) => draft.apps.some((app) => app.missing.includes(id));
  const agents = agentsToTeach(dir.agents, personal).sort((a, b) => Number(lacks(a.id)) - Number(lacks(b.id)));
  const who = now.who.filter((id) => agents.some((a) => a.id === id));
  const names = joinNames(who.map(nameOf), t);
  const missing = draft.apps
    .map((app) => ({ ...app, missing: app.missing.filter((id) => who.includes(id)) }))
    .filter((app) => app.missing.length > 0);

  const adjust = async (words: string): Promise<boolean> => {
    const { name, description, body } = draft;
    try {
      const next = await write.mutateAsync({
        words: now.words,
        agentIds: dir.agents.slice(0, DRAFT_AGENTS).map((a) => a.id),
        ...(personal ? { personal } : {}),
        draft: { name, description, body },
        change: words,
      });
      successHaptic();
      writings.change<Drafted>(at, (d) => ({ ...d, draft: next, told: `${d.told}\n${words}` }));
      return true;
    } catch (error) {
      failed(error);
      return false;
    }
  };
  const saveIt = async () => {
    const { apps: _, ...skill } = draft;
    try {
      const saved = await save.mutateAsync({ ...skill, agentIds: who, ...(personal ? { personal } : {}) });
      successHaptic();
      drafts.set(at, "");
      drafts.left();
      writings.drop(at);
      toast({
        title:
          who.length > 0
            ? t("skills.teach.saved", { skill: draft.title, agents: names, count: who.length })
            : t("skills.teach.savedNobody", { skill: draft.title }),
        icon: "check",
      });
      kept(() => sheet.close(() => router.push(skillHref(saved.id) as never)));
    } catch (error) {
      failed(error);
    }
  };
  const texts = [draft.title, draft.summary, draft.description, draft.body].join("\n");
  const steps = skillBodyToRead(draft.body, draft.title);
  const hand = rightHandOf(dir.agents)?.name ?? RIGHT_HAND_DEFAULT.name;
  return (
    <>
      <SheetTitle
        leading={<SkillMark skill={draft} size={SHEET_PICTURE} />}
        title={draft.title}
        subtitle={draft.summary}
      />
      <Locked when={save.isPending} style={styles.parts}>
        <View>
          <GroupedHeader
            aside={
              agents.length >= AGENT_SEARCH_FROM ? (
                <Button
                  variant="text"
                  size="sm"
                  label={t("skills.agents.choose")}
                  onPress={() => push?.(<DraftAgents at={at} title={t("skills.teach.who")} onPick={pick} />)}
                />
              ) : undefined
            }
          >
            {t("skills.teach.who")}
          </GroupedHeader>
          <AgentStrip agents={agents} picked={who} onPick={pick} label={t("skills.teach.who")} />
        </View>
        {who.length > 0 && draft.apps.length > 0 && missing.length === 0 ? (
          <Note icon="check">
            {t("skills.teach.appsOk", {
              agents: names,
              apps: joinNames(
                draft.apps.map((app) => app.label),
                t,
              ),
              count: who.length,
            })}
          </Note>
        ) : null}
        {missing.map((app) => {
          const first = app.missing.map((id) => dir.agentById.get(id)).find((a) => a && opensDetails(a));
          return (
            <View key={app.id} style={styles.lacks}>
              <Note icon="alert">
                {t("skills.teach.appMissing", {
                  agents: joinNames(app.missing.map(nameOf), t),
                  app: app.label,
                  count: app.missing.length,
                })}
              </Note>
              {first ? (
                <Button
                  variant="secondary"
                  size="sm"
                  label={t("skills.teach.giveAccess")}
                  onPress={() => sheet.close(() => openAgentView(first.id, "access"))}
                />
              ) : null}
            </View>
          );
        })}
        {scopes ? (
          <GroupedList>
            <WhoseRow personal={personal} onChange={(mine) => change({ personal: mine })} />
          </GroupedList>
        ) : null}
        <View>
          <GroupedHeader>{t("skills.one.how")}</GroupedHeader>
          {write.isPending ? (
            <Rewritten body={steps} said={t("skills.teach.writing", agentGrammar(hand))} />
          ) : (
            <MessageText body={steps} />
          )}
        </View>
      </Locked>
      <SheetFoot>
        <Button
          variant="primary"
          wide
          label={t(who.length > 0 ? "skills.teach.saveFor" : "skills.teach.save")}
          loading={save.isPending}
          disabled={write.isPending}
          onPress={() =>
            guard(texts, {
              told: now.told,
              save: () => void saveIt(),
              onRemove: (out) =>
                change({
                  draft: {
                    ...draft,
                    title: out(draft.title),
                    summary: out(draft.summary),
                    description: out(draft.description),
                    body: out(draft.body),
                  },
                }),
            })
          }
        />
        <Button
          variant="secondary"
          wide
          label={t("skills.teach.adjust")}
          loading={write.isPending}
          disabled={save.isPending}
          onPress={() =>
            push?.(
              <PromptForm
                title={t("skills.teach.adjust")}
                placeholder={t("skills.teach.adjustPlaceholder")}
                submitLabel={t("skills.teach.adjust")}
                keep={`adjust:${at}`}
                onSubmit={(words) => {
                  const went = adjust(words);
                  sheet.back();
                  return went;
                }}
              />,
            )
          }
        />
      </SheetFoot>
    </>
  );
}

/** The steps while they are written again: the ones there were, giving way. */
function Rewritten({ body, said }: { body: string; said: string }) {
  const pulse = usePulse();
  return (
    <View style={styles.again}>
      <Note icon="pen" live>
        {said}
      </Note>
      <Animated.View style={pulse}>
        <MessageText body={body} muted />
      </Animated.View>
    </View>
  );
}

/** Who will know it, from everybody: the tray's next page where the strip would be long to go through. */
function DraftAgents({
  at,
  title,
  onPick,
}: {
  at: string;
  title: string;
  onPick: (agentId: string, on: boolean) => void;
}) {
  const dir = useDirectory();
  const writing = useWriting<Drafted>(at);
  const { who, personal } = writing?.at === "written" ? writing.result : { who: [], personal: false };
  return <AgentsTray title={title} agents={agentsToTeach(dir.agents, personal)} picked={who} onPick={onPick} />;
}

const styles = StyleSheet.create({
  parts: { gap: SPACE[3] },
  lacks: { gap: SPACE[2] },
  again: { gap: SPACE[3] },
});
