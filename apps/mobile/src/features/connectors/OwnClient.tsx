import type { ConnectorDef } from "@agenteschat/client";
import { knownErrorText } from "@agenteschat/client/lib/errors";
import { META_APPS, type OwnApp } from "@agenteschat/client/lib/own-app";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { Button, CODE_INPUT, CodeWords, Locked, SkeletonList, Text, TextField, useToast } from "@/ui";
import { OpenPage, PasteField, Step, StepsCard, StepText } from "../ai/parts";
import { LoadFailed } from "../shared/FirstUse";
import { copyText, errorHaptic } from "../shared/parts";
import { Problem } from "./Problem";

/**
 * Making the workspace's own OAuth app for a server that lets in only apps it approved (`useOwnApp`), a step at a time
 * as on the web: make it there, give it this server's return address, paste its ID. The last step's button saves it
 * and goes on to the sign-in.
 */
export function OwnClient({
  own,
  service,
  busy,
  onSaved,
}: {
  own: OwnApp;
  /** The catalog's service it is; null: a server known by its host alone, which can be longer than a button. */
  service: ConnectorDef | null;
  busy: boolean;
  onSaved: () => void;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const [visited, setVisited] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (own.current.error) return <LoadFailed error={own.current.error} onRetry={() => void own.current.refetch()} />;
  if (own.current.isPending) return <SkeletonList rows={3} />;
  const { name, meta } = own;
  const redirectUri = own.current.data?.redirectUri ?? "";
  const word = (key: "app" | "appText" | "address" | "addressText" | "id" | "idText") =>
    t(`connectFlow.ownApp.${meta ? "metaAds" : "steps"}.${key}`, { name });
  const step = (n: number) => {
    const state = own.stepState(n);
    const open = own.open === n;
    return { n, state: open ? ("now" as const) : state, ...(open ? {} : { onPress: () => own.openStep(n) }) };
  };
  const done = (n: number, primary: boolean) => (
    <Button
      size="sm"
      wide
      variant={primary ? "primary" : "secondary"}
      icon="check"
      label={t("devices.done")}
      onPress={() => own.finishStep(n)}
    />
  );
  const save = () => {
    setError(null);
    own.submit(onSaved, (e) => {
      errorHaptic();
      setError(knownErrorText(t, e) ?? t("mobile.connectors.failed"));
    });
  };
  const secretLabel = t("connectFlow.ownClient.clientSecret");
  return (
    <Locked when={busy || own.saving} style={styles.body}>
      <StepsCard>
        <Step {...step(1)} title={word("app")}>
          {own.open === 1 ? (
            <>
              <StepText>
                <CodeWords text={word("appText")} />
              </StepText>
              <View style={styles.acts}>
                {meta ? (
                  <OpenPage
                    href={META_APPS}
                    label={t("connectFlow.keyGuide.open", { name: "Meta for Developers" })}
                    primary={!visited}
                    wide
                    onOpened={() => setVisited(true)}
                  />
                ) : null}
                {done(1, !meta || visited)}
              </View>
            </>
          ) : null}
        </Step>
        <Step {...step(2)} divider title={word("address")}>
          {own.open === 2 ? (
            <>
              <StepText>
                <CodeWords text={word("addressText")} />
              </StepText>
              <Text variant="footnote" selectable>
                {redirectUri}
              </Text>
              <View style={styles.acts}>
                <Button
                  variant="secondary"
                  size="sm"
                  wide
                  icon="copy"
                  label={t("common.copy")}
                  // The app says it was copied only where the system doesn't say it itself (`copyText`). An address to
                  // register at the vendor, nothing secret: it shows in the system's preview.
                  onPress={() => void copyText(redirectUri, { confirm: () => toast({ title: t("common.copied") }) })}
                />
                {done(2, true)}
              </View>
            </>
          ) : null}
        </Step>
        <Step {...step(3)} divider title={word("id")}>
          {own.last ? (
            <>
              <StepText>{word("idText")}</StepText>
              <PasteField
                label={meta ? word("id") : t("connectFlow.ownClient.clientId")}
                {...(meta ? {} : { placeholder: t("connectFlow.ownClient.clientId") })}
                value={own.clientId}
                onChangeText={own.setClientId}
                onPasted={own.setClientId}
                onSubmit={save}
              />
              {own.missing ? (
                <Text variant="small" tone="danger" accessibilityLiveRegion="polite">
                  {t(meta ? "connectFlow.ownApp.metaAds.idMissing" : "connectFlow.ownClient.clientIdMissing")}
                </Text>
              ) : null}
              {meta ? null : (
                <>
                  <PasteField
                    label={secretLabel}
                    placeholder={secretLabel}
                    value={own.secret}
                    onChangeText={own.setSecret}
                    onPasted={own.setSecret}
                    secret
                  />
                  <StepText>
                    {t(own.secretKept ? "connectFlow.ownClient.secretSaved" : "connectFlow.ownClient.clientSecretHelp")}
                  </StepText>
                </>
              )}
            </>
          ) : null}
        </Step>
      </StepsCard>
      {error ? <Problem key={error} text={error} /> : null}
      {own.last ? (
        <Button
          variant="primary"
          wide
          label={service ? t("connectFlow.continueIn", { name }) : t("mobile.connectors.connect")}
          loading={own.saving || busy}
          onPress={save}
        />
      ) : null}
    </Locked>
  );
}

function SecretField({ own }: { own: OwnApp }) {
  const { t } = useTranslation();
  const label = t("connectFlow.ownClient.clientSecret");
  return (
    <View style={styles.box}>
      <TextField
        label={label}
        hint={{ name: t("common.about", { label }), text: t("connectFlow.ownClient.clientSecretHelp") }}
        value={own.secret}
        onChangeText={own.setSecret}
        secret
      />
      {own.secretKept ? (
        <Text variant="footnote" tone="faint">
          {t("connectFlow.ownClient.secretSaved")}
        </Text>
      ) : null}
    </View>
  );
}

/**
 * What most of those apps need none of, under the advanced settings: Meta's secret, the scopes, and what a refusal
 * leaves to know: Composio where this server could have it, the service's own words.
 */
export function OwnClientExtras({
  own,
  service,
  detail,
}: {
  own: OwnApp;
  service: Pick<ConnectorDef, "composioOffers"> | null;
  /** How the service refused our registration, in its words. */
  detail?: string | undefined;
}) {
  const { t } = useTranslation();
  const scopes = t("connectFlow.ownClient.scopes");
  return (
    <View style={[styles.body, styles.extras]}>
      {own.meta ? <SecretField own={own} /> : null}
      <TextField
        label={scopes}
        hint={{ name: t("common.about", { label: scopes }), text: t("connectFlow.ownClient.scopesHelp") }}
        value={own.scopes}
        onChangeText={own.setScopes}
        {...CODE_INPUT}
      />
      {service?.composioOffers ? (
        <Text variant="small" tone="muted">
          <CodeWords text={t("connectFlow.ownApp.composio", { name: own.name })} />
        </Text>
      ) : null}
      {detail ? (
        <Text variant="small" tone="muted" selectable>
          {t("connectFlow.serverSaid", { detail })}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  body: { gap: 16 },
  extras: { paddingTop: 16 },
  acts: { gap: 8, paddingTop: 8 },
  box: { gap: 4 },
});
