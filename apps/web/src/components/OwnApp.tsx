import { errorText } from "@agenteschat/client/lib/errors";
import { META_APPS, type OwnApp } from "@agenteschat/client/lib/own-app";
import { Button, codeAndBold, Dialog, DialogFooter, Field, Input, Skeleton } from "@agenteschat/ui";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { OpenPage } from "@/components/ai/AddAccountFlow";
import { Step } from "@/components/devices/Step";
import { ErrorState } from "@/components/Loading";
import { CommandBlock } from "@/components/machine-bits";
import { useToast } from "@/lib/toast";

/** The form of `OwnAppSteps`: the dialog's main button submits it, as the fields under the advanced settings do. */
export const OWN_APP_FORM = "cflow-own";

/**
 * Making the workspace's own app for a server that lets in only apps it approved (`useOwnApp`), a step at a time. The
 * last one ends on the dialog's main button ("Continue on …"), which saves the app and goes on to the sign-in.
 */
export function OwnAppSteps({
  own,
  alert,
  disabled,
  onSaved,
}: {
  own: OwnApp;
  /** Why the sign-in was refused, when the dialog doesn't say it itself. */
  alert: ReactNode;
  disabled: boolean;
  onSaved: () => void;
}) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const { name, meta, open } = own;
  const [visited, setVisited] = useState(false);
  const list = useRef<HTMLOListElement>(null);
  const shown = useRef(open);
  // The button that opened the next step went with its own: the focus goes to what that step asks for.
  useEffect(() => {
    if (shown.current === open) return;
    shown.current = open;
    list.current?.querySelector<HTMLElement>(".dv-step__more :is(input, a, button)")?.focus();
  }, [open]);
  if (own.current.isPending || own.current.error) {
    return (
      <div className="cflow__key">
        {alert}
        {own.current.error ? (
          <ErrorState error={own.current.error} onRetry={() => void own.current.refetch()} />
        ) : (
          <Skeleton height={120} />
        )}
      </div>
    );
  }
  const step = (n: number) => ({
    state: ({ done: "done", now: "current", later: "waiting" } as const)[own.stepState(n)],
    open: open === n,
    onOpen: () => own.openStep(n),
    live: false,
  });
  const word = (key: "app" | "appText" | "address" | "addressText" | "id" | "idText") =>
    t(`connectFlow.ownApp.${meta ? "metaAds" : "steps"}.${key}`, { name });
  const done = (n: number, primary: boolean) => (
    <Button size="sm" icon="check" variant={primary ? "primary" : "default"} onClick={() => own.finishStep(n)}>
      {t("devices.done")}
    </Button>
  );
  const idMissing = own.missing
    ? t(meta ? "connectFlow.ownApp.metaAds.idMissing" : "connectFlow.ownClient.clientIdMissing")
    : undefined;
  const idInput = (
    <Input
      value={own.clientId}
      onChange={(e) => own.setClientId(e.target.value)}
      autoComplete="off"
      spellCheck={false}
      disabled={disabled}
      {...(meta ? { "aria-labelledby": "cflow-own-id" } : {})}
    />
  );
  return (
    <form
      id={OWN_APP_FORM}
      className="cflow__key"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        own.submit(onSaved, (error) => toast.show(errorText(t, error, i18n.language), "error"));
      }}
    >
      {alert}
      <ol className="dv-steps" ref={list}>
        <Step {...step(1)} title={word("app")} text={codeAndBold(word("appText"))}>
          <span className="dv-step__acts">
            {meta && (
              <OpenPage href={META_APPS} primary={!visited} onOpened={() => setVisited(true)}>
                {t("connectFlow.keyGuide.open", { name: "Meta for Developers" })}
              </OpenPage>
            )}
            {done(1, !meta || visited)}
          </span>
        </Step>
        <Step {...step(2)} title={word("address")} text={codeAndBold(word("addressText"))}>
          <CommandBlock command={own.current.data?.redirectUri ?? ""} labelled />
          {done(2, true)}
        </Step>
        <Step {...step(3)} title={<span id="cflow-own-id">{word("id")}</span>} text={word("idText")}>
          <div className="cflow-own__fields">
            {meta ? (
              <Field id="cflow-client-id" error={idMissing}>
                {idInput}
              </Field>
            ) : (
              <>
                <Field label={t("connectFlow.ownClient.clientId")} id="cflow-client-id" error={idMissing}>
                  {idInput}
                </Field>
                <SecretField own={own} disabled={disabled} />
              </>
            )}
          </div>
        </Step>
      </ol>
    </form>
  );
}

function SecretField({ own, disabled }: { own: OwnApp; disabled: boolean }) {
  const { t } = useTranslation();
  const label = t("connectFlow.ownClient.clientSecret");
  return (
    <Field
      label={label}
      id="cflow-client-secret"
      hint={{ name: t("common.about", { label }), text: t("connectFlow.ownClient.clientSecretHelp") }}
      example={own.secretKept ? t("connectFlow.ownClient.secretSaved") : null}
    >
      <Input
        type="password"
        autoComplete="off"
        form={OWN_APP_FORM}
        value={own.secret}
        onChange={(e) => own.setSecret(e.target.value)}
        disabled={disabled}
      />
    </Field>
  );
}

/** What most of those apps need none of, under the advanced settings: Meta's secret, the scopes, removing the app. */
export function OwnAppExtras({ own, disabled }: { own: OwnApp; disabled: boolean }) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const [removing, setRemoving] = useState(false);
  const scopes = t("connectFlow.ownClient.scopes");
  return (
    <>
      {own.meta && <SecretField own={own} disabled={disabled} />}
      <Field
        label={scopes}
        id="cflow-client-scopes"
        hint={{ name: t("common.about", { label: scopes }), text: t("connectFlow.ownClient.scopesHelp") }}
      >
        <Input
          form={OWN_APP_FORM}
          value={own.scopes}
          onChange={(e) => own.setScopes(e.target.value)}
          autoComplete="off"
          spellCheck={false}
          disabled={disabled}
        />
      </Field>
      {own.saved && (
        <div className="ac-acts">
          <Button variant="ghost" disabled={disabled || own.remove.isPending} onClick={() => setRemoving(true)}>
            {t("connectFlow.ownApp.remove")}
          </Button>
        </div>
      )}
      <Dialog
        open={removing}
        onOpenChange={setRemoving}
        title={t("connectFlow.ownClient.removeAsk.title")}
        description={t("connectFlow.ownClient.removeAsk.text")}
        size="sm"
      >
        <DialogFooter>
          <Button onClick={() => setRemoving(false)}>{t("common.cancel")}</Button>
          <Button
            variant="danger"
            loading={own.remove.isPending}
            onClick={() =>
              own.remove.mutate(own.current.data?.issuer ?? "", {
                onSuccess: () => toast.show(t("connectFlow.ownClient.removed")),
                onError: (error) => toast.show(errorText(t, error, i18n.language), "error"),
                onSettled: () => setRemoving(false),
              })
            }
          >
            {t("connectFlow.ownClient.remove")}
          </Button>
        </DialogFooter>
      </Dialog>
    </>
  );
}
