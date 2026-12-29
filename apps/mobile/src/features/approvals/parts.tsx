import {
  type Approval,
  useCancelApproval,
  useCatalog,
  useCustomServers,
  useDecideApproval,
  useDecideApprovals,
  useRoutineZone,
  useRunApprovalNow,
} from "@agenteschat/client";
import { aheadPhase, approvalAction } from "@agenteschat/client/lib/approval-kind";
import {
  type ApprovalWarning,
  approvalDetail,
  approvalPlace,
  approvalWarning,
  whereOnCard,
} from "@agenteschat/client/lib/approval-review";
import { alwaysRoutineName, approvalDoing, approvalTitle, refuseHelp } from "@agenteschat/client/lib/approval-words";
import { fromServer, itemName } from "@agenteschat/client/lib/connected";
import { nextLabel } from "@agenteschat/client/lib/format";
import { connectorName } from "@agenteschat/client/lib/scopes";
import { isPersonal } from "@agenteschat/client/lib/workspace-mode";
import type { TFunction } from "i18next";
import { Trans, useTranslation } from "react-i18next";
import { Alert, Platform, StyleSheet, View } from "react-native";
import { useOrg } from "@/providers/org";
import { Button, confirmAction, haptics, type IconName, Text, useToast } from "@/ui";
import { router } from "@/ui/navigation";
import { ConnectorIcon, IconTile } from "../connectors/ConnectorIcon";
import { hasOwnMark } from "../connectors/logic";
import { useDirectory, useErrorToast, useOrgId } from "../shared/hooks";
import { genderOf } from "../shared/logic";
import { ApprovalDecision } from "./ApprovalDecision";
import { approvalRisk, approveAlwaysToast } from "./logic";

/**
 * What a request says and how it is decided, once for its card in the conversation, its tray and a task's page: the
 * action in words, the app it goes through and where, what a yes covers and can't take back, and the two answers.
 */

/**
 * The action in words, as the web says it: an email's ("Salvar um rascunho de resposta para…"), a tool run by
 * name ("Ver stack trace do evento", never "Sentry: Execute sentry tool"), the app's own tools, else the server's.
 */
export function approvalTitleText(
  t: TFunction,
  a: Pick<Approval, "tool" | "title" | "params" | "email"> & Partial<Pick<Approval, "connector">>,
) {
  return approvalTitle(t, a);
}

/**
 * The action as a card's title, in words and in the person's language: an email's and the app's own titles as
 * `approvalTitle` says them; a connector's tool by what it does ("Gerar imagem", never the server's
 * "mcp.higgsfield.ai: Generate image", which the details keep).
 */
export function approvalHeadline(t: TFunction, a: Approval, locale: string) {
  if (a.email || !a.connector) return approvalTitle(t, a);
  const doing = approvalDoing(t, a, locale);
  return doing.charAt(0).toLocaleUpperCase(locale) + doing.slice(1);
}

/**
 * The app a request goes through: the connector (a server connected by address goes by its preset's mark and its
 * own name), a mailbox for an email, our own tools otherwise. Its name heads the request's source line. `logo`: a
 * connector with a mark of its own (`hasOwnMark`), which a line of words may carry in place of its name.
 */
export function useApprovalSource(a: Approval) {
  return useApprovalSources([a])(a);
}

/**
 * Each request's app as `useApprovalSource` says it, for a list read at once (a digest's rows): the servers connected
 * by address are asked for only when one of the requests goes through one.
 */
export function useApprovalSources(list: readonly Pick<Approval, "connector">[]) {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const catalog = useCatalog();
  const servers = useCustomServers(
    orgId,
    list.some((a) => a.connector?.startsWith("custom:")),
  );
  const defs = catalog.data?.connectors ?? [];
  return (a: Approval) => {
    if (a.email) return { kind: "mail" as const, name: a.email.mailbox, def: null, image: undefined, logo: false };
    if (!a.connector)
      return { kind: "builtin" as const, name: t("approvals.panel.builtIn"), def: null, image: undefined, logo: false };
    const customId = a.connector.startsWith("custom:") ? a.connector.slice("custom:".length) : null;
    const server = customId ? servers.data?.find((s) => s.id === customId) : undefined;
    const custom = server ? fromServer(server, defs) : null;
    const def = custom ? custom.def : (defs.find((d) => d.id === a.connector) ?? null);
    const name = custom
      ? itemName(t, custom)
      : customId
        ? t("approvals.panel.orgConnector")
        : def
          ? connectorName(t, def)
          : a.connector;
    return { kind: "connector" as const, name, def, image: custom?.image, logo: hasOwnMark(def, custom?.image) };
  };
}

/** Whether where it was decided says how it went, known up front or asked once the answer is in (it may have left). */
type Told = boolean | (() => boolean);
const isTold = (told: Told) => (typeof told === "function" ? told() : told);

/** A decision as the finger feels it, at the press: done, or turned down. */
export const decisionHaptic = (decision: "approve" | "refuse") =>
  decision === "approve" ? haptics.success() : haptics.warning();

/**
 * Approving a request where it shows (the conversation's card, a task's page): the success haptic at the press, with
 * the card that says it already, unless it was held to approve (a high-risk one buzzed as the hold filled); then a
 * toast saying what follows, except where it says so itself (`told`: the conversation's card, a sheet still up), and
 * always when it failed or when it approved for good, whose toast says where to undo it. `onApproved` lets the card's
 * place know it is settled. One to read first (`Approval.readFirst`) is approved only where all of it is on screen
 * (`whole`: its tray). Anywhere else it opens there.
 */
export function useApproveNow(a: Approval, onApproved?: () => void, told: Told = false, whole = false) {
  const { t, i18n } = useTranslation();
  const orgId = useOrgId();
  const dir = useDirectory();
  const toast = useToast();
  const failed = useErrorToast();
  const decide = useDecideApproval(orgId);
  const zone = useRoutineZone(orgId, a.routineId);
  const name = dir.agentById.get(a.agentId)?.name ?? "";
  const g = genderOf(name);
  const reads = a.readFirst === true;
  // What only opens it takes a tap, whatever its risk.
  const high = approvalRisk(a) === "high" && (whole || !reads);
  const approve = (always = false) => {
    if (reads && !whole) return router.push(`/approval/${a.id}`);
    if (always || !high) decisionHaptic("approve");
    // Not `mutate`'s own callbacks, here and in `useRefuseApproval`: the card may have left by the reply (the dock goes
    // on to the next request), and one that failed must still say so.
    decide.mutateAsync({ id: a.id, decision: "approve", always, ...(reads ? { read: true } : {}) }).then((decided) => {
      onApproved?.();
      if (isTold(told) && !always) return;
      toast({
        ...(always
          ? approveAlwaysToast(t, name, alwaysRoutineName(t, a))
          : {
              title: t("mobile.approval.approved"),
              subtitle: a.runAt
                ? t("mobile.approval.approvedAhead", { when: nextLabel(i18n.language, a.runAt, zone) })
                : decided.agentsPaused
                  ? t("standing.agentsPaused")
                  : t(`mobile.approval.approvedSub${g}`, { name }),
            }),
        agentId: a.agentId,
      });
    }, failed);
  };
  return { approve, pending: decide.isPending, high };
}

/**
 * "Aprovar sempre: <request>" on the ⋯ of a card of several (ADR 0273, addendum of 2026-12-16), as the web's: approves
 * that request for good, then `also`, the card's others of its kind (`approveAlwaysKinds`), and says where to undo it.
 * The card's other kinds keep waiting. `onApproved` with every id it approved, for the card's place.
 */
export function useApproveAlwaysWith(onApproved?: (ids: string[]) => void) {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const dir = useDirectory();
  const toast = useToast();
  const decide = useDecideApproval(orgId);
  const others = useDecideApprovals(orgId);
  const failed = useErrorToast();
  const run = (a: Approval, also: string[]) => {
    const name = dir.agentById.get(a.agentId)?.name ?? "";
    decisionHaptic("approve");
    // Not `mutate`'s own onSuccess: the decided event can take the card's foot away before the reply, and that
    // callback would then never send `also`.
    decide.mutateAsync({ id: a.id, decision: "approve", always: true }).then(() => {
      if (also.length > 0) others.mutate({ ids: also, decision: "approve" }, { onError: failed });
      onApproved?.([a.id, ...also]);
      toast({ ...approveAlwaysToast(t, name, alwaysRoutineName(t, a)), agentId: a.agentId });
    }, failed);
  };
  return { run, pending: decide.isPending || others.isPending };
}

/**
 * The words of a request's two buttons: a switch the agent asks to have turned on (`request_permission`) is Allow and
 * Not now, as on the web. `whole`: all of the request is on screen with them, which approving one to read first
 * (`Approval.readFirst`) takes. Anywhere else its button opens it.
 */
export function decisionLabels(t: TFunction, a: Approval, high: boolean, whole = false) {
  if (a.readFirst && !whole) return { label: t("approval.readIt"), refuseLabel: t("mobile.approval.refuse") };
  if (a.tool === "request_permission") return { label: t("approval.allow"), refuseLabel: t("approval.notNow") };
  return {
    label: high
      ? t("mobile.approval.hold")
      : approvalAction(a) === "draft"
        ? t("approval.approve.draft")
        : t("mobile.approval.approve"),
    refuseLabel: t("mobile.approval.refuse"),
  };
}

/**
 * "Recusar" from a card: the system's alert asks once, with the reason as an optional field and Recusar in red;
 * Cancelar leaves everything as it was. Where the platform's alerts take no text (Android), the request's sheet opens on
 * the page its own "Recusar" leads to instead. The haptic of something turned
 * down as it is sent, then the toast saying what the agent makes of it, except where it says how it went itself
 * (`told`); `onRefused` lets the card's place know it is settled. `send`: with a reason already written, and nothing
 * asked.
 */
export function useRefuseApproval(a: Approval, onRefused?: () => void, told: Told = false) {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const dir = useDirectory();
  const toast = useToast();
  const failed = useErrorToast();
  const decide = useDecideApproval(orgId);
  const name = dir.agentById.get(a.agentId)?.name ?? "";
  const send = (reason: string) => {
    decisionHaptic("refuse");
    decide
      .mutateAsync({ id: a.id, decision: "refuse", ...(reason.trim() ? { reason: reason.trim() } : {}) })
      .then(() => {
        onRefused?.();
        if (isTold(told)) return;
        toast({
          title: t("mobile.approval.refused"),
          subtitle: refusalHelp(t, a, name, "refusedSub"),
          agentId: a.agentId,
        });
      }, failed);
  };
  const refuse = () => {
    // A switch it asked to have turned on is left off at once: Not now has nothing to explain.
    if (a.tool === "request_permission") return send("");
    if (Platform.OS !== "ios") {
      router.push(`/approval/${a.id}?mode=refuse`);
      return;
    }
    promptRefusal(t, a, name, send);
  };
  return { refuse, send, pending: decide.isPending };
}

/**
 * What a refusal's note does, in each place that says it (the alert, the field, the toast): the agent learns from it.
 * In work that teaches nothing (`Approval.learns`), what it does there instead (`refuseHelp`), if anything.
 */
export function refusalHelp(
  t: TFunction,
  a: Approval,
  name: string,
  place: "refuseWhy" | "whyPlaceholder" | "refusedSub",
): string | undefined {
  if (a.learns === false) return refuseHelp(t, a, name) ?? undefined;
  return t(`mobile.approval.${place}${genderOf(name)}`, { name });
}

/**
 * iOS: the system's alert that asks before refusing, with the reason as an optional field and Recusar in red (the
 * platform's alerts take text there). Cancelar leaves everything as it was; `send` gets what was typed.
 */
function promptRefusal(t: TFunction, a: Approval, name: string, send: (reason: string) => void) {
  Alert.prompt(
    t("mobile.approval.refuseAsk"),
    refusalHelp(t, a, name, "refuseWhy") ?? t("approvals.refusePlaceholder"),
    [
      { text: t("mobile.common.cancel"), style: "cancel" },
      { text: t("mobile.approval.refuse"), style: "destructive", onPress: (reason) => send(reason ?? "") },
    ],
    "plain-text",
  );
}

/**
 * The name of the app a request goes through, for its "Por onde" row: the catalog's ("GitHub"), a server connected
 * by address by its own name, the raw id until they load.
 */
export function useConnectorNamer(a: Pick<Approval, "connector">): (id: string) => string {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const catalog = useCatalog();
  const customId = a.connector?.startsWith("custom:") ? a.connector.slice("custom:".length) : null;
  const servers = useCustomServers(orgId, customId !== null);
  return (id) => {
    if (customId) {
      const server = servers.data?.find((s) => s.id === customId);
      return server
        ? itemName(t, fromServer(server, catalog.data?.connectors ?? []))
        : t("approvals.panel.orgConnector");
    }
    const def = catalog.data?.connectors.find((d) => d.id === id);
    return def ? connectorName(t, def) : id;
  };
}

/**
 * The app a request goes through, as a mark on a tile (`useApprovalSource`); its name is read aloud. `bare`: the mark
 * alone, as a request card's name line draws it.
 */
export function ApprovalMark({
  approval: a,
  size = 20,
  bare = false,
}: {
  approval: Approval;
  size?: number;
  bare?: boolean;
}) {
  const source = useApprovalSource(a);
  return (
    <View accessible accessibilityLabel={source.name}>
      {source.kind === "mail" ? (
        <IconTile name="mail" size={size} bare={bare} />
      ) : source.kind === "builtin" ? (
        <IconTile name="shield" size={size} bare={bare} />
      ) : (
        <ConnectorIcon def={source.def} image={source.image} label={source.name} size={size} bare={bare} />
      )}
    </View>
  );
}

/**
 * Where a request acts and through what (ADR 0273). On its card (`card`), under `title`: only a connector's, only what
 * the title doesn't already say, the service once (its mark when it has one, else its name: `whereOnCard`); the card
 * of one request and each request on a card of several read it here, never from the values it runs with. On its screen
 * (`target`), beside the service's mark: the place alone, else the service's name; an email, the mailbox it goes from.
 * An access or a link acts nowhere: what a yes covers is a sentence of its own (`terms`), told after the agent's why.
 */
export function useApprovalWhere(
  a: Approval,
  title = "",
): { card: string | null; marked: boolean; target: string; terms?: boolean } {
  const { t } = useTranslation();
  const source = useApprovalSource(a);
  if (a.tool === "request_public_link" || (a.tool === "request_permission" && a.status === "pending")) {
    const detail = approvalDetail(a, { t, title });
    return { card: detail, marked: false, target: detail, terms: true };
  }
  if (a.email) {
    const from = t("mobile.approval.fromMailbox", { from: a.email.from || a.email.mailbox });
    return { card: null, marked: false, target: from };
  }
  const place = approvalPlace(a);
  return { ...whereOnCard(place, title, source), target: place ?? source.name };
}

/** Each warning's mark: a revert's undo, an arrow out, a computer for code, the rest a flag. */
const WARNING_ICON: Record<ApprovalWarning, IconName> = {
  production: "flag",
  leaves: "out",
  noUndo: "flag",
  revert: "undo",
  unsent: "archive",
  computer: "laptop",
};

/**
 * A request's warning (`approvalWarning`, ADR 0273) in words, with its mark: on its sheet, never on the card in chat.
 * What leaves a personal workspace (ADR 0159) goes to someone else.
 */
export function useApprovalWarning(a: Approval): { icon: IconName; words: string } | null {
  const { t } = useTranslation();
  const personal = isPersonal(useOrg().org);
  const found = approvalWarning(a);
  if (!found) return null;
  const key = found.warning === "leaves" && personal ? "leavesPersonal" : found.warning;
  return { icon: WARNING_ICON[found.warning], words: t(`approval.warning.${key}`) };
}

/** For an action prepared ahead: that a yes covers its later run, and when, as on the web. Null for any other. */
export function useAheadWords(
  a: Pick<Approval, "runAt" | "routineId" | "status" | "executedAt" | "decidedAt">,
): string | null {
  const { t, i18n } = useTranslation();
  const zone = useRoutineZone(useOrgId(), a.routineId);
  if (aheadPhase(a) !== "asking" || !a.runAt) return null;
  return t("approval.ahead.line", { when: nextLabel(i18n.language, a.runAt, zone) });
}

/** `useAheadWords` on a request's card. */
export function ApprovalAheadLine({ approval }: { approval: Parameters<typeof useAheadWords>[0] }) {
  const words = useAheadWords(approval);
  if (!words) return null;
  // No icon before it: the sentence wraps, and an icon would set it in from the words around it.
  return (
    <Text variant="small" tone="ink" style={styles.medium}>
      {words}
    </Text>
  );
}

/**
 * An approved request still waiting for one asked before it (`approvalLine`), as the web's `HeldLine`: that request by
 * name, which opens its screen, then what moves it: deciding that one where this person may, or "Rodar este agora" when
 * it is another run's (`canRunNow`).
 */
export function HeldLine({ approval: a, waitsOn }: { approval: Approval; waitsOn: Approval }) {
  const { t } = useTranslation();
  const failed = useErrorToast();
  const runNow = useRunApprovalNow(useOrgId());
  const { approve, pending: approving, high } = useApproveNow(waitsOn);
  const { refuse, pending: refusing } = useRefuseApproval(waitsOn);
  // Its own run's request is decided where it stands, beside it: only another run's gets buttons here.
  const other = waitsOn.runId !== a.runId;
  const decidable = other && waitsOn.status === "pending" && waitsOn.canDecide === true;
  const freeable = other && a.canRunNow === true;
  const busy = approving || refusing || runNow.isPending;
  return (
    <View style={styles.held}>
      <Text variant="footnote" tone="muted">
        <Trans
          i18nKey="approval.held.waiting"
          components={{
            link: (
              <Text
                variant="footnote"
                tone="ink"
                accessibilityRole="link"
                style={styles.heldLink}
                onPress={() => router.push(`/approval/${waitsOn.id}`)}
              >
                {approvalTitle(t, waitsOn)}
              </Text>
            ),
          }}
        />
      </Text>
      {decidable ? (
        <ApprovalDecision
          high={high}
          {...decisionLabels(t, waitsOn, high)}
          onApprove={() => approve()}
          onRefuse={refuse}
          disabled={busy}
        />
      ) : null}
      {freeable ? (
        <View style={styles.heldActs}>
          <Button
            variant="secondary"
            size="card"
            label={t("approval.held.runNow")}
            disabled={busy}
            loading={runNow.isPending}
            onPress={() => runNow.mutate({ id: a.id }, { onError: failed })}
          />
        </View>
      ) : null}
    </View>
  );
}

/**
 * Withdraws an action approved ahead before its time (its routine's run won't do it), and says so. Asked first, in the
 * system's alert: once withdrawn it won't run at its time.
 */
export function useCancelAhead() {
  const { t } = useTranslation();
  const toast = useToast();
  const failed = useErrorToast();
  const cancel = useCancelApproval(useOrgId());
  return {
    pending: cancel.isPending,
    cancel: (id: string, onDone?: () => void) =>
      confirmAction({
        title: t("mobile.approval.cancelAheadTitle"),
        text: t("mobile.approval.cancelAheadText"),
        // Its button says "Cancel" too, the word that leaves an alert.
        action: t("usageCard.dontRun"),
        onConfirm: () =>
          cancel.mutate(id, {
            onSuccess: () => {
              toast({ title: t("approval.ahead.canceled") });
              onDone?.();
            },
            onError: failed,
          }),
      }),
  };
}

const styles = StyleSheet.create({
  held: { width: "100%", gap: 8, marginTop: 4 },
  heldActs: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 },
  heldLink: { textDecorationLine: "underline" },
  medium: { fontWeight: "600" },
});
