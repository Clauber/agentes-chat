import { useOwnOAuthClient } from "@agenteschat/client";
import { knownErrorText } from "@agenteschat/client/lib/errors";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { Button, CODE_INPUT, Locked, Text, TextField, useToast } from "@/ui";
import { LoadFailed } from "../shared/FirstUse";
import { useOrgId } from "../shared/hooks";
import { copyText, errorHaptic } from "../shared/parts";
import { Problem } from "./Problem";

/**
 * The workspace's own OAuth app for a server that lets in only apps it approved (who manages connectors), as on the
 * web: the redirect URI to register there with Copiar, its client ID, secret and scopes. "Salvar e continuar" saves it
 * and goes on to the sign-in.
 */
export function OwnClient({
  serverUrl,
  guide,
  busy,
  onSaved,
}: {
  serverUrl: string;
  /** The vendor's own steps, when we know them. */
  guide: string | null;
  busy: boolean;
  onSaved: () => void;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const own = useOwnOAuthClient(useOrgId(), serverUrl, true);
  const saved = own.current.data?.client ?? null;
  const [clientId, setClientId] = useState("");
  const [secret, setSecret] = useState("");
  const [scopes, setScopes] = useState("");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!saved) return;
    setClientId(saved.clientId);
    setScopes(saved.scopes ?? "");
  }, [saved]);
  if (own.current.error) return <LoadFailed error={own.current.error} onRetry={() => void own.current.refetch()} />;
  const redirectUri = own.current.data?.redirectUri ?? "";
  const save = () => {
    setError(null);
    if (clientId.trim() === "") return setError(t("connectFlow.ownClient.clientIdMissing"));
    own.save.mutate(
      { clientId: clientId.trim(), ...(secret.trim() ? { clientSecret: secret.trim() } : {}), scopes: scopes.trim() },
      {
        onSuccess: () => {
          setSecret("");
          onSaved();
        },
        onError: (e) => {
          errorHaptic();
          setError(knownErrorText(t, e) ?? t("mobile.connectors.failed"));
        },
      },
    );
  };
  return (
    <Locked when={busy || own.current.isPending || own.save.isPending} style={styles.body}>
      <Text variant="small" tone="muted">
        {guide ?? t("connectFlow.ownClient.help")}
      </Text>
      <View style={styles.box}>
        <Text variant="footnote" tone="muted">
          {t("connectFlow.ownClient.redirectUri")}
        </Text>
        <View style={styles.row}>
          <Text variant="footnote" selectable style={styles.grow}>
            {redirectUri}
          </Text>
          <Button
            variant="secondary"
            size="sm"
            label={t("common.copy")}
            disabled={!redirectUri}
            // The app says it was copied only where the system doesn't say it itself (`copyText`). An address to
            // register at the vendor, nothing secret: it shows in the system's preview.
            onPress={() =>
              void copyText(redirectUri, { confirm: () => toast({ title: t("connectFlow.ownClient.copied") }) })
            }
          />
        </View>
      </View>
      <TextField
        label={t("connectFlow.ownClient.clientId")}
        value={clientId}
        onChangeText={setClientId}
        {...CODE_INPUT}
      />
      <View style={styles.box}>
        <TextField
          label={t("connectFlow.ownClient.clientSecret")}
          hint={{
            name: t("common.about", { label: t("connectFlow.ownClient.clientSecret") }),
            text: t("connectFlow.ownClient.clientSecretHelp"),
          }}
          value={secret}
          onChangeText={setSecret}
          secret
        />
        {saved?.hasSecret && saved.clientId === clientId.trim() ? (
          <Text variant="footnote" tone="faint">
            {t("connectFlow.ownClient.secretSaved")}
          </Text>
        ) : null}
      </View>
      <TextField
        label={t("connectFlow.ownClient.scopes")}
        hint={{
          name: t("common.about", { label: t("connectFlow.ownClient.scopes") }),
          text: t("connectFlow.ownClient.scopesHelp"),
        }}
        value={scopes}
        onChangeText={setScopes}
        {...CODE_INPUT}
      />
      {error ? <Problem key={error} text={error} /> : null}
      <Button
        variant="primary"
        wide
        label={t("connectFlow.ownClient.save")}
        loading={own.save.isPending}
        onPress={save}
      />
    </Locked>
  );
}

const styles = StyleSheet.create({
  body: { gap: 14 },
  box: { gap: 6 },
  row: { flexDirection: "row", alignItems: "center", gap: 8 },
  grow: { flex: 1, minWidth: 0 },
});
