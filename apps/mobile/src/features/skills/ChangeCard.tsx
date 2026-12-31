import type { SkillChange, SkillDetail } from "@agenteschat/client";
import { useDecideSkillChange } from "@agenteschat/client";
import {
  type SkillReviewLine,
  skillChangeLine,
  skillChangeTitle,
  skillReaders,
  skillReview,
  skillTestLines,
} from "@agenteschat/client/lib/skill-changes";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { ActivityIndicator, StyleSheet, View } from "react-native";
import { Button, DecisionRow, GROUPED_ROW, GroupedList, GroupedRow, useToast } from "@/ui";
import { SCREEN_X, SPACE } from "@/ui/rhythm";
import { useFailed } from "../routines/hooks";
import { AgentFace, Face } from "../shared/Face";
import { useColors, useDirectory, useOrgId } from "../shared/hooks";
import { pickOne } from "../shared/PickerSheet";
import { successHaptic, Tile } from "../shared/parts";
import { agentOptions } from "../shared/pick-options";
import { useSkillNames } from "./useSkillNames";
import { useSkillSaved } from "./useSkillSaved";

/** Who made a change or a version: a person's face, an agent's, or the skill's link. */
export const ByFace = ({ by, size = GROUPED_ROW.lead }: { by: SkillChange["by"]; size?: number }) =>
  by ? <Face who={by} size={size} live={false} /> : <Tile icon="link" size={size} />;

/**
 * Over a skill's text, what the text below is when it isn't simply the skill as it is: whose change or which version,
 * and what is known of it.
 */
export function SkillCard({
  lead,
  title,
  line,
  children,
}: {
  lead: ReactNode;
  title: string;
  line: string;
  children?: ReactNode;
}) {
  return (
    <View style={styles.card} accessibilityLiveRegion="polite">
      <GroupedList>
        <GroupedRow leading={lead} label={title} labelLines={0} sub={line} subLines={0} />
        {children}
      </GroupedList>
    </View>
  );
}

const MARKS = { ok: "check", look: "alert", bad: "x" } as const;

/** One line of what was found: the evaluation's by its mark, an agent's by its face, at work while it reads. */
function ReviewRow({ line }: { line: SkillReviewLine }) {
  const c = useColors();
  const busy = line.tone === "busy";
  return (
    <GroupedRow
      {...(line.agentId
        ? { leading: <AgentFace agentId={line.agentId} size={GROUPED_ROW.lead} mode={busy ? "think" : "idle"} /> }
        : busy
          ? { logo: <ActivityIndicator size="small" color={c.muted} /> }
          : { icon: MARKS[line.tone as keyof typeof MARKS] })}
      label={line.title}
      labelLines={0}
      {...(line.text ? { sub: line.text, subLines: 0 } : {})}
    />
  );
}

/**
 * A change that isn't in a skill yet: who made it and what for, what its evaluation found and what the agents asked
 * say. What one does about it is at the page's foot (`ChangeFoot`). `others`: who else has one waiting, a press on each
 * showing it.
 */
export function ChangeCard({
  skill: s,
  change: c,
  others = [],
}: {
  skill: SkillDetail;
  change: SkillChange;
  others?: readonly { id: string; name: string; by: SkillChange["by"]; onPress: () => void }[];
}) {
  const { t, i18n } = useTranslation();
  const dir = useDirectory();
  const names = useSkillNames();
  const failed = useFailed();
  const ask = useDecideSkillChange(useOrgId());
  const [showTests, setShowTests] = useState(false);
  const tests = skillTestLines(t, c);
  const reading = c.opinions.some((o) => o.state === "reading");
  const readers = c.mayDecide && !reading ? skillReaders(dir.agents, s, c) : [];
  const uses = new Set(s.agentIds ?? []);
  const askOne = async () => {
    const agentId = await pickOne({
      title: t("skills.change.askOf"),
      options: agentOptions(readers, { roles: true }).map((o) =>
        uses.has(o.key) ? { ...o, sub: t("skills.change.uses") } : o,
      ),
    });
    if (agentId) await ask.mutateAsync({ type: "ask", changeId: c.id, agentId }).catch(failed);
  };
  return (
    <SkillCard
      lead={<ByFace by={c.by} />}
      title={skillChangeTitle(t, s, c, names)}
      line={skillChangeLine(t, i18n.language, c)}
    >
      {skillReview(t, c, names).map((line) => (
        <ReviewRow key={line.id} line={line} />
      ))}
      {tests.length > 0 ? (
        <GroupedRow
          icon="list"
          label={t(showTests ? "skills.change.testsHide" : "skills.change.tests")}
          onPress={() => setShowTests((v) => !v)}
        />
      ) : null}
      {showTests
        ? tests.map((test) => (
            <GroupedRow
              key={`test:${test.id}`}
              leading={<AgentFace agentId={test.agentId} size={GROUPED_ROW.lead} live={false} />}
              label={test.ask}
              labelLines={0}
              sub={test.why}
              subLines={0}
            />
          ))
        : null}
      {readers.length > 0 ? (
        <GroupedRow
          icon="agent"
          label={t(c.opinions.length > 0 ? "skills.change.askAnother" : "skills.change.ask")}
          disabled={ask.isPending}
          onPress={() => void askOne()}
        />
      ) : null}
      {others.map((x) => (
        <GroupedRow
          key={`other:${x.id}`}
          leading={<ByFace by={x.by} />}
          label={x.name}
          sub={t("skills.change.more")}
          chevron
          onPress={x.onPress}
        />
      ))}
    </SkillCard>
  );
}

/** Whether there is anything the reader does about a change. */
export const answersChange = (c: SkillChange) => c.mayDecide || c.mine;

/**
 * What is done about a change that waits, at its page's foot, at once and with the way back in what is said: let in or
 * refused by who decides, taken back or edited by its author. One the skill moved under only goes in edited.
 */
export function ChangeFoot({
  skill: s,
  change: c,
  onEdit,
  onReopened,
}: {
  skill: SkillDetail;
  change: SkillChange;
  /** Opens the editor on it, once its text came. */
  onEdit?: (() => void) | undefined;
  /** Refused or taken back, and brought back from what was said: it waits again. */
  onReopened?: (changeId: string) => void;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const failed = useFailed();
  const says = useSkillSaved();
  const decide = useDecideSkillChange(useOrgId());
  const doing = decide.isPending ? decide.variables?.type : null;
  const reopen = {
    label: t("skills.undo"),
    onPress: () => void decide.mutateAsync({ type: "reopen", changeId: c.id }).then(() => onReopened?.(c.id), failed),
  };
  const act = (type: "approve" | "refuse" | "withdraw") =>
    void decide.mutateAsync({ type, changeId: c.id, version: s.version }).then((done) => {
      successHaptic();
      if (type === "approve") says(s, done);
      else
        toast({
          title: t(type === "refuse" ? "skills.change.refused" : "skills.change.withdrawn"),
          icon: "info",
          action: reopen,
        });
    }, failed);
  const edit = (main: boolean) => (
    <Button
      variant={main ? "primary" : "secondary"}
      wide
      label={t("skills.edit")}
      disabled={!onEdit || decide.isPending}
      onPress={() => onEdit?.()}
    />
  );
  const key = (type: "approve" | "refuse" | "withdraw", main = false) => (
    <Button
      variant={main ? "primary" : "secondary"}
      wide
      label={t(`skills.change.${type}`)}
      loading={doing === type}
      disabled={decide.isPending && doing !== type}
      onPress={() => act(type)}
    />
  );
  if (c.mayDecide)
    return <DecisionRow main={c.hold === "outdated" ? edit(true) : key("approve", true)} other={key("refuse")} />;
  if (!c.mine) return null;
  if (c.status === "checking") return key("withdraw");
  return c.status === "returned" ? (
    <DecisionRow main={edit(true)} other={key("withdraw")} />
  ) : (
    <DecisionRow main={edit(false)} other={key("withdraw")} />
  );
}

const styles = StyleSheet.create({ card: { marginHorizontal: SCREEN_X, marginTop: SPACE[4] } });
