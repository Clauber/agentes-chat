import { type SecretRequest, useApi, useSavedForSecret } from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import {
  openItemStep,
  secretItemLabel,
  secretItemSteps,
  secretItemsOutcome,
} from "@agenteschat/client/lib/secret-items";
import { secretClosedBy, secretLabel, secretValueProblem, siteHost } from "@agenteschat/client/lib/secret-requests";
import { secretAsksAgain, secretEndedAt } from "@agenteschat/client/lib/secret-words";
import { useQueryClient } from "@tanstack/react-query";
import * as WebBrowser from "expo-web-browser";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet } from "react-native";
import { Button, CODE_INPUT, Locked, Text, TextField } from "@/ui";
import { useOrgId, useWhen } from "../shared/hooks";
import { successHaptic } from "../shared/parts";
import { type AskAnswer, AskButtons, AskCard, AskFoot, useAskStore, useExpired } from "./asks";
import { AskChoices, AskSecretAgain } from "./cards";
import { cacheSecret } from "./live";
import { useRowDirectory, useRowMeId } from "./row-data";

/**
 * An agent asks for several logins and keys at once (`request_secret` with `items`), as the request card: one item a
 * step ("2 of 3"), with Back and Skip. Each value is kept in the person's Vault as they save it, shared with the agent
 * that asked, which never sees it. What the Vault already shared with the agent isn't asked; what the person keeps there
 * but hasn't shared with it is offered first, as on the card for one. The web's card is the same (`SecretItemsCard.tsx`).
 */
export function SecretItemsCard({ request }: { request: SecretRequest }) {
  const { t, i18n } = useTranslation();
  const api = useApi();
  const orgId = useOrgId();
  const meId = useRowMeId();
  const dir = useRowDirectory();
  const when = useWhen();
  const qc = useQueryClient();
  const asks = useAskStore();
  const [answered, setAnswered] = useState<SecretRequest | null>(null);
  const r = answered ?? request;
  const expired = useExpired(r.expiresAt);
  const agentName = dir.agentById.get(r.agentId)?.name ?? t("channel.unknownAgent");
  const mine = r.requestedForUserId === meId;
  const person = dir.memberById.get(r.requestedForUserId)?.name ?? t("channel.unknownPerson");
  const pending = r.status === "pending" && !expired;
  const steps = secretItemSteps(r);
  const [step, setStep] = useState(() => openItemStep(r));
  const index = steps[step] ?? -1;
  const item = r.items?.[index];
  const [value, setValue] = useState("");
  const [username, setUsername] = useState(item?.username ?? "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<"save" | "skip" | "share" | "decline" | null>(null);
  const { saved, loading: looking } = useSavedForSecret(orgId, r.id, mine && pending);
  const offers = item && !item.state ? saved.filter((s) => s.index === index) : [];
  const [another, setAnother] = useState(false);
  const [picked, setPicked] = useState<number | null>(null);
  const typing = offers.length === 0 || another;
  useEffect(() => {
    if (!pending) setValue("");
  }, [pending]);
  // Each step starts clean: its own username, no value or error of another.
  const goTo = (to: SecretRequest, next: number) => {
    setStep(next);
    setAnother(false);
    setValue("");
    setUsername(to.items?.[secretItemSteps(to)[next] ?? -1]?.username ?? "");
    setError(null);
  };
  const done = (res: SecretRequest) => {
    if (res.status !== "pending") asks?.settle(r.id);
    setAnswered(res);
    cacheSecret(qc, orgId, r.channelId, res);
  };
  const failed = async (err: unknown) => {
    if ((err as { status?: number }).status !== 409) return setError(errorText(t, err, i18n.language));
    const fresh = await api.secrets.get(orgId, r.id).catch(() => null);
    const closed = secretClosedBy(err, r, fresh);
    if (closed) return done(closed);
    if (fresh) setAnswered(fresh);
    setError(t("secret.changed"));
  };
  const answer = async (input: { value: string; username?: string } | { skip: true }) => {
    if (!api.secrets.answerItem) return;
    setError(null);
    setBusy("skip" in input ? "skip" : "save");
    try {
      const res = await api.secrets.answerItem(orgId, r.id, index, input);
      if (!("skip" in input)) successHaptic();
      done(res);
      goTo(res, openItemStep(res, step + 1));
    } catch (err) {
      await failed(err);
    } finally {
      setBusy(null);
    }
  };
  const share = async (i: number) => {
    const offer = offers[i];
    if (!offer || !api.secrets.share) return;
    setError(null);
    setBusy("share");
    setPicked(i);
    try {
      const res = await api.secrets.share(orgId, r.id, offer.id);
      successHaptic();
      done(res);
      goTo(res, openItemStep(res, step + 1));
    } catch (err) {
      await failed(err);
    } finally {
      setPicked(null);
      setBusy(null);
    }
  };
  const save = () => {
    if (!item || item.state) return goTo(r, openItemStep(r, step + 1));
    if (!typing || looking) return;
    const problem = secretValueProblem(value);
    if (problem) return setError(t(problem));
    void answer(item.kind === "login" ? { value, username: username.trim() } : { value });
  };
  const decline = async () => {
    setError(null);
    setBusy("decline");
    try {
      done(await api.secrets.decline(orgId, r.id));
    } catch (err) {
      await failed(err);
    } finally {
      setBusy(null);
    }
  };

  const label = secretLabel(t, r, agentName);
  const host = item?.kind === "login" && item.site ? siteHost(item.site) : null;
  const itemLabel = item ? secretItemLabel(item) : label;
  const someAnswered = r.items?.some((i) => i.state === "saved" || i.state === "skipped");
  const endedAt = secretEndedAt(r);
  const outcome: AskAnswer | null = pending
    ? null
    : {
        done: r.status === "delivered",
        refused: r.status === "declined",
        words: secretItemsOutcome(t, r, mine, person, agentName),
        time: endedAt ? when.short(endedAt) : undefined,
        actions: secretAsksAgain(r, mine) ? <AskSecretAgain request={r} title={label} /> : null,
      };
  return (
    <AskCard
      id={r.id}
      kind="secret"
      agentId={r.agentId}
      waitsFor={mine ? "you" : t("ask.waitingFor", { name: person })}
      answer={outcome}
      // The step's item and where it stands ("2 of 3 · site").
      heading={
        item
          ? {
              title: itemLabel,
              where: [t("secret.items.step", { n: step + 1, total: steps.length }), host].filter(Boolean).join(" · "),
            }
          : { title: label }
      }
      lead={r.purpose}
      body={
        mine && item ? (
          <Locked when={busy !== null} style={styles.body}>
            <Text variant="footnote" tone="ink2">
              {item.purpose}
            </Text>
            {item.help ? (
              <Button
                variant="text"
                size="card"
                label={t("secret.items.help", { host: siteHost(item.help) })}
                onPress={() => void WebBrowser.openBrowserAsync(item.help ?? "")}
              />
            ) : null}
            {offers.length > 0 ? (
              <>
                <Text variant="footnote" tone="muted">
                  {t("vault.card.already", { agent: agentName })}
                </Text>
                <AskChoices
                  options={offers.map((s) => ({
                    label: s.username || s.title,
                    detail: s.username && s.title !== host ? s.title : null,
                  }))}
                  picked={picked}
                  busy={busy !== null}
                  onPick={(i) => void share(i)}
                  // Their last line, as the web's: typing another one instead, until its field is open.
                  other={another ? null : { label: t("vault.card.another"), onPress: () => setAnother(true) }}
                />
              </>
            ) : null}
            {item.state === "saved" ? (
              <AskChoices
                options={[]}
                picked={null}
                readOnly
                other={{ label: t("secret.items.saved"), picked: true }}
              />
            ) : item.state ? (
              <Text variant="footnote" tone="muted">
                {t("secret.items.skipped")}
              </Text>
            ) : !typing || !pending ? null : (
              <>
                {item.kind === "login" ? (
                  <TextField
                    bare
                    textContentType="none"
                    {...CODE_INPUT}
                    value={username}
                    onChangeText={setUsername}
                    maxLength={200}
                    placeholder={t("vault.field.usernamePlaceholder")}
                    label={t("vault.field.usernamePlaceholder")}
                    keyboardType="email-address"
                    returnKeyType="next"
                  />
                ) : null}
                <TextField
                  bare
                  secret
                  lines={item.kind === "key"}
                  invalid={Boolean(error)}
                  value={value}
                  onChangeText={(v) => {
                    setValue(v);
                    setError(null);
                  }}
                  placeholder={t(item.kind === "login" ? "vault.field.password" : "secret.items.keyPlaceholder")}
                  label={itemLabel}
                  returnKeyType="send"
                  onSubmitEditing={save}
                  submitBehavior="submit"
                />
              </>
            )}
            {error ? (
              <Text variant="footnote" tone="danger">
                {error}
              </Text>
            ) : null}
            {pending ? (
              <Text variant="footnote" tone="muted">
                {t("secret.items.where", { agent: agentName })}
              </Text>
            ) : null}
          </Locked>
        ) : null
      }
      foot={
        !pending ? (
          mine && steps.length > 1 ? (
            <AskFoot>
              <AskButtons
                primary={
                  <Button
                    variant="ghost"
                    size="ask"
                    muted
                    label={t("secret.items.next")}
                    disabled={step === steps.length - 1}
                    onPress={() => setStep(step + 1)}
                  />
                }
                secondary={
                  <Button
                    variant="ghost"
                    size="ask"
                    muted
                    label={t("secret.items.back")}
                    disabled={step === 0}
                    onPress={() => setStep(step - 1)}
                  />
                }
              />
            </AskFoot>
          ) : null
        ) : (
          <AskFoot>
            {mine && item ? (
              // The request cards' decision, as the web's: "Save" (or "Next" once this one is done), the card's one
              // strong button, then Skip, Back and Decline (Stop once one is answered), two to a line.
              <AskButtons
                primary={
                  item.state || typing ? (
                    <Button
                      variant="primary"
                      size="ask"
                      label={t(item.state ? "secret.items.next" : "secret.items.save")}
                      loading={busy === "save"}
                      disabled={busy !== null || looking}
                      onPress={save}
                    />
                  ) : null
                }
                secondary={[
                  item.state ? null : (
                    <Button
                      key="skip"
                      variant="ghost"
                      size="ask"
                      muted
                      label={t("secret.items.skip")}
                      loading={busy === "skip"}
                      disabled={busy !== null}
                      onPress={() => void answer({ skip: true })}
                    />
                  ),
                  step > 0 ? (
                    <Button
                      key="back"
                      variant="ghost"
                      size="ask"
                      muted
                      label={t("secret.items.back")}
                      disabled={busy !== null}
                      onPress={() => goTo(r, step - 1)}
                    />
                  ) : null,
                  <Button
                    key="decline"
                    variant="ghost"
                    size="ask"
                    muted
                    label={t(someAnswered ? "secret.items.stop" : "secret.decline")}
                    loading={busy === "decline"}
                    disabled={busy !== null}
                    onPress={() => void decline()}
                  />,
                ]}
              />
            ) : (
              <Text variant="small" tone="muted">
                {t("secret.waitingFor", { person })}
              </Text>
            )}
          </AskFoot>
        )
      }
    />
  );
}

const styles = StyleSheet.create({
  // The card's body gives its children this gap.
  body: { gap: 8 },
});
