import { useAuthConfig } from "@agenteschat/client";
import { authErrorText, emailCodeRefusalText } from "@agenteschat/client/lib/errors";
import { CODE_LENGTH, typedCode } from "@agenteschat/client/lib/join-requests";
import { isRecoveryCode, twoStepDay, twoStepOver } from "@agenteschat/client/lib/two-step";
import { Button, Checkbox, Icon, Input, Locked } from "@agenteschat/ui";
import { type FormEvent, type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import type { AuthResult } from "@/auth/client";
import { useAuth } from "@/auth/context";
import { AgentAvatar } from "@/components/AgentAvatar";

type View = "app" | "recovery" | "lost" | "lostCode" | "lostDone";

/**
 * The second step of a sign-in (ADR 0352), in place of the sign-in's form once the password, or the emailed code, was
 * right: the authenticator app's code, else a recovery code, else, with both lost, a code by e-mail that turns two-step
 * sign-in off 7 days later. `onDone`: signed in. `onStartOver`: back to the password, with why when the sign-in ran out.
 */
export function SecondStep({ onDone, onStartOver }: { onDone: () => void; onStartOver: (why?: string) => void }) {
  const { t, i18n } = useTranslation();
  const auth = useAuth();
  const emails = useAuthConfig().data?.passwordReset === true;
  const [view, setView] = useState<View>("app");
  const [code, setCode] = useState("");
  const [remember, setRemember] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [offAt, setOffAt] = useState<string | null>(null);
  const go = (next: View) => {
    setView(next);
    setCode("");
    setError(null);
  };
  const refused = (result: Extract<AuthResult, { ok: false }>) => {
    if (twoStepOver(result.code)) return onStartOver(t("twoStep.signIn.startOver"));
    setCode("");
    setError(emailCodeRefusalText(t, result) ?? authErrorText(t, result));
  };
  const run = async (work: () => Promise<void>) => {
    if (pending) return;
    setPending(true);
    setError(null);
    await work().finally(() => setPending(false));
  };
  const enter = () =>
    run(async () => {
      const result = await auth.twoStep({ code: code.trim(), recovery: view === "recovery", remember });
      if (result.ok) onDone();
      else refused(result);
    });
  const lost = (typed?: string) =>
    run(async () => {
      const result = await auth.twoStepLost(typed);
      if (result.ok && result.offAt) {
        setOffAt(result.offAt);
        go("lostDone");
      } else if (result.ok || result.code === "reauth.code_wait") go("lostCode");
      else refused(result);
    });
  const digits = view === "app" || view === "lostCode";
  const ready = digits ? code.length === CODE_LENGTH : view === "recovery" ? isRecoveryCode(code) : false;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!ready || pending) return;
    void (view === "lostCode" ? lost(code) : enter());
  };
  const words: Record<View, [string, string?]> = {
    app: [t("twoStep.signIn.title"), t("twoStep.signIn.lead")],
    recovery: [t("twoStep.signIn.recoveryTitle"), t("twoStep.signIn.recoveryLead")],
    lost: [t("twoStep.signIn.lostTitle"), t(emails ? "twoStep.signIn.lostLead" : "twoStep.signIn.lostNoEmail")],
    lostCode: [t("auth.flow.emailCode"), t("auth.flow.emailCodeLead")],
    lostDone: [
      t("twoStep.signIn.doneTitle", { day: offAt ? twoStepDay(i18n.language, offAt) : "" }),
      t("twoStep.signIn.doneLead"),
    ],
  };
  const [title, lead] = words[view];
  const quiet = (label: string, onClick: () => void): ReactNode => (
    <Button type="button" variant="link" className="auth__quiet" onClick={onClick}>
      {label}
    </Button>
  );
  return (
    <form className="auth__form" onSubmit={submit} noValidate>
      <header className="auth__ask">
        <AgentAvatar name="agentes.chat" size="lg" state={pending ? "writing" : undefined} />
        <div className="auth__bubble" key={view} aria-live="polite">
          <h1 className="auth__title">{title}</h1>
          {lead && <p className="auth__lead">{lead}</p>}
        </div>
      </header>
      <div className="auth__step" key={view}>
        <Locked when={pending}>
          {(digits || view === "recovery") && (
            <div className="auth__field">
              <Input
                className="auth__big ac-input--code"
                aria-label={
                  view === "app"
                    ? t("twoStep.code")
                    : view === "recovery"
                      ? t("twoStep.signIn.recoveryLabel")
                      : t("auth.flow.emailCodeLabel")
                }
                placeholder={digits ? "0".repeat(CODE_LENGTH) : "ABCD-EFGH"}
                inputMode={digits ? "numeric" : "text"}
                autoComplete="one-time-code"
                autoCapitalize={digits ? undefined : "characters"}
                spellCheck={false}
                maxLength={digits ? undefined : 16}
                value={code}
                onChange={(e) => {
                  setCode(digits ? typedCode(e.target.value) : e.target.value.toUpperCase());
                  setError(null);
                }}
                invalid={error !== null}
                autoFocus
              />
            </div>
          )}
          {(view === "app" || view === "recovery") && (
            <span className="row auth__remember">
              <Checkbox id="two-step-remember" checked={remember} onCheckedChange={setRemember} />
              <label htmlFor="two-step-remember">{t("twoStep.signIn.remember")}</label>
            </span>
          )}
          {error && (
            <p className="auth__error ac-iconline" role="alert">
              <Icon name="alert" size={14} />
              {error}
            </p>
          )}
          {(digits || view === "recovery") && (
            <Button type="submit" variant="primary" size="lg" block kbd={["↵"]} loading={pending} disabled={!ready}>
              {t(view === "lostCode" ? "twoStep.signIn.turnOff" : "auth.signIn")}
            </Button>
          )}
          {view === "app" && quiet(t("twoStep.signIn.useRecovery"), () => go("recovery"))}
          {view === "recovery" && (
            <>
              {quiet(t("twoStep.signIn.useApp"), () => go("app"))}
              {quiet(t("twoStep.signIn.lost"), () => go("lost"))}
            </>
          )}
          {view === "lost" && emails && (
            <Button type="button" variant="primary" size="lg" block loading={pending} onClick={() => void lost()}>
              {t("auth.flow.sendCode")}
            </Button>
          )}
          {(view === "lost" || view === "lostCode") && quiet(t("auth.flow.back"), () => go("recovery"))}
          {view === "lostDone" && (
            <Button type="button" variant="primary" size="lg" block onClick={() => onStartOver()}>
              {t("auth.flow.backToSignIn")}
            </Button>
          )}
        </Locked>
      </div>
    </form>
  );
}
