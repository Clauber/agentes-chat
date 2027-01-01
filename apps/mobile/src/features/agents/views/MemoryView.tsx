import {
  type Memory,
  type NotebookPage,
  useMemory,
  useMemoryAboutMe,
  useMemoryAction,
  useNotebook,
  useSaveNotebook,
} from "@agenteschat/client";
import { FIELD_LIMITS } from "@agenteschat/client/lib/field-limits";
import { agentGrammar } from "@agenteschat/client/lib/grammar";
import { isOwnInstruction } from "@agenteschat/client/lib/memories";
import { notebookPages } from "@agenteschat/client/lib/notebook";
import { memoryLine } from "@agenteschat/client/lib/proposals";
import { Fragment } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import {
  Button,
  confirmAction,
  GroupedFooter,
  GroupedHeader,
  GroupedList,
  GroupedRow,
  Locked,
  SheetFoot,
  SheetTitle,
  SwipeRow,
  useRevealCount,
  useToast,
} from "@/ui";
import { router } from "@/ui/navigation";
import { SPACE } from "@/ui/rhythm";
import { OwnInstructionsRow } from "../../right-hand/Instructions";
import { LoadFailed } from "../../shared/FirstUse";
import { useColors, useErrorToast, useMeId, useMyRoleIds, useOrgId, useWhen } from "../../shared/hooks";
import { useKeptText } from "../../shared/kept-text";
import { genderOf } from "../../shared/logic";
import { useSheet } from "../../shared/SheetHost";
import { overLimit, TextArea } from "../../shared/TextArea";
import { byPlaybook, canEditMemories, knownAboutMe } from "../logic";
import { useAgentRights } from "../rights";
import { useMemoryRowOrigin } from "../useMemoryOriginText";
import { TabPage } from "./TabPage";

const NOTEBOOK_LIMIT = { max: FIELD_LIMITS.notebook };

/**
 * What an agent knows, on its own screen: its notebook, what it knows about you and how it works, to correct or forget,
 * and the rules people gave it.
 */
export function MemoryView({ id }: { id: string }) {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const c = useColors();
  const toast = useToast();
  const failed = useErrorToast();
  const { agent, org, rightHand, owner, ownerRole } = useAgentRights(id);
  const editable = canEditMemories(agent, { id: useMeId(), org, roleIds: useMyRoleIds() });
  const name = agent?.name ?? "";
  const g = genderOf(name);
  const knows = useMemoryAboutMe(orgId, id);
  const learned = byPlaybook(knownAboutMe(knows.data));
  // A screenful of rows while the screen slides in, the rest once it is in.
  const reveal = useRevealCount();
  const rowOrigin = useMemoryRowOrigin();
  // Forgetting is the list's swipe (as the system's lists delete), confirmed by a system alert that says what stays.
  const action = useMemoryAction(orgId, id);
  const forgetAsk = (m: Memory) =>
    confirmAction({
      title: t("mobile.intentAgents.knows.forgetTitle"),
      text: t("mobile.intentAgents.knows.forgetBody", agentGrammar(name)),
      action: t("mobile.intentAgents.knows.forget"),
      onConfirm: () =>
        void action
          .mutateAsync({ type: "archive", id: m.id, archived: true })
          .then(() => toast({ title: t("mobile.intentAgents.fix.forgotten"), agentId: id }), failed),
    });

  const row = (m: Memory) => {
    const memory = (
      // What it knows at the row's full width, up to four lines (the memory's own page holds it whole): the same brain
      // beside every row said nothing and squeezed the words into three lines and a cut.
      <GroupedRow
        label={m.summary ?? memoryLine(t, m)}
        labelLines={4}
        sub={rowOrigin(m)}
        // The same screen Memória opens for it (one place to read, fix or forget a memory).
        chevron
        onPress={() => router.push(`/memory/${m.id}?agent=${id}`)}
      />
    );
    if (!editable) return <Fragment key={m.id}>{memory}</Fragment>;
    return (
      <SwipeRow
        key={m.id}
        right={{
          label: t("mobile.intentAgents.knows.forget"),
          icon: "trash",
          danger: true,
          onAction: () => forgetAsk(m),
        }}
      >
        {/* The swipe's key stands under the row, so the row is opaque, in the list's own color. */}
        <View style={{ backgroundColor: c.raised }}>{memory}</View>
      </SwipeRow>
    );
  };

  // Who may correct what it knows, said once under the memories (a tap corrects, a swipe forgets).
  const editFoot = editable
    ? t("mobile.intentAgents.knows.footSwipe")
    : ownerRole
      ? t("mobile.intentAgents.knows.footOwnerRole", { role: ownerRole.name })
      : owner
        ? t("mobile.intentAgents.knows.footOwner", { name: owner })
        : t("mobile.intentAgents.knows.footAdmins");
  const about = t("mobile.intentAgents.knows.title", agentGrammar(name));
  const playbook = t("agentPage.memory.playbook", agentGrammar(name));

  return (
    <TabPage loading={knows.isLoading} bones={2}>
      <Notebook agentId={id} name={name} />
      {knows.data ? (
        <>
          <GroupedHeader>{about}</GroupedHeader>
          <GroupedList>{learned.people.slice(0, reveal).map(row)}</GroupedList>
          <GroupedFooter>
            {learned.people.length > 0 ? editFoot : t(`mobile.intentAgents.knows.empty${g}`, { name })}
          </GroupedFooter>
          {learned.playbook.length > 0 ? (
            <>
              <GroupedHeader
                hint={{ name: t("common.about", { label: playbook }), text: t("agentPage.memory.playbookNote") }}
              >
                {playbook}
              </GroupedHeader>
              <GroupedList>{learned.playbook.slice(0, reveal).map(row)}</GroupedList>
              {learned.people.length === 0 ? <GroupedFooter>{editFoot}</GroupedFooter> : null}
            </>
          ) : null}
        </>
      ) : knows.isError ? (
        // What didn't load keeps its header and says so, with the way to ask again: it never just vanishes.
        <>
          <GroupedHeader>{about}</GroupedHeader>
          <LoadFailed error={knows.error} onRetry={() => void knows.refetch()} />
        </>
      ) : null}
      {/* What people told it to always do, under what it learned, as the web's Memória. */}
      {rightHand ? (
        <View style={styles.apart}>
          <GroupedList>
            <OwnInstructionsRow agentId={id} />
          </GroupedList>
        </View>
      ) : null}
      <GivenRules agentId={id} name={name} rightHand={rightHand} />
      {/* All it knows, from anyone: in Memory, where it is searched, archived and restored. */}
      <View style={styles.apart}>
        <GroupedList>
          <GroupedRow
            icon="brain"
            label={t("memory.title", agentGrammar(name))}
            labelLines={0}
            chevron
            onPress={() => router.push(`/memory?agent=${id}`)}
          />
        </GroupedList>
      </View>
    </TabPage>
  );
}

/**
 * "Regras que as pessoas deram", as on the web's Memória: what people told it to always do, by whom and when. Its
 * giver, the agent's owner and admins take one back with a swipe, confirmed by a system alert (never a bare × that
 * deletes on the tap). Shown only when there is something.
 */
function GivenRules({ agentId, name, rightHand }: { agentId: string; name: string; rightHand: boolean }) {
  const { t } = useTranslation();
  const c = useColors();
  const orgId = useOrgId();
  const toast = useToast();
  const failed = useErrorToast();
  const when = useWhen();
  const memory = useMemory(orgId, agentId);
  const remove = useMemoryAction(orgId, agentId);
  // The right hand's own row holds the viewer's.
  const list = (memory.data ?? []).filter(
    (m) => m.kind === "rule" && !m.archived && !(rightHand && isOwnInstruction(m)),
  );
  if (list.length === 0)
    return memory.isError && !memory.data ? (
      <>
        <GroupedHeader>{t("agentPage.memory.rules")}</GroupedHeader>
        <LoadFailed error={memory.error} onRetry={() => void memory.refetch()} />
      </>
    ) : null;
  const ask = (m: Memory) =>
    confirmAction({
      title: t("mobile.intentAgents.knows.ruleTitle"),
      text: t("mobile.intentAgents.knows.ruleBody", agentGrammar(name)),
      action: t("mobile.intentAgents.knows.ruleRemove"),
      onConfirm: () =>
        void remove
          .mutateAsync({ type: "archive", id: m.id, archived: true })
          .then(() => toast({ title: t("agentPage.memory.ruleRemoved"), agentId }), failed),
    });
  return (
    <>
      <GroupedHeader
        hint={{
          name: t("common.about", { label: t("agentPage.memory.rules") }),
          text: t("agentPage.memory.rulesNote"),
        }}
      >
        {t("agentPage.memory.rules")}
      </GroupedHeader>
      <GroupedList>
        {list.map((m) => {
          const row = (
            <GroupedRow
              icon="flag"
              label={m.text}
              labelLines={3}
              sub={t("agentPage.memory.ruleBy", {
                name: m.origin?.name ?? t("memory.origin.someone"),
                date: when.short(m.origin?.at ?? m.updatedAt),
              })}
              {...(m.removable
                ? { swiped: { label: t("mobile.intentAgents.knows.ruleRemove"), onPress: () => ask(m) } }
                : {})}
            />
          );
          if (!m.removable) return <Fragment key={m.id}>{row}</Fragment>;
          return (
            <SwipeRow
              key={m.id}
              right={{
                label: t("mobile.intentAgents.knows.ruleRemove"),
                icon: "trash",
                danger: true,
                onAction: () => ask(m),
              }}
            >
              <View style={{ backgroundColor: c.raised }}>{row}</View>
            </SwipeRow>
          );
        })}
      </GroupedList>
    </>
  );
}

/**
 * Caderno (ADR 0167, addendum of 2026-12-02), as the web's Memória: the page every conversation of the agent reads, for
 * who edits it, and what it noted in the viewer's own DM. A tap edits a page in a sheet. Nothing to show: nothing.
 */
function Notebook({ agentId, name }: { agentId: string; name: string }) {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const sheet = useSheet();
  const when = useWhen();
  const notebook = useNotebook(orgId, agentId);
  const g = agentGrammar(name);
  const title = t("agentPage.memory.notebook.title");
  if (notebook.isError && !notebook.data)
    return (
      <>
        <GroupedHeader>{title}</GroupedHeader>
        <LoadFailed error={notebook.error} onRetry={() => void notebook.refetch()} />
      </>
    );
  const pages = notebookPages(notebook.data);
  if (pages.length === 0) return null;
  const byLine = (page: NotebookPage) => {
    const date = page.updatedAt ? when.short(page.updatedAt) : "";
    if (!page.by) return "";
    return page.by.kind === "person"
      ? t("agentPage.memory.notebook.byPerson", { name: page.by.name, date })
      : t("agentPage.memory.notebook.byAgent", { ...g, date });
  };
  return (
    <>
      <GroupedHeader hint={{ name: t("common.about", { label: title }), text: t("agentPage.memory.notebook.hint", g) }}>
        {title}
      </GroupedHeader>
      <GroupedList>
        {pages.map(({ which, page }) => (
          <GroupedRow
            key={which}
            icon="note"
            media
            label={page.content || t("agentPage.memory.notebook.empty")}
            labelLines={4}
            faint={!page.content}
            sub={[which === "mine" ? t("agentPage.memory.notebook.fromYourDm") : "", byLine(page)]
              .filter(Boolean)
              .join(" · ")}
            subLines={2}
            belowText={page.fromOutside ? t("agentPage.memory.notebook.fromOutside") : undefined}
            onPress={() =>
              sheet.open(
                <NotebookEdit agentId={agentId} which={which} page={page} title={title} onDone={() => sheet.close()} />,
              )
            }
          />
        ))}
      </GroupedList>
    </>
  );
}

/** A notebook page's text in a sheet: Salvar keeps it as a new version (the agent reads it next run). */
function NotebookEdit({
  agentId,
  which,
  page,
  title,
  onDone,
}: {
  agentId: string;
  which: "shared" | "mine";
  page: NotebookPage;
  title: string;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const toast = useToast();
  const failed = useErrorToast();
  const save = useSaveNotebook(orgId, agentId);
  const { text, write, kept, forget } = useKeptText(`notebook:${agentId}:${which}`, page.content);
  const changed = text.trim() !== page.content.trim() && !overLimit(text, NOTEBOOK_LIMIT);
  return (
    <>
      <SheetTitle title={title} />
      <Locked when={save.isPending}>
        <TextArea value={text} onChangeText={write} accessibilityLabel={title} autoFocus limit={NOTEBOOK_LIMIT} />
      </Locked>
      <SheetFoot>
        <Button
          variant="primary"
          wide
          label={t("agentPage.memory.save")}
          loading={save.isPending}
          disabled={!changed}
          onPress={() =>
            save.mutate(
              { page: which, content: text },
              {
                onSuccess: () => {
                  toast({ title: t("agentPage.memory.notebook.saved"), agentId });
                  forget();
                  onDone();
                },
                onError: failed,
              },
            )
          }
        />
        {kept ? (
          <Button
            variant="secondary"
            wide
            label={t("mobile.agentEdit.discard")}
            disabled={save.isPending}
            onPress={() => {
              forget();
              onDone();
            }}
          />
        ) : null}
      </SheetFoot>
    </>
  );
}

const styles = StyleSheet.create({ apart: { marginTop: SPACE[6] } });
