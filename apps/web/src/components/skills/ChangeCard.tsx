import type { SkillChange, SkillDetail } from "@agenteschat/client";
import { useDecideSkillChange, useSkillAction } from "@agenteschat/client";
import {
  type SkillReviewLine,
  skillChangeLine,
  skillChangeTitle,
  skillReaders,
  skillReview,
  skillTestLines,
} from "@agenteschat/client/lib/skill-changes";
import { BusyRow, Button, Icon, Menu, MenuItem, Spinner } from "@agenteschat/ui";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { AgentAvatar } from "@/components/AgentAvatar";
import { useOrg } from "@/components/org-context";
import { useDirectory } from "@/hooks/useDirectory";
import { useToast } from "@/lib/toast";
import { ByFace, skillTitle, useSkillNames } from "./common";

/**
 * Over a skill's text, what the text below is when it isn't simply the skill as it is: whose change or which version,
 * and what to do about it.
 */
export function SkillStrip({
  lead,
  title,
  line,
  actions,
  reveal,
  children,
}: {
  lead: ReactNode;
  title: string;
  line: ReactNode;
  actions?: ReactNode;
  /** What was just chosen from a list that may be far under it (on a phone, below the whole text): it comes into view. */
  reveal?: string;
  children?: ReactNode;
}) {
  const box = useRef<HTMLElement>(null);
  useEffect(() => {
    if (reveal) box.current?.scrollIntoView?.({ block: "nearest" });
  }, [reveal]);
  return (
    <section ref={box} className="sk-card" aria-label={title}>
      <div className="sk-card__top">
        <span className="sk-card__lead">{lead}</span>
        <div className="sk-card__line ac-actline">
          <span className="sk-card__text">
            <b>{title}</b>
            {line && <span>{line}</span>}
          </span>
          {actions && (
            <span className="sk-card__acts">
              <BusyRow>{actions}</BusyRow>
            </span>
          )}
        </div>
      </div>
      {children}
    </section>
  );
}

const MARKS = { ok: "check", look: "alert", bad: "close" } as const;

function ReviewLine({ line, name }: { line: SkillReviewLine; name: string }) {
  return (
    <li>
      {line.agentId ? (
        <AgentAvatar
          agentId={line.agentId}
          name={name}
          size="sm"
          state={line.tone === "busy" ? "thinking" : undefined}
        />
      ) : (
        <span className="sk-review__mark" data-tone={line.tone}>
          {line.tone === "busy" ? <Spinner size={16} /> : <Icon name={MARKS[line.tone]} size={16} />}
        </span>
      )}
      <span className="sk-review__text">
        <b>{line.title}</b>
        {line.text && <span>{line.text}</span>}
      </span>
    </li>
  );
}

/**
 * A change that isn't in a skill yet: who made it and what for, what its evaluation found, what the agents asked say,
 * and the decision, which acts at once with Undo. Its author sees where it stands and may take it back or edit it.
 */
export function ChangeCard({
  skill: s,
  change: c,
  onEdit,
  children,
}: {
  skill: Pick<SkillDetail, "id" | "name" | "title" | "version" | "agentIds" | "responsibleUserId" | "access">;
  change: SkillChange;
  /** Opens the editor on it: the author fixing it, or who decides changing it before it goes in. */
  onEdit?: () => void;
  /** At its foot: the other changes that wait. */
  children?: ReactNode;
}) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const dir = useDirectory(org.id);
  const names = useSkillNames();
  const toast = useToast();
  const decide = useDecideSkillChange(org.id);
  const action = useSkillAction(org.id);
  const [showTests, setShowTests] = useState(false);
  const title = skillChangeTitle(t, s, c, names);
  const lines = skillReview(t, c, names);
  const tests = skillTestLines(t, c);
  const readers = c.mayDecide ? skillReaders(dir.agents, s, c) : [];
  const reading = c.opinions.some((o) => o.state === "reading");
  const uses = new Set(s.agentIds ?? []);
  const doing = decide.isPending ? decide.variables?.type : null;
  const undo = (run: () => void) => ({ label: t("skills.undo"), run });
  const reopen = undo(() => decide.mutate({ type: "reopen", changeId: c.id }));
  // Its card goes with it, so what was done is said from the answer, not from the card.
  const act = (type: "approve" | "refuse" | "withdraw", said: (done: SkillChange) => void) =>
    void decide.mutateAsync({ type, changeId: c.id, version: s.version }).then(
      (done) => said(done as SkillChange),
      () => {},
    );
  const approve = () =>
    act("approve", (done) =>
      toast.show(
        t("skills.change.approved", { name: skillTitle(s), version: done.appliedVersion ?? "" }),
        "success",
        undo(() => action.mutate({ type: "undoUpdate", id: s.id })),
      ),
    );
  const refuse = () => act("refuse", () => toast.show(t("skills.change.refused"), "info", reopen));
  const withdraw = () => act("withdraw", () => toast.show(t("skills.change.withdrawn"), "info", reopen));
  const editButton = (primary: boolean) =>
    onEdit && (
      <Button variant={primary ? "primary" : "default"} onClick={onEdit}>
        {t("skills.edit")}
      </Button>
    );
  // It and the skill changed the same lines: only an edited text goes in.
  const stuck = c.hold === "outdated";
  const actions = c.mayDecide ? (
    <>
      <Button loading={doing === "refuse"} onClick={refuse}>
        {t("skills.change.refuse")}
      </Button>
      {stuck ? (
        editButton(true)
      ) : (
        <Button variant="primary" loading={doing === "approve"} onClick={approve}>
          {t("skills.change.approve")}
        </Button>
      )}
    </>
  ) : c.mine ? (
    <>
      <Button loading={doing === "withdraw"} onClick={withdraw}>
        {t("skills.change.withdraw")}
      </Button>
      {c.status !== "checking" && editButton(c.status === "returned")}
    </>
  ) : undefined;
  return (
    <SkillStrip
      lead={<ByFace by={c.by} size="md" />}
      title={title}
      line={skillChangeLine(t, i18n.language, c)}
      actions={actions}
    >
      <ul className="sk-review" aria-live="polite">
        {lines.map((l) => (
          <ReviewLine key={l.id} line={l} name={l.agentId ? names.agent(l.agentId) : ""} />
        ))}
        {(tests.length > 0 || (readers.length > 0 && !reading)) && (
          <li className="sk-review__acts">
            <span className="ac-acts">
              {tests.length > 0 && (
                <Button variant="link" aria-expanded={showTests} onClick={() => setShowTests((v) => !v)}>
                  {t(showTests ? "skills.change.testsHide" : "skills.change.tests")}
                </Button>
              )}
              {readers.length > 0 && !reading && (
                <Menu
                  label={t("skills.change.askOf")}
                  trigger={
                    <Button variant="link" disabled={decide.isPending}>
                      {t(c.opinions.length > 0 ? "skills.change.askAnother" : "skills.change.ask")}
                    </Button>
                  }
                >
                  {readers.map((a) => (
                    <MenuItem
                      key={a.id}
                      leading={<AgentAvatar agentId={a.id} name={a.name} size="sm" />}
                      description={uses.has(a.id) ? t("skills.change.uses") : a.role}
                      onSelect={() => decide.mutate({ type: "ask", changeId: c.id, agentId: a.id })}
                    >
                      {a.name}
                    </MenuItem>
                  ))}
                </Menu>
              )}
            </span>
          </li>
        )}
      </ul>
      {showTests && tests.length > 0 && (
        <ul className="sk-review sk-review--tests">
          {tests.map((test) => (
            <li key={test.id}>
              <AgentAvatar agentId={test.agentId} name={names.agent(test.agentId)} size="sm" />
              <span className="sk-review__text">
                <b>{test.ask}</b>
                <span>{test.why}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
      {children}
    </SkillStrip>
  );
}

/** The others that wait, by who made each: a press shows that one. */
export function OtherChanges({
  label,
  items,
}: {
  label: string;
  items: { id: string; name: string; face: ReactNode; onSelect: () => void }[];
}) {
  if (items.length === 0) return null;
  return (
    <div className="sk-card__others">
      <span className="muted">{label}</span>
      {items.map((x) => (
        <Button key={x.id} variant="bare" className="sk-card__other" onClick={x.onSelect}>
          {x.face}
          <span>{x.name}</span>
        </Button>
      ))}
    </div>
  );
}
