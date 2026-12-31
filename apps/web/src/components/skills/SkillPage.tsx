import type { SkillChangeDetail, SkillDetail, SkillSourceUpdate } from "@agenteschat/client";
import {
  useApi,
  useDecideSkillChange,
  useSkill,
  useSkillAction,
  useSkillChange,
  useSkillVersion,
} from "@agenteschat/client";
import { isGone } from "@agenteschat/client/lib/errors";
import { relativeTime, upperFirst } from "@agenteschat/client/lib/format";
import { can } from "@agenteschat/client/lib/permissions";
import {
  mayUndoVersion,
  openSkillChanges,
  skillVersionLine,
  skillVersionRows,
  skillVersionText,
  skillViewer,
} from "@agenteschat/client/lib/skill-changes";
import {
  changedByText,
  changesSinceLink,
  SKILL_UPDATE_TOAST,
  type SkillPendingView,
  skillBodyToRead,
  skillPendingViews,
  skillRefusalText,
  skillRemovalText,
  skillUpdateErrorText,
  skillUpdateWords,
} from "@agenteschat/client/lib/skills";
import {
  Alert,
  Button,
  Dialog,
  DialogBody,
  DialogFooter,
  EmptyState,
  Field,
  Icon,
  Input,
  MenuCheckboxItem,
  MenuItem,
  MenuSeparator,
  MoreMenu,
  PageHeader,
  Segmented,
} from "@agenteschat/ui";
import { Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ErrorState, LoadingLine } from "@/components/Loading";
import { useOrg } from "@/components/org-context";
import { useDirectory } from "@/hooks/useDirectory";
import { Markdown } from "@/lib/markdown";
import { usePageTitle } from "@/lib/page-title";
import { useToast } from "@/lib/toast";
import { ChangeCard, OtherChanges, SkillStrip } from "./ChangeCard";
import { ByFace, skillLine, skillTitle, useSkillNames } from "./common";
import { SkillAccessDialog } from "./SkillAccessDialog";
import { SkillAgentsDialog } from "./SkillAgentsDialog";
import { SkillAccessList, SkillAgents, SkillVersions } from "./SkillAside";
import { SkillEditor, type SkillSaved } from "./SkillEditor";
import { SkillMarked } from "./SkillMarked";
import "./skills.css";

/** How many files its "Also uses" names before "and N more". */
const FILES_NAMED = 4;
/** An update from its link, among the changes that wait. */
const LINK = "link";

/** When to use it, two lines at most; "See more" opens all it says of that, in its own words (its description). */
function SkillAbout({ s, title }: { s: SkillDetail; title: string }) {
  const { t } = useTranslation();
  const line = skillLine(s);
  const ref = useRef<HTMLSpanElement>(null);
  const [cut, setCut] = useState(false);
  const [open, setOpen] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    // Measured again when the line changes (a new version's).
    if (!el || !line) return;
    const check = () => setCut(el.scrollHeight > el.clientHeight + 1);
    check();
    if (typeof ResizeObserver === "undefined") return;
    const watch = new ResizeObserver(check);
    watch.observe(el);
    return () => watch.disconnect();
  }, [line]);
  const plain = (text: string) => text.replace(/\s+/g, " ").replace(/\.$/, "").trim();
  const more = Boolean(line) && (cut || plain(s.description) !== plain(line));
  return (
    <>
      <span className="sk-one__lines">
        <span ref={ref} className="sk-one__line">
          {line}
        </span>
        {more && (
          <Button variant="link" onClick={() => setOpen(true)}>
            {t("skills.one.readMore")}
          </Button>
        )}
      </span>
      <Dialog open={open} onOpenChange={setOpen} title={title} closeLabel={t("common.close")}>
        <DialogBody>
          <p className="sk-one__about">{s.description}</p>
        </DialogBody>
      </Dialog>
    </>
  );
}

/**
 * A skill's page: one text, and beside it three lists, the agents that know it, who has access and its versions. What
 * waits to change it, or the version chosen, stands over the text with what to do about it, and is marked in the text
 * itself. Editing takes the page (`SkillEditor`).
 *
 * `teach`: it was just installed, so a team one no agent knows asks which do. `change`: the change to open on, from a
 * notice. `edit`: opens on the editor.
 */
export function SkillPage({
  id,
  teach = false,
  change,
  edit = false,
}: {
  id: string;
  teach?: boolean;
  change?: string;
  edit?: boolean;
}) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const skill = useSkill(org.id, id);
  const s = skill.data;
  usePageTitle([s?.name, t("skills.title")]);
  if (s) return <Skill s={s} teach={teach} change={change} edit={edit} refetch={() => skill.refetch()} />;
  return (
    <div className="page page--full sk-one">
      <Link to="/org/$orgId/skills" params={{ orgId: org.id }} className="ac-back">
        <Icon name="chevronLeft" />
        {t("skills.title")}
      </Link>
      {/* Removed, or not theirs to see, says so; any other failure (offline, the server) offers to try again. */}
      {skill.isError && isGone(skill.error) ? (
        <EmptyState size="page" title={t("skills.one.goneTitle")}>
          {t("skills.one.gone")}
        </EmptyState>
      ) : skill.isError ? (
        <ErrorState error={skill.error} onRetry={() => void skill.refetch()} />
      ) : (
        <LoadingLine width={260} />
      )}
    </div>
  );
}

function Skill({
  s,
  teach,
  change,
  edit,
  refetch,
}: {
  s: SkillDetail;
  teach: boolean;
  change?: string;
  edit: boolean;
  refetch: () => Promise<unknown>;
}) {
  const { t, i18n } = useTranslation();
  const { org, me } = useOrg();
  const navigate = useNavigate();
  const toast = useToast();
  const api = useApi();
  const dir = useDirectory(org.id);
  const names = useSkillNames();
  const action = useSkillAction(org.id);
  const refresh = useSkillAction(org.id, { silent: true });
  const restore = useDecideSkillChange(org.id);
  const title = skillTitle(s);
  const admin = can(org, "manage_agents");
  const you = skillViewer(s, me.user.id, admin);
  const mayChange = you.level !== "use";
  const [dialog, setDialog] = useState<"agents" | "access" | "remove" | null>(null);
  const [naming, setNaming] = useState<string | null>(null);
  const [editing, setEditing] = useState(edit && mayChange);
  /** The version read in place of the text; and which of the changes that wait, when there are several. */
  const [versionId, setVersionId] = useState<string | null>(null);
  const [picked, setPicked] = useState(change ?? null);
  const [view, setView] = useState<SkillPendingView["id"] | null>(null);

  const nobodyKnows = !s.ownerUserId && !s.agentIds?.length && admin && dir.agents.length > 0;
  useEffect(() => {
    if (!(teach || edit) || dir.loading) return;
    if (teach && nobodyKnows) setDialog("agents");
    // Asked once: a reload or Back doesn't ask again.
    void navigate({
      to: "/org/$orgId/skills/$skillId",
      params: { orgId: org.id, skillId: s.id },
      search: change ? { change } : {},
      replace: true,
    });
  }, [teach, edit, change, dir.loading, nobodyKnows, navigate, org.id, s.id]);
  // Another notice of the same skill, with its page already open.
  const [asked, setAsked] = useState(change);
  if (change !== asked) {
    setAsked(change);
    if (change) {
      setPicked(change);
      setVersionId(null);
      setEditing(false);
    }
  }

  const undo = () =>
    action.mutate(
      { type: "undoUpdate", id: s.id },
      { onSuccess: () => toast.show(t("skills.one.undone", { name: title })) },
    );
  const undoing = { label: t("skills.undo"), run: undo };

  const open = openSkillChanges(s);
  const update = skillUpdateWords(t, i18n.language, s);
  const linkWaits = you.answers && update.waiting !== null;
  const waits = [...open.waiting.map((c) => c.id), ...(open.mine ? [open.mine.id] : []), ...(linkWaits ? [LINK] : [])];
  const current = picked && waits.includes(picked) ? picked : (waits[0] ?? null);
  const listed = s.open?.find((c) => c.id === current) ?? null;
  const read = useSkillChange(org.id, listed?.id ?? null);
  const shown: SkillChangeDetail | null = read.data && read.data.id === listed?.id ? read.data : null;

  // A change of one's own being evaluated: how it ends is said here, where its author waits for it.
  const checking = open.mine?.status === "checking" ? open.mine.id : null;
  const [follow, setFollow] = useState<string | null>(null);
  const [told, setTold] = useState<string | null>(null);
  if (checking && checking !== follow && checking !== told) setFollow(checking);
  const followed = useSkillChange(org.id, follow).data;
  useEffect(() => {
    if (!follow || followed?.id !== follow || followed.status === "checking") return;
    setFollow(null);
    setTold(follow);
    void refetch();
    if (followed.status === "applied")
      toast.show(t("skills.change.live", { name: title, version: followed.appliedVersion ?? "" }), "success", {
        label: t("skills.undo"),
        run: undo,
      });
  });

  const versions = skillVersionRows(t, i18n.language, s, names);
  const version = versions.find((r) => r.id === versionId) ?? null;
  const kept = useSkillVersion(org.id, s.id, version?.version ?? null);
  const versionText = version && skillVersionText(s, version.event, kept.data);

  const done = (saved: SkillSaved) => {
    setEditing(false);
    if ("change" in saved && saved.change.status !== "applied") return setPicked(saved.change.id);
    toast.show(
      t("skills.change.approved", {
        name: title,
        version: "skill" in saved ? saved.skill.version : (saved.change.appliedVersion ?? ""),
      }),
      "success",
      undoing,
    );
  };
  // A change that waits is what gets edited while its card shows; its text comes with it.
  const from = listed && (listed.mine ? listed.status !== "checking" : listed.mayDecide) ? shown : null;
  const reads = Boolean(listed) && !shown && !read.isError;
  if (editing && !reads)
    return (
      <div className="page page--full sk-one">
        <SkillEditor
          skill={s}
          from={from && { change: from, text: from.after }}
          onSaved={done}
          onClose={() => setEditing(false)}
        />
      </div>
    );

  const updateFromLink = () =>
    refresh.mutate(
      { type: "updateFromSource", id: s.id },
      {
        onSuccess: (r) => toast.show(t(SKILL_UPDATE_TOAST[(r as SkillSourceUpdate).status], { name: title })),
        onError: (e) => toast.show(skillRefusalText(t, e, can(org, "manage_connectors")), "error"),
      },
    );
  const reopen = () => action.mutate({ type: "reopenUpdate", id: s.id });
  const choose = (apply: boolean) =>
    void action.mutateAsync({ type: apply ? "approveUpdate" : "dismissUpdate", id: s.id }).then(
      (r) => {
        if (apply && (r as SkillSourceUpdate).status === "waiting")
          return toast.show(t("skills.pending.changedAgain", { name: title }), "info");
        toast.show(
          t((apply ? update.waiting?.applied : update.waiting?.kept) ?? "skills.pending.applied", { name: title }),
          "success",
          apply ? undoing : { label: t("skills.undo"), run: reopen },
        );
      },
      () => {},
    );
  const bringBack = (n: number) =>
    void restore.mutateAsync({ type: "restore", id: s.id, version: n }).then(
      (r) => {
        const change = "change" in r ? r.change : null;
        setVersionId(null);
        if (change) return setPicked(change.id);
        toast.show(t("skills.versions.used", { name: title, version: n }), "success", undoing);
      },
      () => {},
    );

  const fromLink = s.source === "url" && Boolean(s.sourceUrl);
  const files = s.files.filter((f) => f.status !== "ignored" && (you.manages || f.status === "stored"));
  const views = skillPendingViews(s);
  const linkView = views.find((v) => v.id === view) ?? views[0];
  const others = waits
    .filter((x) => x !== current)
    .map((x) => {
      const c = s.open?.find((o) => o.id === x);
      const by = c?.by ?? null;
      return {
        id: x,
        name: by ? (by.type === "agent" ? names.agent(by.id) : names.person(by.id)) : t("skills.diff.fromLink"),
        face: <ByFace by={by} size="sm" />,
        onSelect: () => setPicked(x),
      };
    });
  const more = <OtherChanges label={t("skills.change.more")} items={others} />;

  const card =
    version && versionText ? (
      <SkillStrip
        reveal={version.event.id}
        lead={<ByFace by={version.event.by} size="md" />}
        title={version.current ? t("skills.versions.nameCurrent", { version: version.version }) : version.name}
        line={
          version.version
            ? skillVersionLine(t, i18n.language, version.event, names)
            : upperFirst(relativeTime(t, i18n.language, version.event.at))
        }
        actions={
          <>
            <Button variant="ghost" onClick={() => setVersionId(null)}>
              {t("common.close")}
            </Button>
            {mayUndoVersion(version.event, you, me.user.id) && (
              <Button
                onClick={() => {
                  setVersionId(null);
                  undo();
                }}
              >
                {t("skills.undo")}
              </Button>
            )}
            {version.event.restorable && mayChange && version.version !== null && (
              <Button
                variant="primary"
                loading={restore.isPending}
                onClick={() => version.version !== null && bringBack(version.version)}
              >
                {t(you.level === "edit" ? "skills.versions.use" : "skills.versions.request")}
              </Button>
            )}
          </>
        }
      />
    ) : listed ? (
      <ChangeCard key={listed.id} skill={s} change={shown ?? listed} onEdit={from ? () => setEditing(true) : undefined}>
        {more}
      </ChangeCard>
    ) : linkWaits && update.waiting ? (
      <SkillStrip
        lead={<ByFace by={null} size="md" />}
        title={update.waiting.title}
        line={[changedByText(t, i18n.language, changesSinceLink(s), names.agent), update.waiting.lead]
          .filter(Boolean)
          .join(". ")}
        actions={
          <>
            <Button
              loading={action.isPending && action.variables?.type === "dismissUpdate"}
              onClick={() => choose(false)}
            >
              {update.waiting.keep}
            </Button>
            <Button
              variant="primary"
              loading={action.isPending && action.variables?.type === "approveUpdate"}
              onClick={() => choose(true)}
            >
              {update.waiting.apply}
            </Button>
          </>
        }
      >
        {views.length > 1 && linkView && (
          <div className="sk-card__views">
            <Segmented
              size="sm"
              label={t("skills.diff.label")}
              value={linkView.id}
              onValueChange={setView}
              options={views.map((v) => ({ value: v.id, label: t(`skills.diff.${v.id}`) }))}
            />
          </div>
        )}
        {more}
      </SkillStrip>
    ) : null;

  const text = versionText ? (
    <SkillMarked {...versionText} title={title} />
  ) : shown ? (
    <SkillMarked before={shown.before} after={shown.after} files={shown.files} title={title} />
  ) : !listed && linkWaits && linkView && s.pending ? (
    <SkillMarked
      before={linkView.before}
      after={linkView.after}
      files={s.pending.files.map((f) => ({ ...f, runs: true }))}
      title={title}
    />
  ) : (
    <div className="sk-one__body">
      <Markdown source={skillBodyToRead(s.body, title)} />
    </div>
  );

  return (
    <div className="page page--full sk-one">
      <div className="sk-one__top">
        <PageHeader
          title={title}
          meta={<SkillAbout s={s} title={title} />}
          lead={
            <Button asChild variant="ghost" iconOnly aria-label={t("skills.title")}>
              <Link to="/org/$orgId/skills" params={{ orgId: org.id }}>
                <Icon name="chevronLeft" />
              </Link>
            </Button>
          }
          actions={
            <>
              {/* One change of one's own at a time: with one open, its card is where it is edited. */}
              {mayChange && !version && !open.mine && (
                <Button loading={editing && reads} onClick={() => setEditing(true)}>
                  {t("skills.edit")}
                </Button>
              )}
              <MoreMenu label={t("agent.moreActions")} plain>
                {you.level === "edit" && (
                  <MenuItem icon="edit" onSelect={() => setNaming(title)}>
                    {t("skills.one.rename")}
                  </MenuItem>
                )}
                {you.manages && fromLink && (
                  <MenuItem icon="refresh" onSelect={updateFromLink}>
                    {t("skills.refresh")}
                  </MenuItem>
                )}
                {you.answers && fromLink && (
                  <MenuCheckboxItem
                    icon="clock"
                    checked={s.autoUpdate ?? false}
                    onCheckedChange={(on) => action.mutate({ type: "update", id: s.id, patch: { autoUpdate: on } })}
                  >
                    {t("skills.autoUpdate")}
                  </MenuCheckboxItem>
                )}
                {api.skills.zipUrl && (
                  <MenuItem
                    icon="download"
                    onSelect={() => window.location.assign(api.skills.zipUrl?.(org.id, s.id) ?? "")}
                  >
                    {t("skills.one.download")}
                  </MenuItem>
                )}
                {(you.deletes ?? you.manages) && (
                  <>
                    <MenuSeparator />
                    <MenuItem icon="trash" danger onSelect={() => setDialog("remove")}>
                      {t("skills.remove")}
                    </MenuItem>
                  </>
                )}
              </MoreMenu>
            </>
          }
        />
      </div>
      {you.answers && update.kept && (
        <p className="small muted sk-quiet">
          <span>{update.kept}</span>{" "}
          <Button variant="link" onClick={reopen}>
            {t("skills.undo")}
          </Button>
        </p>
      )}
      {you.manages && s.updateError && <Alert>{skillUpdateErrorText(t, s.updateError)}</Alert>}
      <div className="sk-one__grid">
        <div className="sk-one__doc">
          {card}
          {text}
          {!version && files.length > 0 && (
            <p className="sk-files">
              <span className="muted">{t("skills.one.alsoUses")}</span>
              {files.slice(0, FILES_NAMED).map((f) => (
                <span key={f.path} className="sk-files__one ac-iconline">
                  <Icon
                    name={f.status === "script" ? "code" : f.mime.startsWith("image/") ? "image" : "file"}
                    size={14}
                  />
                  <span>{f.path}</span>
                </span>
              ))}
              {files.length > FILES_NAMED && (
                <span className="muted">{t("skills.moreFiles", { count: files.length - FILES_NAMED })}</span>
              )}
            </p>
          )}
        </div>
        <aside className="sk-one__side">
          <SkillAgents s={s} onOpen={admin || s.ownerUserId === me.user.id ? () => setDialog("agents") : undefined} />
          <SkillAccessList s={s} onOpen={s.access && !s.ownerUserId ? () => setDialog("access") : undefined} />
          <SkillVersions rows={versions} chosen={versionId} onChoose={setVersionId} />
        </aside>
      </div>

      {dialog === "agents" && (
        <SkillAgentsDialog skill={s} newAgents={you.manages && !s.ownerUserId} onClose={() => setDialog(null)} />
      )}
      {dialog === "access" && <SkillAccessDialog skill={s} readOnly={!you.manages} onClose={() => setDialog(null)} />}
      {naming !== null && (
        <Dialog
          open
          onOpenChange={(o) => !o && setNaming(null)}
          title={t("skills.one.rename")}
          closeLabel={t("common.close")}
          size="sm"
        >
          <form
            style={{ display: "contents" }}
            onSubmit={(e) => {
              e.preventDefault();
              action.mutate(
                { type: "update", id: s.id, patch: { title: naming.trim() } },
                { onSuccess: () => setNaming(null) },
              );
            }}
          >
            <DialogBody>
              <Field label={t("skills.one.name")} id="sk-rename" example={t("skills.one.nameHelp", { name: s.name })}>
                <Input value={naming} onChange={(e) => setNaming(e.target.value)} maxLength={60} />
              </Field>
            </DialogBody>
            <DialogFooter>
              <Button type="button" onClick={() => setNaming(null)}>
                {t("common.cancel")}
              </Button>
              <Button type="submit" variant="primary" loading={action.isPending}>
                {t("common.save")}
              </Button>
            </DialogFooter>
          </form>
        </Dialog>
      )}
      <Dialog
        open={dialog === "remove"}
        onOpenChange={(o) => !o && setDialog(null)}
        title={t("skills.removeTitle", { name: title })}
        description={skillRemovalText(
          t,
          (s.agentIds ?? []).map((a) => ({ name: names.agent(a) })),
        )}
        closeLabel={t("common.close")}
        size="sm"
      >
        <DialogFooter>
          <Button onClick={() => setDialog(null)}>{t("common.cancel")}</Button>
          <Button
            variant="danger"
            disabled={action.isPending}
            loading={action.isPending && action.variables?.type === "remove"}
            onClick={() =>
              action.mutate(
                { type: "remove", id: s.id },
                {
                  onSuccess: () => {
                    toast.show(t("skills.removed", { name: title }), "info", {
                      label: t("skills.undo"),
                      run: () => action.mutate({ type: "restore", id: s.id }),
                    });
                    void navigate({ to: "/org/$orgId/skills", params: { orgId: org.id } });
                  },
                },
              )
            }
          >
            {t("skills.remove")}
          </Button>
        </DialogFooter>
      </Dialog>
    </div>
  );
}
