import {
  ROUTINE_HOOK_METHODS,
  type Routine,
  type RoutineHook,
  type RoutineHookCall,
  type RoutineRun,
  useRoutineAction,
  useRoutineHook,
  useRoutineHookAction,
} from "@agenteschat/client";
import { formatBytes } from "@agenteschat/client/lib/files";
import { whenAt } from "@agenteschat/client/lib/format";
import { runMessageLink } from "@agenteschat/client/lib/routine-view";
import {
  canChangeHookTrust,
  GROUP_BY_EXAMPLE,
  hookAccessKey,
  hookCurl,
  isRefusedHookCall,
} from "@agenteschat/client/lib/routines";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, TextInput } from "react-native";
import {
  confirmAction,
  fieldText,
  GROUPED_ROW,
  GroupedFooter,
  GroupedHeader,
  GroupedList,
  GroupedRow,
  SheetTitle,
  SkeletonList,
  useToast,
} from "@/ui";
import { router } from "@/ui/navigation";
import { chatHref } from "../links/logic";
import { CommandBlock, Gap } from "../settings/parts";
import { LoadFailed } from "../shared/FirstUse";
import { useColors, useMeId, useOrgId } from "../shared/hooks";
import { useSheet } from "../shared/SheetHost";
import { useFailed } from "./hooks";

/** The changes that break the services calling the address, each asked first: what stops working. */
const QUESTIONS = {
  address: {
    title: "routines.webhook.replaceTitle",
    text: "routines.webhook.replaceBody",
    action: "routines.webhook.replace",
  },
  secret: {
    title: "routines.webhook.newSecretTitle",
    text: "routines.webhook.newSecretBody",
    action: "routines.webhook.newSecret",
  },
  unsign: {
    title: "routines.webhook.removeSecretTitle",
    text: "routines.webhook.removeSecretBody",
    action: "routines.webhook.removeSecret",
  },
} as const;

/**
 * A webhook routine's address (ADR 0106), for who manages it: to copy, and to try. What the address takes and who may
 * call it open from it in a tray (`HookTray`).
 */
export function WebhookCard({ routine: r, runs }: { routine: Routine; runs: readonly RoutineRun[] }) {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const toast = useToast();
  const failed = useFailed();
  const sheet = useSheet();
  const hook = useRoutineHook(orgId, r.id);
  const action = useRoutineHookAction(orgId, r.id);
  const data = hook.data;
  // While the address loads, its rows' shape; if it can't, why, with Retry.
  if (!data) {
    return (
      <>
        <GroupedHeader>{t("routines.webhook.address")}</GroupedHeader>
        {hook.isError ? (
          <LoadFailed error={hook.error} onRetry={() => void hook.refetch()} />
        ) : (
          <SkeletonList rows={2} />
        )}
      </>
    );
  }
  const test = () =>
    action.mutate(r.active ? "test" : "onAndTest", {
      onSuccess: () => toast({ title: t("routines.webhook.tested"), icon: "send" }),
      onError: failed,
    });
  return (
    <>
      <GroupedHeader>{t("routines.webhook.address")}</GroupedHeader>
      <CommandBlock command={data.url} copiedTitle={t("routines.webhook.copied")} sensitive />
      <GroupedFooter>{t(hookAccessKey(r))}</GroupedFooter>
      <Gap />
      <GroupedList>
        <GroupedRow
          icon="send"
          label={t(r.active ? "routines.webhook.test" : "routines.webhook.turnOnAndTest")}
          disabled={action.isPending}
          onPress={test}
        />
        <GroupedRow
          icon="gear"
          label={t("common.more")}
          chevron
          onPress={() => sheet.open(<HookTray routine={r} data={data} runs={runs} />)}
        />
      </GroupedList>
    </>
  );
}

/**
 * The rest of an address: the signing secret (shown once, replaced or turned off), whose calls these are, the methods it
 * answers, how its calls wait for each other, an example of one, the latest ones, each opening the agent's message of the
 * run it went into, and a new address in its place (the old stops at once). `data`: as the page read it.
 */
function HookTray({
  routine: r,
  data: read,
  runs,
}: {
  routine: Routine;
  data: RoutineHook;
  runs: readonly RoutineRun[];
}) {
  const { t, i18n } = useTranslation();
  const orgId = useOrgId();
  const toast = useToast();
  const failed = useFailed();
  const data = useRoutineHook(orgId, r.id).data ?? read;
  const action = useRoutineHookAction(orgId, r.id);
  const save = useRoutineAction(orgId);
  const meId = useMeId();
  const [secret, setSecret] = useState<string | null>(null);
  const [pasting, setPasting] = useState(false);
  const run = (what: "address" | "secret" | "unsign") =>
    action.mutate(what, {
      onSuccess: (done) => {
        if (what === "address") toast({ title: t("routines.webhook.replaced"), icon: "check" });
        else setSecret(done.secret ?? null);
      },
      onError: failed,
    });
  // The methods the address answers: at least one stays on.
  const toggleMethod = (m: (typeof ROUTINE_HOOK_METHODS)[number]) => {
    const on = !data.methods.includes(m);
    const next = ROUTINE_HOOK_METHODS.filter((x) => (x === m ? on : data.methods.includes(x)));
    if (next.length === 0) return;
    save.mutate(
      { type: "update", id: r.id, patch: { trigger: { type: "webhook", methods: next } } },
      { onError: failed },
    );
  };
  // Only its creator turns trust on (the server's `requireTrustSetter`); whoever manages it turns it off.
  const trustable = canChangeHookTrust(r, meId);
  const ask = (what: keyof typeof QUESTIONS) =>
    confirmAction({
      title: t(QUESTIONS[what].title),
      text: t(QUESTIONS[what].text),
      action: t(QUESTIONS[what].action),
      onConfirm: () => run(what),
    });
  return (
    <>
      <SheetTitle title={t("routines.form.kind.webhook")} subtitle={t("routines.webhook.addressHelp")} />
      <GroupedHeader
        hint={{
          name: t("common.about", { label: t("routines.webhook.signature") }),
          text: t("routines.webhook.signedHelp"),
        }}
      >
        {t("routines.webhook.signature")}
      </GroupedHeader>
      <GroupedList>
        <GroupedRow
          icon="lock"
          label={t(data.signed ? "routines.webhook.newSecret" : "routines.webhook.addSecret")}
          disabled={action.isPending}
          onPress={() => (data.signed ? ask("secret") : run("secret"))}
        />
        <GroupedRow
          icon="key"
          label={t("routines.webhook.pasteSecret")}
          disabled={action.isPending}
          onPress={() => setPasting(!pasting)}
        />
        {data.signed ? (
          <GroupedRow
            icon="x"
            label={t("routines.webhook.removeSecret")}
            disabled={action.isPending}
            onPress={() => ask("unsign")}
          />
        ) : null}
      </GroupedList>
      {pasting ? (
        <PasteSecret
          routine={r}
          onDone={() => {
            setPasting(false);
            setSecret(null);
          }}
        />
      ) : null}
      <GroupedFooter>{t(data.signed ? "routines.webhook.signedOn" : "routines.webhook.signedOff")}</GroupedFooter>
      {secret && data.signed ? (
        <>
          <GroupedFooter>{t("routines.webhook.secretOnce")}</GroupedFooter>
          <CommandBlock command={secret} copiedTitle={t("routines.webhook.secretCopied")} sensitive />
        </>
      ) : null}

      <Gap />
      <GroupedList>
        <GroupedRow
          label={t("routines.webhook.trustedSwitch")}
          labelLines={0}
          hint={{
            name: t("common.about", { label: t("routines.webhook.trustedSwitch") }),
            text: t("routines.webhook.trustedSwitchHelp"),
          }}
          {...(trustable ? {} : { status: t("routines.webhook.trustedCreatorOnly") })}
          subLines={0}
          toggle={data.trusted}
          disabled={save.isPending || !trustable}
          onPress={() =>
            save.mutate(
              { type: "update", id: r.id, patch: { trigger: { type: "webhook", trusted: !data.trusted } } },
              { onError: failed },
            )
          }
        />
      </GroupedList>

      <GroupedHeader
        hint={{
          name: t("common.about", { label: t("routines.webhook.methods") }),
          text: t("routines.webhook.methodsHelp"),
        }}
      >
        {t("routines.webhook.methods")}
      </GroupedHeader>
      <GroupedList>
        {ROUTINE_HOOK_METHODS.map((m) => (
          <GroupedRow
            key={m}
            label={m}
            checked={data.methods.includes(m)}
            many
            disabled={save.isPending || (data.methods.length === 1 && data.methods.includes(m))}
            onPress={() => toggleMethod(m)}
          />
        ))}
      </GroupedList>

      <GroupBy routine={r} groupBy={data.groupBy} />

      <GroupedHeader>{t("routines.webhook.example")}</GroupedHeader>
      <CommandBlock
        command={hookCurl(
          data.url,
          data.signed ? (secret ?? t("routines.webhook.secretPlaceholder")) : null,
          data.methods,
        )}
        copiedTitle={t("routines.webhook.exampleCopied")}
        // The example carries the address, which starts the agent, and the signing secret while it is shown.
        sensitive
      />

      <GroupedHeader>{t("routines.webhook.calls")}</GroupedHeader>
      <GroupedList>
        {data.calls.map((call) => (
          <CallRow key={call.id} call={call} run={runs.find((x) => x.id === call.runId)} locale={i18n.language} />
        ))}
      </GroupedList>
      {data.calls.length === 0 ? <GroupedFooter>{t("routines.webhook.noCalls")}</GroupedFooter> : null}
      <Gap />
      <GroupedList>
        <GroupedRow
          icon="undo"
          label={t("routines.webhook.replace")}
          disabled={action.isPending}
          onPress={() => ask("address")}
        />
      </GroupedList>
    </>
  );
}

/**
 * "Group calls by", the web's field for the phone: a path into each call's data, saved when typing ends. Calls with
 * the same value run in order, others side by side; emptied, every call waits in one line.
 */
function GroupBy({ routine: r, groupBy }: { routine: Routine; groupBy: string | null }) {
  const { t } = useTranslation();
  const c = useColors();
  const orgId = useOrgId();
  const toast = useToast();
  const failed = useFailed();
  const save = useRoutineAction(orgId);
  const [path, setPath] = useState(groupBy ?? "");
  const submit = () => {
    if (path.trim() === (groupBy ?? "") || save.isPending) return;
    save.mutate(
      { type: "update", id: r.id, patch: { trigger: { type: "webhook", groupBy: path.trim() || null } } },
      {
        onSuccess: () => toast({ title: t("routines.webhook.groupBySaved"), icon: "check" }),
        onError: (error) => {
          setPath(groupBy ?? "");
          failed(error);
        },
      },
    );
  };
  return (
    <>
      <GroupedHeader
        hint={{
          name: t("common.about", { label: t("routines.webhook.groupBy") }),
          text: t("routines.webhook.groupByHelp"),
        }}
      >
        {t("routines.webhook.groupBy")}
      </GroupedHeader>
      <GroupedList>
        <TextInput
          value={path}
          onChangeText={setPath}
          onEndEditing={submit}
          onSubmitEditing={submit}
          placeholder={GROUP_BY_EXAMPLE}
          placeholderTextColor={c.faint}
          autoCapitalize="none"
          autoCorrect={false}
          maxLength={200}
          returnKeyType="done"
          editable={!save.isPending}
          accessibilityLabel={t("routines.webhook.groupBy")}
          style={[fieldText("callout"), styles.input, { color: c.ink }]}
        />
      </GroupedList>
      <GroupedFooter>
        {groupBy ? t("routines.webhook.groupByOn", { path: groupBy }) : t("routines.webhook.groupByOff")}
      </GroupedFooter>
    </>
  );
}

/** The service's own signing secret (Linear makes its own), the web's field for the phone: never shown back. */
function PasteSecret({ routine: r, onDone }: { routine: Routine; onDone: () => void }) {
  const { t } = useTranslation();
  const c = useColors();
  const orgId = useOrgId();
  const toast = useToast();
  const failed = useFailed();
  const action = useRoutineHookAction(orgId, r.id);
  const [value, setValue] = useState("");
  const submit = () => {
    if (!value.trim() || action.isPending) return;
    action.mutate(
      { paste: value.trim() },
      {
        onSuccess: () => {
          toast({ title: t("routines.webhook.secretPasted"), icon: "check" });
          onDone();
        },
        onError: failed,
      },
    );
  };
  return (
    <>
      <GroupedHeader>{t("routines.webhook.pasteLabel")}</GroupedHeader>
      <GroupedList>
        <TextInput
          value={value}
          onChangeText={setValue}
          onSubmitEditing={submit}
          secureTextEntry
          autoCapitalize="none"
          autoCorrect={false}
          maxLength={512}
          returnKeyType="done"
          editable={!action.isPending}
          accessibilityLabel={t("routines.webhook.pasteLabel")}
          style={[fieldText("callout"), styles.input, { color: c.ink }]}
        />
        <GroupedRow
          icon="check"
          label={t("common.save")}
          disabled={!value.trim() || action.isPending}
          onPress={submit}
        />
      </GroupedList>
    </>
  );
}

/** One call: how it ended, its size, Teste, when; it opens the agent's message of its run when there is one. */
function CallRow({ call, run, locale }: { call: RoutineHookCall; run: RoutineRun | undefined; locale: string }) {
  const { t } = useTranslation();
  const sheet = useSheet();
  const link = run ? runMessageLink(run) : null;
  const href = link ? chatHref(link.channelId, link.threadId) : null;
  const sub = [
    ...(call.bytes > 0 ? [formatBytes(locale, call.bytes)] : []),
    ...(call.test ? [t("routines.webhook.callTest")] : []),
    ...(href ? [t("routines.openInChat")] : []),
  ].join(" · ");
  return (
    <GroupedRow
      icon={isRefusedHookCall(call.outcome) ? "x" : "check"}
      label={t(`routines.webhook.outcome.${call.outcome}`)}
      {...(sub ? { sub } : {})}
      value={whenAt(t, locale, call.at)}
      chevron={Boolean(href)}
      {...(href ? { onPress: () => sheet.close(() => router.push(href)) } : {})}
    />
  );
}

const styles = StyleSheet.create({
  input: { minHeight: GROUPED_ROW.minHeight, paddingHorizontal: GROUPED_ROW.padX, paddingVertical: GROUPED_ROW.padY },
});
