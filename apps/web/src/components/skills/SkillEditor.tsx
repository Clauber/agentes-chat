import type { SkillChange, SkillDetail, SkillText } from "@agenteschat/client";
import { useDecideSkillChange, useProposeSkillChange, useSaveSkillText } from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import { agentGrammar } from "@agenteschat/client/lib/grammar";
import { RIGHT_HAND_DEFAULT, rightHandOf } from "@agenteschat/client/lib/right-hand";
import { skillSavesText, skillTextChanged } from "@agenteschat/client/lib/skill-changes";
import { skillBodyToRead, skillChangedMeanwhile, skillTextOn } from "@agenteschat/client/lib/skills";
import {
  Alert,
  Button,
  Dialog,
  DialogFooter,
  Field,
  Icon,
  Input,
  Locked,
  modKey,
  PageHeader,
  Textarea,
} from "@agenteschat/ui";
import { useBlocker } from "@tanstack/react-router";
import { useDeferredValue, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { AgentAvatar } from "@/components/AgentAvatar";
import { useOrg } from "@/components/org-context";
import { MarkedProse } from "@/components/ProseDiff";
import { useDirectory } from "@/hooks/useDirectory";
import { skillTitle, useSkillNames } from "./common";
import { useSkillSecretGuard } from "./skill-secret-guard";

/** What saving did: the skill as it is now, or the change it became while that isn't live. */
export type SkillSaved = { skill: SkillDetail } | { change: SkillChange };

/** The same text, or null once either differs. */
const sameAs = (a: SkillText, b: SkillText | null) => b !== null && !skillTextChanged(a, b);

/**
 * A skill's text being changed: asked of the right hand in words, or typed beside how it reads, with what is new marked
 * as it will be for whoever reads the change. The line under the name says when it is worth: at once, once its
 * evaluation passes, or once someone approves.
 *
 * `from`: the change it starts on, the person's own to fix or one that waits for them, which saving then approves.
 */
export function SkillEditor({
  skill: s,
  from,
  onSaved,
  onClose,
}: {
  skill: SkillDetail;
  from?: { change: SkillChange; text: SkillText } | null;
  onSaved: (saved: SkillSaved) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const dir = useDirectory(org.id);
  const names = useSkillNames();
  const saveText = useSaveSkillText(org.id, s.id);
  const approve = useDecideSkillChange(org.id, { silent: true });
  const propose = useProposeSkillChange(org.id, s.id);
  const [draft, setDraft] = useState<SkillText>(() => from?.text ?? skillTextOn(s));
  /** The version it is saved on: the one that was read, until a save says the skill moved. */
  const [base, setBase] = useState(() => skillTextOn(s));
  const [moved, setMoved] = useState(false);
  const [ask, setAsk] = useState("");
  /** The right hand's last text and the words it was asked in, which the history keeps when it is saved as it came. */
  const [told, setTold] = useState<{ text: SkillText; words: string; same: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [askError, setAskError] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);
  const secrets = useSkillSecretGuard((out) =>
    setDraft((d) => ({ description: out(d.description), body: out(d.body) })),
  );
  const title = skillTitle(s);
  // Someone else may decide it meanwhile: saving still says so instead of turning into a change of the person's own.
  const [start] = useState(from ?? null);
  const approves = start?.change.mayDecide ? start.change : null;
  const saving = saveText.isPending || approve.isPending;
  const asking = propose.isPending;
  const dirty = skillTextChanged(draft, start?.text ?? base);
  const maySave = skillTextChanged(draft, base) && Boolean(draft.body.trim() && draft.description.trim());
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty && !saving;
  const blocker = useBlocker({
    shouldBlockFn: ({ current, next }) => dirtyRef.current && current.pathname !== next.pathname,
    enableBeforeUnload: () => dirtyRef.current,
    withResolver: true,
  });
  const shownBody = useDeferredValue(draft.body);
  const level = s.you?.level ?? "edit";
  const answers = s.you?.answers ?? true;
  const lodiAgent = rightHandOf(dir.agents);
  const lodi = lodiAgent?.name ?? RIGHT_HAND_DEFAULT.name;
  const says = skillSavesText(t, s, { level, answers }, names, approves);

  /** Refused: the text stays; when the skill moved meanwhile, on its new version, beside which it is marked. */
  const refused = (e: unknown) => {
    setError(errorText(t, e as Error));
    if (skillChangedMeanwhile(e)) setMoved(true);
  };
  // The skill was read again after a refusal: from here on it is the one the text is saved on.
  if (moved && s.version !== base.version) {
    setMoved(false);
    setBase(skillTextOn(s));
  }
  const save = () => {
    if (!maySave || saving || asking) return;
    const text = { description: draft.description.trim(), body: draft.body };
    const words = told && sameAs(draft, told.text) ? told.words : undefined;
    secrets.guard(
      `${text.description}\n${text.body}${words ? `\n${words}` : ""}`,
      () => {
        setError(null);
        if (approves)
          approve.mutate(
            { type: "approve", changeId: approves.id, version: base.version, text },
            { onSuccess: (change) => onSaved({ change: change as SkillChange }), onError: refused },
          );
        else
          saveText.mutate(
            { ...text, version: base.version, ...(words ? { words } : {}) },
            {
              onSuccess: (r) => onSaved(r.change ? { change: r.change } : { skill: r }),
              onError: refused,
            },
          );
      },
      { saved: `${s.description}\n${s.body}` },
    );
  };
  const saveRef = useRef(save);
  saveRef.current = save;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === "s") {
        e.preventDefault();
        saveRef.current();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);
  const askChange = () => {
    const words = ask.trim();
    if (!words || asking) return;
    setAskError(null);
    propose.mutate(
      { words, text: draft },
      {
        onSuccess: ({ description, body }) => {
          const text = { description, body };
          setAsk("");
          setTold({ text, words, same: sameAs(draft, text) });
          setDraft(text);
        },
        onError: (e) => setAskError(errorText(t, e as Error)),
      },
    );
  };
  const leave = () => (dirty ? setLeaving(true) : onClose());
  const grammar = agentGrammar(lodi);
  return (
    <>
      <div className="sk-one__top">
        <PageHeader
          title={title}
          meta={saving && !approves && !answers ? t("skills.change.mine.checking") : says}
          metaLive
          lead={<Button variant="ghost" iconOnly icon="chevronLeft" aria-label={t("common.back")} onClick={leave} />}
          actions={
            <>
              <Button variant="ghost" disabled={saving} onClick={onClose}>
                {t("edit.discard")}
              </Button>
              <Button
                variant="primary"
                kbd={[modKey(), "S"]}
                loading={saving}
                disabled={!maySave || saving || asking}
                onClick={save}
              >
                {t(answers || level === "edit" ? "common.save" : "skills.change.sendForApproval")}
              </Button>
            </>
          }
        />
      </div>
      {error && <Alert>{error}</Alert>}
      <Locked when={saving || asking}>
        <div className="sk-edit">
          <form
            className="sk-edit__ask"
            onSubmit={(e) => {
              e.preventDefault();
              askChange();
            }}
          >
            {lodiAgent ? (
              <AgentAvatar agentId={lodiAgent.id} name={lodi} size="md" state={asking ? "thinking" : undefined} />
            ) : (
              <Icon name="bulb" size={20} />
            )}
            <Input
              aria-label={t("skills.one.askInEditor", grammar)}
              value={ask}
              onChange={(e) => setAsk(e.target.value)}
              placeholder={t("skills.one.askHint", grammar)}
            />
            <Button type="submit" disabled={!ask.trim() || asking} loading={asking}>
              {t("skills.one.askSend")}
            </Button>
          </form>
          {askError ? (
            <Alert>{askError}</Alert>
          ) : (
            told &&
            sameAs(draft, told.text) && (
              <p className="sk-edit__told small muted" role="status">
                {told.same ? t("skills.one.proposalSame") : t("skills.one.askDone", grammar)}
              </p>
            )
          )}
          <Field label={t("skills.description")} id="sk-edit-desc">
            <Input
              value={draft.description}
              onChange={(e) => setDraft((d) => ({ ...d, description: e.target.value }))}
            />
          </Field>
          <div className="sk-edit__panes">
            <Field
              label={t("skills.one.text")}
              id="sk-edit-body"
              {...(s.source === "url" && s.sourceUrl
                ? { hint: { name: t("common.about", { label: t("skills.one.text") }), text: t("skills.editLinkNote") } }
                : {})}
            >
              <Textarea
                className="sk-edit__text"
                spellCheck={false}
                value={draft.body}
                onChange={(e) => setDraft((d) => ({ ...d, body: e.target.value }))}
              />
            </Field>
            <Field label={t("skills.one.result")} id="sk-edit-preview" group>
              <section className="sk-edit__page sk-one__body" aria-labelledby="sk-edit-preview-label">
                <MarkedProse
                  before={skillBodyToRead(base.body, title)}
                  after={skillBodyToRead(shownBody, title)}
                  label={t("skills.change.marked")}
                />
              </section>
            </Field>
          </div>
        </div>
      </Locked>
      {secrets.dialog}
      <Dialog
        open={leaving || blocker.status === "blocked"}
        onOpenChange={(o) => {
          if (o) return;
          setLeaving(false);
          blocker.reset?.();
        }}
        title={t("edit.unsaved")}
        closeLabel={t("common.close")}
        size="sm"
      >
        <DialogFooter>
          <Button
            onClick={() => {
              setLeaving(false);
              blocker.reset?.();
            }}
          >
            {t("edit.keepEditing")}
          </Button>
          <Button variant="danger" onClick={() => (leaving ? onClose() : blocker.proceed?.())}>
            {t("edit.discard")}
          </Button>
        </DialogFooter>
      </Dialog>
    </>
  );
}
