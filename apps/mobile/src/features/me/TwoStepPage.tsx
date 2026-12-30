import { ApiError, keys, useApi, useMe, useTwoStep } from "@agenteschat/client";
import {
  errorCode,
  errorText,
  REAUTH_PASSWORD,
  REAUTH_SIGN_IN,
  TWO_STEP_CONFIRM_EMAIL,
} from "@agenteschat/client/lib/errors";
import { CODE_LENGTH, typedCode } from "@agenteschat/client/lib/join-requests";
import { isTwoStepCode, keyGroups, twoStepDay } from "@agenteschat/client/lib/two-step";
import { useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Linking, Share, StyleSheet, type TextInputProps, View } from "react-native";
import { serverUrl } from "@/lib/server";
import { useOrg } from "@/providers/org";
import {
  Button,
  fonts,
  GroupedFooter,
  GroupedHeader,
  GroupedList,
  GroupedRow,
  GroupedTextField,
  haptics,
  Text,
  useToast,
} from "@/ui";
import { SPACE } from "@/ui/rhythm";
import { openOwnPage } from "../ai/parts";
import { sendConfirmationLink } from "../onboarding/ConfirmEmail";
import { Gap, Lead, ResendCode } from "../settings/parts";
import { LoadFailed } from "../shared/FirstUse";
import { copyText, goBack } from "../shared/parts";
import { Page } from "./parts";

/**
 * Two-step sign-in, pushed over Conta (ADR 0352), as the web's Sua conta. Off: the authenticator app opens with the key,
 * its first 6 digits turn it on, and the recovery codes show this once. On: new recovery codes, or off again, each with
 * a code. One about to go off (somebody said the app and the codes are lost) is kept on from here.
 */
export function TwoStepPage() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const state = useTwoStep();
  const [codes, setCodes] = useState<string[] | null>(null);
  const changed = () => qc.invalidateQueries({ queryKey: keys.me });
  if (codes)
    return (
      <Codes
        codes={codes}
        // Only now does the app hear it is on: a workspace that asks for it opens then, never over the codes. Heard
        // before the page leaves, or that workspace's screen would show again for a moment.
        onSaved={() => void changed().finally(goBack)}
      />
    );
  if (!state.data)
    return (
      <Page title={t("twoStep.title")}>
        {state.isError ? <LoadFailed error={state.error} onRetry={() => void state.refetch()} /> : null}
      </Page>
    );
  return state.data.on ? (
    <Manage {...state.data} onCodes={setCodes} onChanged={changed} />
  ) : (
    <SetUp onCodes={setCodes} />
  );
}

/** Its label over it: "Code from the app, or a recovery code" is several lines beside it. */
function CodeField({ label, ...field }: { label: string } & Omit<TextInputProps, "ref">) {
  return (
    <GroupedTextField
      label={label}
      stacked
      autoCapitalize="none"
      autoCorrect={false}
      spellCheck={false}
      returnKeyType="done"
      autoFocus
      {...field}
    />
  );
}
const DIGITS: TextInputProps = {
  keyboardType: "number-pad",
  textContentType: "oneTimeCode",
  autoComplete: "one-time-code",
};

/** Proof that it's them (after 10 minutes signed in), the key for the app, and its first code. */
function SetUp({ onCodes }: { onCodes: (codes: string[]) => void }) {
  const { t } = useTranslation();
  const api = useApi();
  const toast = useToast();
  const { orgId } = useOrg();
  const email = useMe().data?.user.email ?? "";
  const [made, setMade] = useState<{ uri: string; secret: string } | null>(null);
  const [asks, setAsks] = useState<"password" | "code" | "web" | null>(null);
  const [typed, setTyped] = useState("");
  const [resendAt, setResendAt] = useState(0);
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState<unknown>(null);
  const [error, setError] = useState<string | null>(null);

  const mail = async () => {
    try {
      const sent = await api.account.sendTwoStepCode();
      setResendAt(Date.now() + sent.resendIn * 1000);
    } catch (e) {
      const wait = e instanceof ApiError && e.code === "reauth.code_wait" ? Number(e.params?.retryIn) : 0;
      if (wait > 0) setResendAt(Date.now() + wait * 1000);
      else setError(errorText(t, e));
    }
  };
  const start = async (proof: { password?: string; code?: string } = {}) => {
    setSending(true);
    setError(null);
    setFailed(null);
    try {
      setMade(await api.account.startTwoStep(proof));
      setTyped("");
    } catch (e) {
      const code = errorCode(e) ?? "";
      const tried = proof.password !== undefined || proof.code !== undefined;
      if (code === REAUTH_SIGN_IN) setAsks("web");
      else if (code === REAUTH_PASSWORD) setAsks("password");
      else if (code.startsWith("reauth.code")) setAsks("code");
      else if (!tried) return setFailed(e);
      if (tried) {
        haptics.warning();
        setTyped("");
        setError(errorText(t, e));
      } else if (code === "reauth.code") await mail();
    } finally {
      setSending(false);
    }
  };
  const confirm = async (code: string) => {
    setSending(true);
    setError(null);
    try {
      const { codes } = await api.account.confirmTwoStep(code);
      haptics.success();
      onCodes(codes);
    } catch (e) {
      haptics.warning();
      setTyped("");
      setError(errorText(t, e));
    } finally {
      setSending(false);
    }
  };
  // Asked once, as the page opens: a fresh sign-in is proof enough.
  // biome-ignore lint/correctness/useExhaustiveDependencies: once
  useEffect(() => void start(), []);

  const newLink = async () => {
    setSending(true);
    const refused = await sendConfirmationLink(t, email);
    setSending(false);
    toast(refused ? { title: refused, icon: "x" } : { title: t("auth.newLinkSent", { email }) });
  };

  const digits = made !== null || asks === "code";
  const ready = digits ? typed.length === CODE_LENGTH : typed.length > 0;
  const next = () => {
    if (!ready || sending) return;
    if (made) void confirm(typed);
    else void start(asks === "password" ? { password: typed } : { code: typed });
  };
  const type = (value: string) => {
    setTyped(digits ? typedCode(value) : value);
    setError(null);
  };
  let body: ReactNode = null;
  if (made)
    body = (
      <>
        <Lead>{t("twoStep.scan")}</Lead>
        <Gap />
        <GroupedList>
          <GroupedRow
            icon="lock"
            label={t("twoStep.openApp")}
            chevron
            onPress={() => void Linking.openURL(made.uri).catch(() => toast({ title: t("mobile.me.twoStep.noApp") }))}
          />
          <GroupedRow
            icon="copy"
            label={t("twoStep.typeKey")}
            sub={keyGroups(made.secret)}
            subLines={0}
            onPress={() =>
              void copyText(made.secret, {
                sensitive: true,
                confirm: () => toast({ title: t("common.copied"), icon: "check" }),
              })
            }
          />
        </GroupedList>
        <Gap />
        <GroupedList>
          <CodeField key="app" label={t("twoStep.code")} {...DIGITS} value={typed} onChangeText={type} />
        </GroupedList>
      </>
    );
  else if (asks === "password")
    body = (
      <>
        <Gap />
        <GroupedList>
          <CodeField
            key="password"
            label={t("proof.password")}
            secureTextEntry
            textContentType="password"
            autoComplete="current-password"
            value={typed}
            onChangeText={type}
            onSubmitEditing={next}
          />
        </GroupedList>
      </>
    );
  else if (asks === "code")
    body = (
      <>
        <Gap />
        <GroupedList>
          <CodeField key="mail" label={t("proof.code")} {...DIGITS} value={typed} onChangeText={type} />
        </GroupedList>
        <GroupedFooter>{t("proof.sent", { email })}</GroupedFooter>
        <ResendCode resendAt={resendAt} disabled={sending} onPress={() => void mail()} />
      </>
    );
  else if (asks === "web")
    body = (
      <>
        <GroupedFooter>{t("errors.reauth.signIn")}</GroupedFooter>
        <Button
          variant="secondary"
          label={t("mobile.me.account.emailWeb")}
          onPress={() => openOwnPage(`${serverUrl()}/org/${orgId}/settings/account?account=two-step`)}
        />
      </>
    );
  else if (errorCode(failed) === TWO_STEP_CONFIRM_EMAIL)
    body = (
      <>
        <Lead>{t("auth.confirm.lead", { email })}</Lead>
        <Gap />
        <Button
          variant="primary"
          wide
          label={t("auth.sendNewLink")}
          loading={sending}
          disabled={sending}
          onPress={() => void newLink()}
        />
      </>
    );
  else if (failed) body = <LoadFailed error={failed} onRetry={() => void start()} />;
  return (
    <Page
      title={t("twoStep.title")}
      locked={sending}
      {...(made || asks === "password" || asks === "code"
        ? {
            action: {
              label: t(made ? "twoStep.turnOn" : "common.continue"),
              disabled: sending || !ready,
              onPress: next,
            },
          }
        : {})}
    >
      {body}
      {error ? <GroupedFooter wrong>{error}</GroupedFooter> : null}
    </Page>
  );
}

/** The recovery codes, this once: copied, or shared to where the person keeps such things. */
function Codes({ codes, onSaved }: { codes: string[]; onSaved: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const text = codes.join("\n");
  return (
    <Page
      title={t("twoStep.codesTitle")}
      footer={<Button variant="primary" wide label={t("twoStep.saved")} onPress={onSaved} />}
    >
      <Lead>{t("twoStep.codesText")}</Lead>
      <Gap />
      <GroupedList>
        <View style={styles.codes}>
          {codes.map((code) => (
            <Text key={code} variant="callout" selectable style={styles.code}>
              {code}
            </Text>
          ))}
        </View>
      </GroupedList>
      <Gap />
      <GroupedList>
        <GroupedRow
          icon="copy"
          label={t("common.copy")}
          onPress={() =>
            void copyText(text, {
              sensitive: true,
              confirm: () => toast({ title: t("common.copied"), icon: "check" }),
            })
          }
        />
        <GroupedRow
          icon="share"
          label={t("mobile.me.twoStep.share")}
          onPress={() => void Share.share({ message: text }).catch(() => undefined)}
        />
      </GroupedList>
    </Page>
  );
}

/** On: what is left of the recovery codes, and what a code may change. */
function Manage({
  codesLeft,
  offAt,
  onCodes,
  onChanged,
}: {
  codesLeft: number;
  offAt: string | null;
  onCodes: (codes: string[]) => void;
  onChanged: () => Promise<unknown>;
}) {
  const { t, i18n } = useTranslation();
  const api = useApi();
  const toast = useToast();
  const [doing, setDoing] = useState<"codes" | "off" | null>(null);
  const [code, setCode] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (work: () => Promise<void>) => {
    if (sending) return;
    setSending(true);
    setError(null);
    try {
      await work();
    } catch (e) {
      haptics.warning();
      setCode("");
      setError(errorText(t, e));
    } finally {
      setSending(false);
    }
  };
  const change = () =>
    run(async () => {
      if (doing === "codes") return onCodes((await api.account.newRecoveryCodes(code)).codes);
      await api.account.turnTwoStepOff(code);
      await onChanged();
      toast({ title: t("twoStep.turnedOff") });
      goBack();
    });
  if (!doing)
    return (
      <Page title={t("twoStep.title")} locked={sending}>
        {offAt ? (
          <>
            <Lead>{t("twoStep.ending", { day: twoStepDay(i18n.language, offAt) })}</Lead>
            <Gap />
            <Button
              variant="primary"
              label={t("twoStep.keep")}
              loading={sending}
              onPress={() =>
                void run(async () => {
                  await api.account.keepTwoStep();
                  await onChanged();
                  toast({ title: t("twoStep.kept"), icon: "check" });
                })
              }
            />
          </>
        ) : null}
        <GroupedHeader>{t("twoStep.codesLeft", { count: codesLeft })}</GroupedHeader>
        <GroupedList>
          <GroupedRow label={t("twoStep.newCodes")} chevron onPress={() => setDoing("codes")} />
          <GroupedRow label={t("twoStep.turnOff")} danger onPress={() => setDoing("off")} />
        </GroupedList>
        {error ? <GroupedFooter wrong>{error}</GroupedFooter> : null}
      </Page>
    );
  return (
    <Page
      title={t(doing === "off" ? "twoStep.turnOff" : "twoStep.newCodes")}
      action={{
        label: t(doing === "off" ? "twoStep.turnOff" : "common.continue"),
        disabled: sending || !isTwoStepCode(code),
        onPress: () => void change(),
      }}
      locked={sending}
    >
      <Gap />
      <GroupedList>
        <CodeField
          label={t("twoStep.anyCode")}
          value={code}
          autoComplete="one-time-code"
          autoCapitalize="characters"
          onChangeText={(value) => {
            setCode(value);
            setError(null);
          }}
        />
      </GroupedList>
      {error ? <GroupedFooter wrong>{error}</GroupedFooter> : null}
      <Button
        variant="ghost"
        size="sm"
        label={t("common.cancel")}
        onPress={() => {
          setDoing(null);
          setCode("");
          setError(null);
        }}
      />
    </Page>
  );
}

const styles = StyleSheet.create({
  codes: {
    flexDirection: "row",
    flexWrap: "wrap",
    paddingVertical: SPACE[4],
    rowGap: SPACE[2],
  },
  code: { width: "50%", textAlign: "center", fontFamily: fonts.mono },
});
