import {
  type AppNotification,
  type InstallableCli,
  useAskMachineFolder,
  useCliInstall,
  useMachines,
  useNotificationAction,
  useRefuseFolderRequest,
} from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import { firstName } from "@agenteschat/client/lib/format";
import { cliInstallFailure, installableCli } from "@agenteschat/client/lib/machines";
import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { useOrg } from "@/providers/org";
import { Button, confirmAction, DecisionRow, Icon, Text, useFontScale, useToast } from "@/ui";
import { router } from "@/ui/navigation";
import { os } from "@/ui/Text";
import { useRowDirectory } from "../chat/row-data";
import { Face } from "../shared/Face";
import { useColors, useDirectory, useOrgId, useSince } from "../shared/hooks";
import { showActionSheet } from "../shared/PickerSheet";
import { Tile } from "../shared/parts";
import { WAITING_FACE, WaitingCard } from "../shared/WaitingCard";
import { CUT_LINES, fitsStrip, STRIP_LINES } from "../shared/waiting-fit";
import { type DeviceNotice, deviceHref, deviceNoticeOf, deviceNoticeTitle } from "./logic";
import { JoinRequestCard } from "./parts";
import { useDeviceMutation, useDevices } from "./queries";
import { ToolOneClickButton } from "./ToolOneClick";

/** Whom the agent works for, by first name ("" when it's the viewer or nobody says). */
export function useNoticePerson(n: Pick<AppNotification, "kind" | "source" | "latest">) {
  // The app's one directory (`WorkspaceRowData`): Atividade's rows and the island ask for it per notice.
  const dir = useRowDirectory();
  const id = deviceNoticeOf(n)?.forUserId;
  return id ? firstName(dir.nameOf({ type: "person", id })) : "";
}

/** A card's place in a strip: how wide it stands, and where to read it when not all of it fits. */
export interface InStrip {
  width: number;
  onWhole: () => void;
}

interface NoticeProps {
  n: AppNotification;
  d: DeviceNotice;
  strip?: InStrip | undefined;
}

/**
 * A device notification waiting on the viewer, as the inbox's cards: a computer asking to join (its card with Let it
 * join / Refuse), or an agent asking to use their device (Allow once / Not now, and "Always allow Rui" in its ⋯).
 */
export function DeviceNoticeCard({ item: n, strip }: { item: AppNotification; strip?: InStrip }) {
  const d = deviceNoticeOf(n);
  if (!d) return null;
  if (d.kind === "device.folder_request") return <FolderNotice n={n} d={d} strip={strip} />;
  if (d.kind === "device.tool_request" || d.kind === "device.cli_request") return <ToolNotice n={n} d={d} />;
  return d.kind === "device.join_request" ? <JoinNotice n={n} d={d} /> : <AccessNotice n={n} d={d} strip={strip} />;
}

/**
 * What the agent would do with the device, in its own words, and any line `under` it. In a strip where they don't fit
 * they are cut there, and the card is answered where it shows whole (`reads`).
 */
function useDoing(d: DeviceNotice, title: string, strip: InStrip | undefined, under: string | null = null) {
  const { t } = useTranslation();
  const scale = useFontScale();
  const whole = !strip || fitsStrip({ title, words: [d.doing, under] }, strip.width, scale, os);
  return {
    titleLines: strip ? STRIP_LINES.title : 0,
    words: (
      <>
        {d.doing ? (
          <Text variant="subhead" tone="muted" numberOfLines={whole ? undefined : CUT_LINES}>
            {d.doing}
          </Text>
        ) : null}
        {whole && under ? (
          <Text variant="subhead" tone="muted">
            {under}
          </Text>
        ) : null}
      </>
    ),
    reads: whole ? null : (
      <DecisionRow
        main={<Button variant="primary" size="ask" wide label={t("approval.readIt")} onPress={strip.onWhole} />}
      />
    ),
  };
}

/**
 * An agent waits for a folder on the viewer's computer: it is allowed there, in the app on that computer (or with the
 * runner's command), so the card has no button that would grant it from here: No, and where the app runs that
 * computer, Liberar no computador, which opens the request there.
 */
function FolderNotice({ n, d, strip }: NoticeProps) {
  const { t } = useTranslation();
  const toast = useToast();
  const since = useSince();
  const dir = useDirectory();
  const orgId = useOrgId();
  const refuse = useRefuseFolderRequest(orgId);
  const show = useAskMachineFolder(orgId);
  const computer = useMachines(orgId).data?.find((m) => m.id === d.machineId);
  const agent = n.actors.find((a) => a.type === "agent");
  const name = dir.nameOf(agent ? { type: "agent", id: agent.id } : null);
  const title = deviceNoticeTitle(t, d, name, "", "");
  const doing = useDoing(d, title, strip);
  const { machineId, requestId } = d;
  const failed = (err: unknown) => toast({ title: errorText(t, err), icon: "x" });
  return (
    <WaitingCard
      agentId={agent?.id ?? null}
      name={name}
      from={since(n.updatedAt)}
      title={title}
      titleLines={doing.titleLines}
      onPress={() => router.push(deviceHref(d))}
      decision={
        doing.reads ??
        (machineId && requestId ? (
          <DecisionRow
            main={
              computer?.folderPick ? (
                <Button
                  variant="primary"
                  size="ask"
                  wide
                  label={t("devices.notice.folderOnComputer")}
                  loading={show.isPending}
                  disabled={refuse.isPending}
                  onPress={() =>
                    show.mutate(
                      { machineId, requestId },
                      {
                        onSuccess: () =>
                          toast({ title: t("devices.notice.folderShown", { deviceName: d.device }), icon: "check" }),
                        onError: failed,
                      },
                    )
                  }
                />
              ) : undefined
            }
            other={
              <Button
                variant="secondary"
                size="ask"
                wide
                label={t("devices.notice.no")}
                loading={refuse.isPending}
                disabled={show.isPending}
                onPress={() =>
                  refuse.mutate(
                    { machineId, requestId },
                    {
                      onSuccess: () => toast({ title: t("devices.notice.decided.no"), icon: "check" }),
                      onError: failed,
                    },
                  )
                }
              />
            }
          />
        ) : undefined)
      }
    >
      {doing.words}
    </WaitingCard>
  );
}

/** Someone asks the viewer to turn a tool on on their computer: the same one-click button as where it was needed. */
function ToolNotice({ n, d }: NoticeProps) {
  const { t } = useTranslation();
  const since = useSince();
  const dir = useDirectory();
  const done = useDone(n);
  const asker = n.actors.find((a) => a.type === "user");
  const name = dir.nameOf(asker ? { type: "person", id: asker.id } : null);
  return (
    <WaitingCard
      leading={asker ? <Face who={{ type: "person", id: asker.id }} size={WAITING_FACE} /> : undefined}
      name={name}
      from={since(n.updatedAt)}
      title={deviceNoticeTitle(t, d, name, "", "")}
      onPress={() => router.push(deviceHref(d))}
      decision={
        d.kind === "device.cli_request" ? (
          d.machineId && installableCli(d.tool ?? "") ? (
            <DecisionRow
              main={
                <CliInstallButton
                  machineId={d.machineId}
                  machineName={d.device}
                  cli={installableCli(d.tool ?? "") ?? "claude"}
                />
              }
            />
          ) : undefined
        ) : d.machineId && d.tool ? (
          <DecisionRow
            main={
              <ToolOneClickButton
                machineId={d.machineId}
                machineName={d.device}
                oneClick={{ kind: "allow" }}
                tool={d.tool}
                size="ask"
                onAllowed={done}
              />
            }
          />
        ) : undefined
      }
    />
  );
}

/** The one click for whoever connected the computer, when someone asked them for a coding CLI there: it installs it. */
function CliInstallButton({
  machineId,
  machineName,
  cli,
}: {
  machineId: string;
  machineName: string;
  cli: InstallableCli;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const run = useCliInstall(useOrgId(), machineId, cli, true);
  const program = t(`brain.card.${cli === "claude" ? "claude_code" : "codex"}`);
  // An install that ended badly says why where it was started; one that ended before this row opened says nothing.
  const was = useRef(run.install?.state);
  useEffect(() => {
    const failed = was.current === "running" && cliInstallFailure(t, run.install, { program, computer: machineName });
    if (failed) toast({ title: failed, icon: "x" });
    was.current = run.install?.state;
  }, [run.install, t, program, machineName, toast]);
  return (
    <Button
      variant="primary"
      size="ask"
      wide
      label={t("connectAi.cli.install", { program })}
      loading={run.start.isPending || run.install?.state === "running"}
      onPress={() => run.start.mutate(undefined, { onError: (err) => toast({ title: errorText(t, err), icon: "x" }) })}
    />
  );
}

function useDone(n: AppNotification) {
  const act = useNotificationAction(useOrgId());
  return () => act.mutate({ type: "done", item: n, done: true });
}

function JoinNotice({ n, d }: NoticeProps) {
  const { t } = useTranslation();
  const c = useColors();
  const { org } = useOrg();
  const since = useSince();
  const requests = useDevices().data?.requests;
  const done = useDone(n);
  const request = requests?.find((r) => r.id === d.requestId) ?? (requests?.length === 1 ? requests[0] : undefined);
  if (request) return <JoinRequestCard request={request} onDone={done} />;
  // Answered elsewhere, or out of time: the card opens the devices.
  return (
    <WaitingCard
      leading={
        <Tile size={WAITING_FACE}>
          <Icon name="laptop" size={18} color={c.muted} />
        </Tile>
      }
      name={d.device}
      from={since(n.updatedAt)}
      title={deviceNoticeTitle(t, d, "", "", org?.name ?? "")}
      action={{ label: t("mobile.activityNow.open"), onPress: () => router.push("/settings/devices") }}
    />
  );
}

function AccessNotice({ n, d, strip }: NoticeProps) {
  const { t } = useTranslation();
  const toast = useToast();
  const since = useSince();
  const dir = useDirectory();
  const person = useNoticePerson(n);
  const done = useDone(n);
  const decide = useDeviceMutation((api, orgId, decision: "once" | "always" | "no") =>
    api.devices.decideAccess(orgId, d.requestId ?? "", decision),
  );
  const agent = n.actors.find((a) => a.type === "agent");
  const name = dir.nameOf(agent ? { type: "agent", id: agent.id } : null);
  const title = deviceNoticeTitle(t, d, name, person, "");
  // Asked in a code session (ADR 0215 §18): its "once" lets the agent use the phone while that session is open.
  const inSession = Boolean(n.source.codeSessionId);
  const doing = useDoing(d, title, strip, inSession ? t("devices.notice.sessionLine") : null);
  const off = decide.isPending || !d.requestId;
  const answer = (decision: "once" | "always" | "no") =>
    decide.mutate(decision, { onSuccess: done, onError: (err) => toast({ title: errorText(t, err), icon: "x" }) });
  const always = {
    label: t("mobile.devices.notice.always", { name: person || name }),
    icon: "check" as const,
    onPress: () => answer("always"),
  };
  return (
    <WaitingCard
      agentId={agent?.id ?? null}
      name={name}
      from={since(n.updatedAt)}
      title={title}
      titleLines={doing.titleLines}
      onPress={() => router.push(deviceHref(d))}
      // Granted for good only where all of it is on the card, as its other answers.
      menu={
        doing.reads ? null : { label: t("common.more"), disabled: off, onPress: () => showActionSheet(title, [always]) }
      }
      decision={
        doing.reads ?? (
          <DecisionRow
            main={
              <Button
                variant="primary"
                size="ask"
                wide
                label={t(inSession ? "devices.notice.onceSession" : "mobile.devices.notice.allowOnce")}
                disabled={off}
                onPress={() => answer("once")}
              />
            }
            other={
              <Button
                variant="secondary"
                size="ask"
                wide
                label={t("approval.notNow")}
                disabled={off}
                onPress={() => answer("no")}
              />
            }
          />
        )
      }
    >
      {doing.words}
    </WaitingCard>
  );
}

/** Under an inbox row: Stop while an agent holds the viewer's phone, Turn off a computer's internet lent to agents. */
export function DeviceNoticeActions({ item: n }: { item: AppNotification }) {
  const { t } = useTranslation();
  const toast = useToast();
  const done = useDone(n);
  const d = deviceNoticeOf(n);
  const stop = useDeviceMutation((api, orgId, id: string) => api.devices.stopPhone(orgId, id));
  const lendOff = useDeviceMutation((api, orgId, id: string) =>
    api.devices.updateComputer(orgId, id, { shareInternet: false }),
  );
  if (d?.kind === "device.internet_shared" && d.machineId && !n.doneAt) {
    const machineId = d.machineId;
    return (
      <View style={styles.row}>
        <Button
          variant="secondary"
          size="sm"
          label={t("devices.notice.internetOff")}
          loading={lendOff.isPending}
          onPress={() =>
            lendOff.mutate(machineId, {
              onSuccess: () => {
                done();
                toast({ title: t("devices.notice.internetOffDone", { deviceName: d.device }), icon: "check" });
              },
              onError: (err) => toast({ title: errorText(t, err), icon: "x" }),
            })
          }
        />
      </View>
    );
  }
  if (d?.kind !== "device.in_use" || !d.phoneId || n.doneAt) return null;
  const phoneId = d.phoneId;
  return (
    <View style={styles.row}>
      <Button
        variant="secondary"
        size="sm"
        label={t("mobile.devices.notice.stop")}
        disabled={stop.isPending}
        // Asked first, as the phone's page asks.
        onPress={() =>
          confirmAction({
            title: t("mobile.devices.notice.stopTitle", { device: d.device }),
            text: t("mobile.devices.page.stopText"),
            action: t("mobile.devices.notice.stop"),
            onConfirm: () =>
              stop.mutate(phoneId, {
                onSuccess: done,
                onError: (err) => toast({ title: errorText(t, err), icon: "x" }),
              }),
          })
        }
      />
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row" },
});
