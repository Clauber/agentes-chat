import {
  useRoles,
  useSetWikiFolderAudience,
  useWikiAction,
  useWikiFolderAudience,
  useWikiPage,
  type WikiFolderAudience,
} from "@agenteschat/client";
import { isEveryone, sortRoles } from "@agenteschat/client/lib/roles";
import {
  OPEN_WIKI_ACCESS,
  sameWikiAccess,
  type WikiAccess,
  type WikiAccessDraft,
  type WikiLevel,
  wikiAccessDraft,
  wikiAccessLimited,
  wikiAccessOf,
  wikiBaseLevels,
  wikiRowCap,
} from "@agenteschat/client/lib/wiki";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { View } from "react-native";
import {
  Button,
  GROUPED_ROW,
  GroupedFooter,
  GroupedList,
  GroupedRow,
  Locked,
  RoleMark,
  SHEET_X,
  SheetFoot,
  SheetTitle,
  SkeletonList,
  useSheetWay,
  useToast,
} from "@/ui";
import { useFailed } from "../routines/hooks";
import { Gap, useUnsavedGuard } from "../settings/parts";
import { AccessList, type AccessListRow } from "../shared/AccessList";
import { Face } from "../shared/Face";
import { LoadFailed } from "../shared/FirstUse";
import { useHoldWhileBusy } from "../shared/hold-screen";
import { useDirectory, useOrgId } from "../shared/hooks";
import { successHaptic } from "../shared/parts";
import { pathSaid } from "./logic";

/**
 * "Access" to a wiki page, a folder or the whole wiki (`folder` ""), in a tray (ADR 0023 addenda, 0339): the web's
 * dialog on the shared `AccessList`, a level for everyone and one per role, person and agent. Administrators always read
 * and edit. Inside a limited folder it can only be narrower. `over`: a folder's, opened from the access of a page in it,
 * which it goes back to once saved.
 */
export function WikiAccessTray({ slug, folder, over = false }: { slug?: string; folder?: string; over?: boolean }) {
  const orgId = useOrgId();
  const page = useWikiPage(orgId, slug ?? null);
  // "" is the wiki's root: every page and folder.
  const info = useWikiFolderAudience(orgId, folder ?? "", folder !== undefined);
  const p = slug ? page.data : undefined;
  if (folder !== undefined) {
    if (!info.data) return <Waiting folder={folder} error={info.error} retry={() => void info.refetch()} />;
    const { own, above } = info.data;
    return <Form key={folder} folder={folder} over={over} initial={own ?? above ?? OPEN_WIKI_ACCESS} above={above} />;
  }
  if (!p) return <Waiting error={page.error} retry={() => void page.refetch()} />;
  return (
    <Form
      key={p.id}
      slug={p.slug}
      inFolder={p.folder}
      initial={{
        audience: p.audience ?? null,
        agentIds: p.agentIds ?? null,
        editors: p.editors ?? null,
        agentEditorIds: p.agentEditorIds ?? null,
      }}
      above={p.folderAudience ?? null}
    />
  );
}

/** What the access is to. A folder's says how far it reaches, behind its ⓘ: a page's is that page alone. */
function Head({ folder }: { folder?: string | undefined }) {
  const { t } = useTranslation();
  if (folder === undefined) return <SheetTitle title={t("wiki.audience")} />;
  return folder ? (
    <SheetTitle title={t("wiki.audience")} subtitle={pathSaid(folder)} hint={t("wiki.audienceFolderText")} />
  ) : (
    <SheetTitle title={t("wiki.audienceRootTitle")} hint={t("wiki.audienceRootText")} />
  );
}

/** While what it edits loads: its rows' shape, or what went wrong and the way to ask again. */
function Waiting({ folder, error, retry }: { folder?: string; error: unknown; retry: () => void }) {
  return (
    <>
      <Head folder={folder} />
      {error ? (
        <LoadFailed error={error} onRetry={retry} />
      ) : (
        <View style={{ marginHorizontal: -SHEET_X }}>
          <SkeletonList rows={4} />
        </View>
      )}
    </>
  );
}

/** The levels a row walks through: edits or not beside "everyone can view", or each one it may reach. */
const rowLevels = (base: WikiLevel, cap: WikiLevel): WikiLevel[] =>
  base === "view" ? ["view", "edit"] : cap === "edit" ? ["none", "view", "edit"] : ["none", "view"];

function Form({
  slug,
  folder,
  over = false,
  inFolder,
  initial,
  above,
}: {
  slug?: string;
  folder?: string;
  over?: boolean;
  inFolder?: string;
  initial: WikiAccess;
  above: WikiFolderAudience | null;
}) {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const { close, back, push } = useSheetWay();
  const toast = useToast();
  const failed = useFailed();
  const dir = useDirectory();
  const roles = useRoles(orgId);
  const action = useWikiAction(orgId);
  const saveFolder = useSetWikiFolderAudience(orgId);
  const [draft, setDraft] = useState<WikiAccessDraft>(() => wikiAccessDraft(initial));
  const pending = action.isPending || saveFolder.isPending;
  const dirty = !sameWikiAccess(draft, wikiAccessDraft(initial));
  const leave = useUnsavedGuard(dirty);
  const saved = useHoldWhileBusy(pending);
  const cap = useMemo(() => wikiAccessDraft(above ?? OPEN_WIKI_ACCESS), [above]);
  const save = () => {
    const access = wikiAccessOf(draft);
    const limited = wikiAccessLimited(access);
    const [went, title] =
      folder === undefined
        ? [
            action.mutateAsync({ type: "audience", slug: slug ?? "", access }),
            limited ? t("wiki.audienceSaved") : t("wiki.audienceOpened"),
          ]
        : [
            saveFolder.mutateAsync({ folder, access }),
            limited ? t("wiki.audienceFolderSaved") : t("wiki.audienceFolderOpened"),
          ];
    void went.then(() => {
      successHaptic();
      toast({ title });
      leave();
      saved(over ? back : close);
    }, failed);
  };
  const levelName = (level: WikiLevel) =>
    t(
      level === "edit"
        ? "wiki.audienceLevelEdit"
        : level === "view"
          ? "wiki.audienceLevelView"
          : "wiki.audienceLevelNone",
    );
  const row = (
    group: "roles" | "users" | "agentRows",
    base: WikiLevel,
    rowCap: WikiLevel,
    key: string,
    icon: "shield" | "person",
    label: string,
    hint?: string,
  ): AccessListRow<WikiLevel> => {
    const level = draft[group][key] ?? "none";
    const baseKey = group === "agentRows" ? "agents" : "people";
    // With everyone editing, a tap adds them, and adding someone means limiting it: "everyone" drops until Salvar.
    if (base === "edit") {
      return {
        key,
        icon,
        label,
        ...(hint ? { hint } : {}),
        level: "none",
        levels: ["none", rowCap === "edit" ? "edit" : "view"],
        action: t("wiki.audienceAddRow"),
        onChange: (next) => setDraft((d) => ({ ...d, [baseKey]: "none", [group]: { ...d[group], [key]: next } })),
      };
    }
    return {
      key,
      icon,
      label,
      ...(hint ? { hint } : {}),
      // With everyone viewing, a row is only "this one edits too".
      level: base === "view" && level !== "edit" ? "view" : level,
      levels: rowLevels(base, rowCap),
      onChange: (next) => setDraft((d) => ({ ...d, [group]: { ...d[group], [key]: next } })),
    };
  };
  const base = (key: "people" | "agents", label: string, icon: "globe" | "agent"): AccessListRow<WikiLevel> => ({
    key,
    icon,
    label,
    level: draft[key],
    levels: [...wikiBaseLevels(cap[key])].reverse(),
    onChange: (next) => setDraft((d) => ({ ...d, [key]: next })),
  });
  const roleList = sortRoles((roles.data?.roles ?? []).filter((r) => !isEveryone(r))).filter(
    (r) => wikiRowCap(cap.people, cap.roles[r.id]) !== "none",
  );
  const agents = dir.agents.filter((a) => wikiRowCap(cap.agents, cap.agentRows[a.id]) !== "none");
  return (
    <>
      <Head folder={folder} />
      <Locked when={pending}>
        {above ? (
          <>
            <GroupedFooter>
              {above.folder ? t("wiki.audienceInFolder", { folder: pathSaid(above.folder) }) : t("wiki.audienceInRoot")}
            </GroupedFooter>
            <Gap />
          </>
        ) : null}
        <AccessList
          levelName={levelName}
          rows={[
            base("people", t("wiki.audienceEveryone"), "globe"),
            base("agents", t("wiki.audienceAgentsAll"), "agent"),
          ]}
        />
        <AccessList
          title={t("wiki.audienceRoles")}
          levelName={levelName}
          rows={roleList.map((r) => ({
            ...row("roles", draft.people, wikiRowCap(cap.people, cap.roles[r.id]), r.id, "shield", r.name),
            leading: <RoleMark color={r.color} icon={r.icon} />,
          }))}
        />
        {roles.isError && !roles.data ? <LoadFailed error={roles.error} onRetry={() => void roles.refetch()} /> : null}
        <AccessList
          title={t("wiki.audiencePeople")}
          levelName={levelName}
          // Each with its face, as the file's Share: the same person glyph on every row named no one.
          rows={[...dir.memberById.values()].map((m) => ({
            ...row("users", draft.people, "edit", m.userId, "person", m.name, m.email),
            leading: <Face who={{ type: "person", id: m.userId }} size={GROUPED_ROW.lead} live={false} />,
          }))}
        />
        <AccessList
          title={t("wiki.audienceAgents")}
          levelName={levelName}
          rows={agents.map((a) => ({
            ...row("agentRows", draft.agents, wikiRowCap(cap.agents, cap.agentRows[a.id]), a.id, "person", a.name),
            leading: <Face who={{ type: "agent", id: a.id }} size={GROUPED_ROW.lead} live={false} />,
          }))}
        />
        <GroupedFooter>{t("wiki.audienceEditNote")}</GroupedFooter>
        {inFolder ? (
          <>
            <Gap />
            <GroupedList>
              <GroupedRow
                icon="drive"
                label={t("wiki.audienceUseFolder", { folder: pathSaid(inFolder) })}
                labelLines={0}
                chevron
                onPress={() => push?.(<WikiAccessTray folder={inFolder} over />)}
              />
            </GroupedList>
          </>
        ) : null}
      </Locked>
      <SheetFoot>
        <Button
          variant="primary"
          wide
          label={t("common.save")}
          loading={pending}
          disabled={!pending && !dirty}
          onPress={save}
        />
      </SheetFoot>
    </>
  );
}
