import { type Approval, useApproval, useChannels } from "@agenteschat/client";
import { approvalOriginWords } from "@agenteschat/client/lib/approval-origin";
import { approvalCommand, approvalDetail, approvalSaidKeys } from "@agenteschat/client/lib/approval-review";
import { approvalWaitsFor, requesterDecidesLine } from "@agenteschat/client/lib/approval-words";
import { isGone } from "@agenteschat/client/lib/errors";
import { upcomingAt, whenAt } from "@agenteschat/client/lib/format";
import { sentLine } from "@agenteschat/client/lib/text";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import {
  EmptyState,
  GroupedFooter,
  GroupedHeader,
  GroupedList,
  GroupedRow,
  SHEET_X,
  SheetTitle,
  SkeletonList,
} from "@/ui";
import { MessageText } from "../chat/MessageText";
import { ApprovalTrail } from "../chat/ToolCalls";
import { LoadFailed } from "../shared/FirstUse";
import { useDirectory, useNow, useOrgId, useOwnerRoles } from "../shared/hooks";
import { agentLook } from "../shared/logic";
import { approvalOwnerOf, ownerNameIn } from "../shared/owner";
import { approvalTable } from "./logic";
import { useConnectorNamer } from "./parts";
import { useWhenAsks } from "./when-asks";

/** A value longer than this goes under its label, whole, instead of squeezed at the row's end. */
const SHORT_VALUE = 22;

/** A request that isn't here: gone, not loaded, or on its way in the shape of `rows` lines, never a spinner. */
export function NoRequest({ query, rows }: { query: ReturnType<typeof useApproval>; rows: number }) {
  const { t } = useTranslation();
  if (isGone(query.error)) return <EmptyState size="inline" title={t("mobile.approval.notFound")} />;
  if (query.isError) return <LoadFailed error={query.error} onRetry={() => void query.refetch()} />;
  return (
    <View style={styles.bleed}>
      <SkeletonList rows={rows} />
    </View>
  );
}

/**
 * "Request details", a page of the request's tray (ADR 0273, ADR 0339): what the agent will do, the service and each
 * value it runs with in words, with the exact call under them (only this once, with these values); then where it came
 * from (when and where it was asked, a routine or nobody watching), who may decide while it waits and until when it
 * holds; for who manages its agent while it waits, when that agent asks (ADR 0173: the choice, what it does, and that
 * it holds for the next requests); the run's steps at the end.
 */
export function RequestDetailsPage({ id }: { id: string }) {
  const { t } = useTranslation();
  const query = useApproval(useOrgId(), id);
  return (
    <>
      <SheetTitle title={t("approval.requestDetails")} />
      {query.data ? <RequestDetails approval={query.data} /> : <NoRequest query={query} rows={3} />}
    </>
  );
}

function RequestDetails({ approval: a }: { approval: Approval }) {
  const { t, i18n } = useTranslation();
  const orgId = useOrgId();
  const dir = useDirectory();
  const roles = useOwnerRoles();
  const now = useNow();
  const channels = useChannels(orgId);
  const nameOf = useConnectorNamer(a);
  const when = useWhenAsks(a);
  const tt = t as unknown as (key: string, options?: Record<string, unknown>) => string;
  const agent = dir.agentById.get(a.agentId);
  const name = agent?.name ?? t("channel.unknownAgent");
  const channel = channels.data?.find((x) => x.id === a.channelId);
  const pending = a.status === "pending" && new Date(a.expiresAt).getTime() > now;
  // Through which service, then the values it runs with, whole; a built-in tool's action in words. A command reads as
  // one block of code under them, and the agent's why is already the request's own words.
  const command = approvalCommand(a);
  const said = new Set([...(command?.keys ?? []), ...approvalSaidKeys(a)]);
  const params = Object.fromEntries(Object.entries(a.params ?? {}).filter(([key]) => !said.has(key)));
  const facts = approvalTable({ ...a, params }, Number.POSITIVE_INFINITY, nameOf, true, t("issues.files.title"));
  const detail = !a.connector && !a.email && !command ? approvalDetail(a, { t }) : null;

  const call = sentLine(`${a.tool}(${Object.keys(a.params ?? {}).join(", ")})`);
  // Who may decide: the people it names, else the owner it was asked under or its agent's (a person, or a role: ADR
  // 0085, addendum of 2026-11-21), and who administers.
  const ownerOf = approvalOwnerOf(a, agent);
  const ownerName = ownerNameIn(ownerOf, dir.memberById, roles);
  const owner = approvalWaitsFor(a, ownerName);
  const holders = !a.approvers?.label && ownerOf.ownerRoleId ? ownerName : undefined;
  // Only its asker decides it, with their own access (an admin can't either): the card leaves the why to this line.
  const deciders = [
    a.approvers?.askerOnly && owner
      ? t("approval.askerOnly", { name: owner })
      : holders
        ? t("mobile.approval.onlyOwnerRole", { role: holders })
        : owner
          ? t("mobile.approval.onlyOwner", { name: owner })
          : t("mobile.approval.onlyAdmins"),
    requesterDecidesLine(t, a),
  ]
    .filter(Boolean)
    .join("\n");
  const asked = [whenAt(t, i18n.language, a.createdAt), channel ? `#${channel.name}` : null]
    .filter(Boolean)
    .join(" · ");
  const origin = approvalOriginWords(a);
  return (
    <>
      {detail || facts.length > 0 ? (
        <View>
          <GroupedHeader>{t("mobile.approval.details.does", { name })}</GroupedHeader>
          <GroupedList>
            {detail ? <GroupedRow key="detail" label={detail} labelLines={4} /> : null}
            {facts.map((f, i) => {
              const label = f.label ?? t("mobile.approval.sheet.service");
              // Two values may share a label ("to", "To"); one with a line break takes the room of a long one, and
              // both show whole (0: every line).
              const key = `${i}-${label}`;
              return f.value.length > SHORT_VALUE || f.value.includes("\n") ? (
                <GroupedRow key={key} label={label} sub={f.value} subLines={0} />
              ) : (
                <GroupedRow key={key} label={label} value={f.value || t("agentPage.empty")} />
              );
            })}
          </GroupedList>
          {/* The exact call between backticks: drawn as code. */}
          {command ? null : <GroupedFooter>{t("mobile.approval.details.exact", { call })}</GroupedFooter>}
        </View>
      ) : null}
      {command ? (
        <View style={styles.code}>
          <GroupedHeader>
            {command.language ? t("approval.commandIn", { language: command.language }) : t("approval.command")}
          </GroupedHeader>
          {/* As the conversation draws code: one block in the code font, its lines as written. */}
          <MessageText body={`\`\`\`${command.language}\n${command.code}\n\`\`\``} card />
          <GroupedFooter>{t("mobile.approval.details.exact", { call })}</GroupedFooter>
        </View>
      ) : null}
      <View>
        <GroupedHeader>{t("mobile.approval.details.from")}</GroupedHeader>
        <GroupedList>
          {asked.length > SHORT_VALUE ? (
            <GroupedRow key="asked" label={t("mobile.approval.details.asked")} sub={asked} subLines={2} />
          ) : (
            <GroupedRow key="asked" label={t("mobile.approval.details.asked")} value={asked} />
          )}
          {/* Asked by a routine, or while nobody watched (ADR 0053 §8). */}
          {origin ? <GroupedRow key="origin" label={tt(origin.key, origin.values)} labelLines={3} /> : null}
          {pending ? (
            <GroupedRow key="deciders" label={t("approvals.panel.deciders")} sub={deciders} subLines={4} />
          ) : null}
          {pending ? (
            <GroupedRow
              key="until"
              label={t("approval.validUntil", { when: upcomingAt(t, i18n.language, a.expiresAt) })}
            />
          ) : null}
        </GroupedList>
      </View>
      {/* When its agent asks: the choice and what it does, changed in its row through the picker (the up-down mark),
          for the next requests; this one still waits. */}
      {pending && when.shown ? (
        <View>
          <GroupedHeader>{t("mobile.approval.sheet.whenAsks", { name })}</GroupedHeader>
          <GroupedList>
            <GroupedRow
              key="level"
              label={when.title}
              sub={when.text}
              subLines={0}
              menu
              disabled={when.pending}
              onPress={when.open}
            />
          </GroupedList>
          <GroupedFooter>
            {when.follows ? t("mobile.approval.sheet.nextOnesLikeWorkspace") : t("mobile.approval.sheet.nextOnes")}
          </GroupedFooter>
        </View>
      ) : null}
      <View style={styles.trail}>
        <ApprovalTrail approval={a} color={agentLook(agent).color} />
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  // The rows' shape runs to the sheet's edges, as a list's rows do, not inside its margin.
  bleed: { marginHorizontal: -SHEET_X },
  // A block isn't a row, whose own room keeps the words over and under it apart.
  code: { gap: 4 },
  trail: { marginTop: 24 },
});
