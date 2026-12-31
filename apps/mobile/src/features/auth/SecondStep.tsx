import { useAuthConfig } from "@agenteschat/client";
import { CODE_LENGTH, CODE_RESEND_MS, typedCode } from "@agenteschat/client/lib/join-requests";
import { isRecoveryCode, twoStepDay, twoStepOver } from "@agenteschat/client/lib/two-step";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { View } from "react-native";
import { authClient } from "@/lib/auth";
import { AuthField } from "@/ui/auth/AuthField";
import { AuthScaffold } from "@/ui/auth/AuthScaffold";
import { Shake } from "@/ui/auth/Shake";
import { Button } from "@/ui/Button";
import { haptics } from "@/ui/haptics";
import { Locked } from "@/ui/Locked";
import { refusalOf } from "./human-check";
import { ResendLine } from "./InviteSteps";
import { ErrorLine } from "./invite-parts";
import { refusalWords, thrownWords } from "./SignInStages";
import { Quiet } from "./sign-in-parts";

type Stage = "app" | "recovery" | "lost" | "lostCode" | "lostDone";

/**
 * The second step of a sign-in (ADR 0352), once the password or the emailed code was right: the authenticator app's
 * code, else a recovery code, else, with both lost, a code by e-mail that turns two-step sign-in off 7 days later, as on
 * the web. It offers no "remember this device": the phone keeps its session, and signing out forgets the server's
 * cookies. `onDone`: signed in. `onStartOver`: back to the password.
 */
export function SecondStep({ onDone, onStartOver }: { onDone: () => void; onStartOver: () => void }) {
  const { t, i18n } = useTranslation();
  const emails = useAuthConfig().data?.passwordReset === true;
  const [view, setView] = useState<Stage>("app");
  const [code, setCode] = useState("");
  const [pending, setPending] = useState(false);
  const [wrong, setWrong] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [offAt, setOffAt] = useState<string | null>(null);
  const [resendAt, setResendAt] = useState(0);
  // The sign-in that waited ran out: nothing typed here works any more.
  const [over, setOver] = useState(false);
  const go = (next: Stage) => {
    setView(next);
    setCode("");
    setError(null);
    setWrong(false);
  };

  /** Asks the server; its answer's data, or null once a refusal is on screen. */
  const ask = async (path: string, body: Record<string, unknown>) => {
    setPending(true);
    setError(null);
    try {
      const answer = await authClient().$fetch<{ offAt?: string | null }>(path, { method: "POST", body });
      const refused = refusalOf(answer);
      if (!refused) return answer.data ?? {};
      // A code went out a moment ago: that one is still good.
      if (refused.code === "reauth.code_wait") return {};
      haptics.warning();
      setCode("");
      setWrong(true);
      setOver(twoStepOver(refused.code));
      setError(refusalWords(t, refused));
    } catch (e) {
      setError(thrownWords(t, e));
    } finally {
      setPending(false);
    }
    return null;
  };
  const enter = async (typed: string) => {
    const path = view === "recovery" ? "/two-factor/verify-backup-code" : "/two-factor/verify-totp";
    if (!(await ask(path, { code: typed }))) return;
    haptics.success();
    onDone();
  };
  const lost = async (typed?: string) => {
    const answer = await ask("/two-factor/lost", typed ? { code: typed } : {});
    if (!answer) return;
    if (answer.offAt) {
      setOffAt(answer.offAt);
      return go("lostDone");
    }
    go("lostCode");
    setResendAt(Date.now() + CODE_RESEND_MS);
  };

  if (over)
    return (
      <AuthScaffold title={t("twoStep.signIn.startOver")}>
        <Button variant="primary" wide label={t("auth.flow.backToSignIn")} onPress={onStartOver} />
      </AuthScaffold>
    );
  if (view === "lostDone")
    return (
      <AuthScaffold
        title={t("twoStep.signIn.doneTitle", { day: offAt ? twoStepDay(i18n.language, offAt) : "" })}
        subtitle={t("twoStep.signIn.doneLead")}
      >
        <Button variant="primary" wide label={t("auth.flow.backToSignIn")} onPress={onStartOver} />
      </AuthScaffold>
    );
  if (view === "lost")
    return (
      <AuthScaffold
        title={t("twoStep.signIn.lostTitle")}
        subtitle={t(emails ? "twoStep.signIn.lostLead" : "twoStep.signIn.lostNoEmail")}
        agentMode={pending ? "run" : "idle"}
      >
        <ErrorLine error={error} />
        <View style={{ gap: 8 }}>
          {emails ? (
            <Button
              variant="primary"
              wide
              label={t("auth.flow.sendCode")}
              loading={pending}
              onPress={() => void lost()}
            />
          ) : null}
          <Locked when={pending}>
            <Quiet label={t("auth.flow.back")} onPress={() => go("recovery")} />
          </Locked>
        </View>
      </AuthScaffold>
    );

  const recovery = view === "recovery";
  const label = recovery
    ? t("twoStep.signIn.recoveryLabel")
    : t(view === "app" ? "twoStep.code" : "auth.flow.emailCodeLabel");
  const send = (typed: string) => void (view === "lostCode" ? lost(typed) : enter(typed));
  const ready = recovery ? isRecoveryCode(code) : code.length === CODE_LENGTH;
  const typedIn = (value: string) => {
    if (pending) return;
    const next = recovery ? value.toUpperCase() : typedCode(value);
    setCode(next);
    setError(null);
    setWrong(false);
    // Six digits are sent as soon as they are all in, as every code here is.
    if (!recovery && next.length === CODE_LENGTH) send(next);
  };
  return (
    <AuthScaffold
      title={t(
        recovery ? "twoStep.signIn.recoveryTitle" : view === "app" ? "twoStep.signIn.title" : "auth.flow.emailCode",
      )}
      subtitle={t(
        recovery ? "twoStep.signIn.recoveryLead" : view === "app" ? "twoStep.signIn.lead" : "auth.flow.emailCodeLead",
      )}
      agentMode={pending ? "run" : "idle"}
      expression={wrong ? "cross" : undefined}
    >
      <Locked when={pending} keepKeyboard>
        <Shake when={wrong}>
          <AuthField
            key={view}
            code
            value={code}
            onChangeText={typedIn}
            placeholder={recovery ? "ABCD-EFGH" : label}
            accessibilityLabel={label}
            accessibilityState={{ busy: pending }}
            keyboardType={recovery ? "default" : "number-pad"}
            autoCapitalize="characters"
            autoCorrect={false}
            textContentType="oneTimeCode"
            autoComplete="one-time-code"
            returnKeyType="done"
            onSubmitEditing={() => {
              if (ready && !pending) send(code);
            }}
            autoFocus
          />
        </Shake>
      </Locked>
      <ErrorLine error={error} />
      {view === "lostCode" ? (
        <ResendLine resendAt={resendAt} hidden={pending} onResend={() => void lost()} />
      ) : (
        <>
          <Button
            variant="primary"
            wide
            label={t("auth.signIn")}
            loading={pending}
            disabled={!ready}
            onPress={() => send(code)}
          />
          <Locked when={pending} keepKeyboard style={{ gap: 8 }}>
            <Quiet
              label={t(recovery ? "twoStep.signIn.useApp" : "twoStep.signIn.useRecovery")}
              onPress={() => go(recovery ? "app" : "recovery")}
            />
            {recovery ? <Quiet label={t("twoStep.signIn.lost")} onPress={() => go("lost")} /> : null}
          </Locked>
        </>
      )}
    </AuthScaffold>
  );
}
