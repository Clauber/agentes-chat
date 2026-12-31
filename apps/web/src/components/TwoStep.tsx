import { keys, useKeepTwoStep, useMe, useTwoStep } from "@agenteschat/client";
import { formatTimeLeft } from "@agenteschat/client/lib/actions";
import {
  errorCode,
  errorText,
  REAUTH_PASSWORD,
  REAUTH_SIGN_IN,
  TWO_STEP_CONFIRM_EMAIL,
} from "@agenteschat/client/lib/errors";
import { CODE_LENGTH, typedCode } from "@agenteschat/client/lib/join-requests";
import { isTwoStepCode, keyGroups, twoStepDay } from "@agenteschat/client/lib/two-step";
import {
  Alert,
  Button,
  Dialog,
  DialogBody,
  DialogFooter,
  Field,
  InfoHint,
  Input,
  Locked,
  QrCode,
  SettingRow,
  SettingRows,
  SwapLabel,
  useNow,
} from "@agenteschat/ui";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useApi } from "@/api/context";
import { saveBlob } from "@/components/artifacts/fileSaver";
import { useResend } from "@/components/ConfirmEmail";
import { useCopied } from "@/components/invite/copied";
import { ErrorState, LoadingList } from "@/components/Loading";
import { useSignInAgain } from "@/hooks/useSignInAgain";
import { useToast } from "@/lib/toast";
import "./two-step.css";

/**
 * Two-step sign-in (Settings › Your account, ADR 0352). Off: an authenticator app scans the code, its first 6 digits
 * turn it on, and the recovery codes show this once. On: new recovery codes, or off again, each with a code. One about
 * to go off (somebody said the app and the codes are lost) is kept on from here.
 */
export function TwoStepDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const state = useTwoStep(open);
  // The codes just made: shown until closed, whatever the state read meanwhile says.
  const [codes, setCodes] = useState<string[] | null>(null);
  const changed = useChanged();
  useEffect(() => {
    if (open) setCodes(null);
  }, [open]);
  // Only now does the app hear it is on: a workspace that asks for it lets the person in, and the codes would be gone.
  const close = () => {
    if (codes) void changed();
    onClose();
  };
  let body: ReactNode;
  if (codes) body = <RecoveryCodes codes={codes} onClose={close} />;
  else if (!state.data)
    body = (
      <DialogBody>
        {state.isError ? (
          <ErrorState error={state.error} onRetry={() => void state.refetch()} />
        ) : (
          <LoadingList count={3} avatar={false} />
        )}
      </DialogBody>
    );
  else if (state.data.on)
    body = <Manage codesLeft={state.data.codesLeft} offAt={state.data.offAt} onCodes={setCodes} onClose={onClose} />;
  else body = <SetUp onCodes={setCodes} onClose={onClose} />;
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && close()}
      title={t(codes ? "twoStep.codesTitle" : "twoStep.title")}
      closeLabel={t("common.close")}
      size="sm"
    >
      {open && body}
    </Dialog>
  );
}

/** What a change to it leaves old: the row, `GET /me` (a workspace that asks for it lets the person in). */
function useChanged() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: keys.me });
}

/** Proof that it's them (after 10 minutes signed in), the app's code to scan, and its first code. */
function SetUp({ onCodes, onClose }: { onCodes: (codes: string[]) => void; onClose: () => void }) {
  const { t } = useTranslation();
  const api = useApi();
  const email = useMe().data?.user.email ?? "";
  const signInAgain = useSignInAgain(email);
  const newLink = useResend(email);
  const [typed, setTyped] = useState("");
  const [resendAt, setResendAt] = useState(0);
  const [copied, copy] = useCopied();
  const start = useMutation({
    mutationFn: (proof: { password?: string; code?: string }) => api.account.startTwoStep(proof),
    meta: { silent: true },
    onSuccess: () => setTyped(""),
    onError: (e, proof) => {
      if (errorCode(e) === "reauth.code" && !proof.code) mail.mutate();
    },
  });
  const mail = useMutation({
    mutationFn: () => api.account.sendTwoStepCode(),
    meta: { silent: true },
    onSuccess: (sent) => setResendAt(Date.now() + sent.resendIn * 1000),
  });
  const confirm = useMutation({
    mutationFn: (code: string) => api.account.confirmTwoStep(code),
    meta: { silent: true },
    onSuccess: ({ codes }) => onCodes(codes),
    onError: () => setTyped(""),
  });
  // Asked once, as the dialog opens: a fresh sign-in is proof enough.
  const { mutate } = start;
  useEffect(() => mutate({}), [mutate]);
  const left = Math.max(0, resendAt - Date.now());
  useNow(left > 0 ? 1000 : false);

  const why = start.error ? (errorCode(start.error) ?? "") : null;
  const asks = why === REAUTH_PASSWORD ? "password" : why?.startsWith("reauth.code") ? "code" : null;
  const tried = start.variables?.password !== undefined || start.variables?.code !== undefined;
  const pending = start.isPending || confirm.isPending;
  if (!start.data && !asks && start.isPending)
    return (
      <DialogBody>
        <LoadingList count={3} avatar={false} />
      </DialogBody>
    );
  if (why === REAUTH_SIGN_IN)
    return (
      <>
        <DialogBody>
          <p>{t("errors.reauth.signIn")}</p>
        </DialogBody>
        <DialogFooter>
          <Button onClick={onClose}>{t("common.cancel")}</Button>
          <Button variant="primary" onClick={() => void signInAgain()}>
            {t("proof.signInButton")}
          </Button>
        </DialogFooter>
      </>
    );
  if (why === TWO_STEP_CONFIRM_EMAIL)
    return (
      <>
        <DialogBody>
          <p>{t("auth.confirm.lead", { email })}</p>
        </DialogBody>
        <DialogFooter>
          <Button onClick={onClose}>{t("common.cancel")}</Button>
          <Button
            variant="primary"
            loading={newLink.isPending}
            disabled={newLink.isPending}
            onClick={() => newLink.mutate()}
          >
            {t("auth.sendNewLink")}
          </Button>
        </DialogFooter>
      </>
    );
  if (!start.data && !asks)
    return (
      <DialogBody>
        <ErrorState error={start.error} onRetry={() => start.mutate({})} />
      </DialogBody>
    );
  const secret = start.data;
  const ready = asks === "password" && !secret ? typed.length > 0 : typed.length === CODE_LENGTH;
  const failure = secret ? confirm.error : tried ? start.error : mail.error;
  return (
    <form
      style={{ display: "contents" }}
      onSubmit={(e) => {
        e.preventDefault();
        if (!ready || pending) return;
        if (secret) confirm.mutate(typed);
        else start.mutate(asks === "password" ? { password: typed } : { code: typed });
      }}
    >
      <Locked when={pending}>
        <DialogBody>
          {secret ? (
            <>
              <p className="ac-hintline">
                <span>{t("twoStep.scan")}</span>
                <InfoHint name={t("common.about", { label: t("twoStep.title") })}>{t("twoStep.about")}</InfoHint>
              </p>
              <div className="two-step__scan">
                <div className="phone-code__qr">
                  <QrCode text={secret.uri} label={t("twoStep.qr")} />
                </div>
                <div className="two-step__app">
                  <Button asChild block>
                    <a href={secret.uri}>{t("twoStep.openApp")}</a>
                  </Button>
                </div>
              </div>
              <Field
                group
                label={t("twoStep.typeKey")}
                id="two-step-key"
                labelAside={
                  <Button variant="link" onClick={() => copy("key", secret.secret)}>
                    {t(copied === "key" ? "common.copied" : "common.copy")}
                  </Button>
                }
              >
                <p className="two-step__key" data-private="">
                  {keyGroups(secret.secret)}
                </p>
              </Field>
              <Field
                key="app"
                label={t("twoStep.code")}
                id="two-step-code"
                error={failure ? errorText(t, failure) : undefined}
              >
                <DigitsInput value={typed} onChange={setTyped} />
              </Field>
            </>
          ) : asks === "password" ? (
            <Field
              label={t("proof.password")}
              id="two-step-password"
              error={failure ? errorText(t, failure) : undefined}
            >
              <Input
                type="password"
                autoComplete="current-password"
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                autoFocus
              />
            </Field>
          ) : (
            <Field
              key="mail"
              label={t("proof.code")}
              id="two-step-mailed"
              example={t("proof.sent", { email })}
              error={failure ? errorText(t, failure) : undefined}
              labelAside={
                <Button variant="link" disabled={left > 0 || mail.isPending} onClick={() => mail.mutate()}>
                  {left > 0 ? t("proof.resendIn", { time: formatTimeLeft(left) }) : t("proof.resend")}
                </Button>
              }
            >
              <DigitsInput value={typed} onChange={setTyped} />
            </Field>
          )}
        </DialogBody>
      </Locked>
      <DialogFooter>
        <Button onClick={onClose}>{t("common.cancel")}</Button>
        <Button type="submit" variant="primary" disabled={!ready || pending} loading={pending}>
          {t(secret ? "twoStep.turnOn" : "common.continue")}
        </Button>
      </DialogFooter>
    </form>
  );
}

function DigitsInput({ value, onChange, ...field }: { value: string; onChange: (digits: string) => void }) {
  return (
    <Input
      {...field}
      className="ac-input--code"
      inputMode="numeric"
      autoComplete="one-time-code"
      placeholder={"0".repeat(CODE_LENGTH)}
      value={value}
      onChange={(e) => onChange(typedCode(e.target.value))}
      autoFocus
    />
  );
}

/** The recovery codes, this once: copied, kept as a file or written down. */
function RecoveryCodes({ codes, onClose }: { codes: string[]; onClose: () => void }) {
  const { t } = useTranslation();
  const [copied, copy] = useCopied();
  const text = codes.join("\n");
  return (
    <>
      <DialogBody>
        <p>{t("twoStep.codesText")}</p>
        <ul className="two-step__codes" data-private="">
          {codes.map((code) => (
            <li key={code}>{code}</li>
          ))}
        </ul>
        <div className="row">
          <Button size="sm" onClick={() => copy("codes", text)}>
            <SwapLabel
              icon="copy"
              altIcon="check"
              label={t("common.copy")}
              alt={t("common.copied")}
              showAlt={copied === "codes"}
            />
          </Button>
          <Button
            size="sm"
            icon="download"
            onClick={() => saveBlob(new Blob([`${text}\n`], { type: "text/plain" }), "agentes.chat-recovery-codes.txt")}
          >
            {t("contextMenu.download")}
          </Button>
        </div>
      </DialogBody>
      <DialogFooter>
        <Button variant="primary" onClick={onClose}>
          {t("twoStep.saved")}
        </Button>
      </DialogFooter>
    </>
  );
}

/** On: what is left of the recovery codes, and what a code may change. */
function Manage({
  codesLeft,
  offAt,
  onCodes,
  onClose,
}: {
  codesLeft: number;
  offAt: string | null;
  onCodes: (codes: string[]) => void;
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  const api = useApi();
  const changed = useChanged();
  const toast = useToast();
  const [doing, setDoing] = useState<"codes" | "off" | null>(null);
  const [code, setCode] = useState("");
  const change = useMutation({
    mutationFn: async () => {
      if (doing === "codes") return (await api.account.newRecoveryCodes(code)).codes;
      await api.account.turnTwoStepOff(code);
      return null;
    },
    meta: { silent: true },
    onSuccess: (codes) => {
      if (codes) return onCodes(codes);
      void changed();
      toast.show(t("twoStep.turnedOff"));
      onClose();
    },
    onError: () => setCode(""),
  });
  const keep = useKeepTwoStep();
  const pick = (next: "codes" | "off" | null) => {
    setDoing(next);
    setCode("");
    change.reset();
  };
  if (!doing)
    return (
      <DialogBody>
        {offAt && (
          <Alert>
            <span className="ac-actline">
              <span>{t("twoStep.ending", { day: twoStepDay(i18n.language, offAt) })}</span>
              <Button
                size="sm"
                loading={keep.isPending}
                onClick={() => keep.mutate(undefined, { onSuccess: () => toast.show(t("twoStep.kept")) })}
              >
                {t("twoStep.keep")}
              </Button>
            </span>
          </Alert>
        )}
        <SettingRows dialog>
          <SettingRow
            id="two-step-codes"
            title={t("twoStep.newCodes")}
            status={t("twoStep.codesLeft", { count: codesLeft })}
            onOpen={() => pick("codes")}
          />
          <SettingRow id="two-step-off" title={t("twoStep.turnOff")} onOpen={() => pick("off")} />
        </SettingRows>
      </DialogBody>
    );
  const ready = isTwoStepCode(code);
  return (
    <form
      style={{ display: "contents" }}
      onSubmit={(e) => {
        e.preventDefault();
        if (ready && !change.isPending) change.mutate();
      }}
    >
      <Locked when={change.isPending}>
        <DialogBody>
          <Field
            label={t("twoStep.anyCode")}
            id="two-step-proof"
            error={change.error ? errorText(t, change.error) : undefined}
          >
            <Input
              autoComplete="one-time-code"
              autoCapitalize="characters"
              spellCheck={false}
              maxLength={16}
              value={code}
              onChange={(e) => {
                setCode(e.target.value);
                change.reset();
              }}
              autoFocus
            />
          </Field>
        </DialogBody>
      </Locked>
      <DialogFooter>
        <Button onClick={() => pick(null)}>{t("common.cancel")}</Button>
        <Button
          type="submit"
          variant={doing === "off" ? "danger" : "primary"}
          disabled={!ready || change.isPending}
          loading={change.isPending}
        >
          {t(doing === "off" ? "twoStep.turnOff" : "twoStep.newCodes")}
        </Button>
      </DialogFooter>
    </form>
  );
}
