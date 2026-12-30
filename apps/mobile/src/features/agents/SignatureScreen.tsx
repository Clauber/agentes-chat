import {
  type Agent,
  type AgentSignature,
  type SignatureOf,
  useAgentEmailMutations,
  useAgentEmailSettings,
  useSignaturePreview,
  useWorkspaceEmail,
} from "@agenteschat/client";
import {
  draftedSignature,
  SIGNATURE_LINES,
  type SignatureDraft,
  signatureDraft,
  signatureWords,
} from "@agenteschat/client/lib/agent-email";
import { editsAgent } from "@agenteschat/client/lib/audience";
import { settingsFrozen } from "@agenteschat/client/lib/deletion";
import { errorCode, errorText } from "@agenteschat/client/lib/errors";
import { FIELD_LIMITS } from "@agenteschat/client/lib/field-limits";
import { isolate } from "@agenteschat/client/lib/format";
import { can } from "@agenteschat/client/lib/permissions";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { useOrg } from "@/providers/org";
import {
  EmptyState,
  GroupedFooter,
  GroupedHeader,
  GroupedList,
  GroupedRow,
  Icon,
  RADIUS,
  Segmented,
  SkeletonList,
  Text,
  useToast,
} from "@/ui";
import { goBack, router } from "@/ui/navigation";
import { SPACE } from "@/ui/rhythm";
import { pickPhoto } from "../chat/wallpaper-photo";
import { useFailed } from "../routines/hooks";
import { Gap, SettingsPage, useUnsavedGuard } from "../settings/parts";
import { LoadFailed } from "../shared/FirstUse";
import { useHoldWhileBusy } from "../shared/hold-screen";
import { useColors, useDirectory } from "../shared/hooks";
import { agentLook } from "../shared/logic";
import { errorHaptic, successHaptic } from "../shared/parts";
import { overLimit, TextArea } from "../shared/TextArea";
import { NoAgentEmail } from "./AgentEmailScreen";
import { sampleSigners } from "./agent-email";
import { SignatureBackgrounds } from "./SignatureBackgrounds";
import { EmailSignature, madeFor, signaturePlace } from "./SignatureParts";
import { frameSignaturePhoto, SIGNATURE_REFUSED } from "./signature-photo";

export const openAgentSignature = (id: string) =>
  router.push({ pathname: "/agent-email-signature/[id]", params: { id } });
export const openWorkspaceSignature = () => router.push("/settings/email-signature");

/** An agent's own signature, for who edits it, unless the workspace keeps one for every agent. */
export function AgentSignatureScreen({ id }: { id: string }) {
  const { t } = useTranslation();
  const { orgId } = useOrg();
  const toast = useToast();
  const failed = useFailed();
  const agent = useDirectory().agentById.get(id);
  const reads = Boolean(agent?.email) && editsAgent(agent);
  const settings = useAgentEmailSettings(orgId, id, reads);
  const { update } = useAgentEmailMutations(orgId);
  if (!agent || !reads)
    return (
      <SettingsPage title={t("agentEmail.signature.title")}>
        <NoAgentEmail rows={4} />
      </SettingsPage>
    );
  // A right-to-left name would turn the whole sentence it starts around.
  const name = isolate(agent.name);
  const title = t("agentEmail.signature.of", { name });
  const signature = settings.data?.signature;
  if (!signature || signature.locked) return <NoSignature title={title} loading={settings.isPending} read={settings} />;
  const { own, used } = signature;
  const save = (next: AgentSignature | null) => update.mutateAsync({ agentId: id, signature: next });
  const follow = async () => {
    await save(null);
    toast({
      title: t("agentEmail.signature.follows", { name }),
      action: { label: t("agentPage.undo"), onPress: () => void save(own).catch(failed) },
    });
  };
  return (
    <SignatureEditor title={title} agent={agent} everyone={false} now={used} onSave={save} onFollow={own && follow} />
  );
}

/** What every agent signs with, shown as the first of them has it. For who configures the workspace. */
export function WorkspaceSignatureScreen() {
  const { t } = useTranslation();
  const { orgId, org } = useOrg();
  const dir = useDirectory();
  const opens = Boolean(org?.agentMail) && can(org, "configure");
  const email = useWorkspaceEmail(orgId, opens);
  const { updateWorkspace: update } = useAgentEmailMutations(orgId);
  const title = t("agentEmail.signature.everyones");
  const agent = sampleSigners(dir.agents, email.data?.agents)[0];
  if (!opens || !email.data?.signature || !agent)
    return <NoSignature title={title} loading={opens && (email.isPending || dir.loading)} read={email} />;
  return (
    <SignatureEditor
      title={title}
      agent={agent}
      everyone
      now={email.data.signature.default}
      onSave={(signature) => update.mutateAsync({ signature })}
    />
  );
}

/** In the editor's place: its read on its way or failed, or a signature nobody changes here. */
function NoSignature({
  title,
  loading,
  read,
}: {
  title: string;
  loading: boolean;
  read: { error: unknown; refetch: () => unknown };
}) {
  const { t } = useTranslation();
  return (
    <SettingsPage title={title}>
      {read.error ? (
        <LoadFailed size="page" error={read.error} onRetry={() => void read.refetch()} />
      ) : loading ? (
        <SkeletonList rows={4} />
      ) : (
        <EmptyState size="page" icon="mail" title={t("common.gone")} />
      )}
    </SettingsPage>
  );
}

/** What the server says of the words themselves, said at their field. Any other failure isn't about them. */
const OF_THE_WORDS = [SIGNATURE_REFUSED, "agent_mail.signature_unchecked"];

/** The least its words' field is tall. */
const ONE_LINE = 50;
const TWO_LINES = 72;

/**
 * What stands under an agent's emails, or every agent's (`everyone`), as an email that leaves with it: a picture the
 * server draws of the agent, a picture of one's own, or words alone. Each kind keeps what was chosen for it while
 * another one is looked at. Nothing of it is saved until Save, when the server also checks what a person wrote: what it
 * refuses is said at the field, and stays as typed.
 */
function SignatureEditor({
  title,
  agent,
  everyone,
  now,
  onSave,
  onFollow,
}: {
  title: string;
  agent: Agent;
  everyone: boolean;
  now: AgentSignature;
  onSave: (signature: AgentSignature) => Promise<unknown>;
  /** Back to the workspace's: for an agent that has its own. */
  onFollow?: (() => Promise<unknown>) | null;
}) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const toast = useToast();
  const failed = useFailed();
  const [draft, setDraft] = useState(() => signatureDraft(now));
  const [wrong, setWrong] = useState<unknown>(null);
  const [saving, setSaving] = useState(false);
  const [picking, setPicking] = useState(false);
  const signature = draftedSignature(draft);
  // By its parts, as an editor writes them: a server may give them in another order.
  const dirty = JSON.stringify(signature) !== JSON.stringify(draftedSignature(signatureDraft(now)));
  const leave = useUnsavedGuard(dirty && !saving);
  const saved = useHoldWhileBusy(saving);
  const of: SignatureOf = { agentId: agent.id, everyone };
  const change = (part: Partial<SignatureDraft>) => {
    setDraft((was) => ({ ...was, ...part }));
    setWrong(null);
  };
  const send = async (what: () => Promise<unknown>) => {
    if (saving) return;
    setSaving(true);
    try {
      await what();
      successHaptic();
      leave();
      saved(goBack);
    } catch (error) {
      setSaving(false);
      if (!OF_THE_WORDS.includes(errorCode(error) ?? "")) return failed(error);
      errorHaptic();
      setWrong(error);
    }
  };
  const choose = async (use: "picture" | "photo") => {
    if (picking) return;
    setPicking(true);
    try {
      const photo = await pickPhoto();
      if (photo === "failed") toast({ title: t("mobile.app.failed"), icon: "x" });
      else if (photo)
        frameSignaturePhoto({
          photo,
          use,
          of,
          onAdded: (id) =>
            change(use === "photo" ? { kind: "made", background: { photo: id }, photo: id } : { picture: id }),
        });
    } finally {
      setPicking(false);
    }
  };
  const { kind } = draft;
  // Its words are all it is, or a line under its picture.
  const alone = kind === "text";
  const written = alone ? draft.text : draft.line;
  const label = t(alone ? "agentEmail.signature.words" : "agentEmail.signature.line");
  const limit = { max: alone ? FIELD_LIMITS.signatureText : FIELD_LIMITS.signatureLine };
  const tooMany = signatureWords(written).length > SIGNATURE_LINES;
  const error = tooMany ? t("agentEmail.signature.twoLines") : wrong ? errorText(t, wrong, i18n.language) : null;
  return (
    <SettingsPage
      title={title}
      frozen={settingsFrozen(org, "email")}
      busy={saving}
      action={{
        label: t("common.save"),
        disabled:
          !signature || !dirty || tooMany || overLimit(written, limit) || errorCode(wrong) === SIGNATURE_REFUSED,
        onPress: () => void send(() => onSave(signature as AgentSignature)),
      }}
    >
      <Gap />
      <GroupedList>
        <Preview of={of} agent={agent.name} draft={draft} />
      </GroupedList>
      <Gap />
      <Segmented
        wide
        value={kind}
        onChange={(next) => change({ kind: next as SignatureDraft["kind"] })}
        items={[
          { key: "made", label: everyone ? t("agentEmail.signature.madeEach") : madeFor(t, agent.name) },
          { key: "picture", label: t("agentEmail.signature.picture") },
          { key: "text", label: t("agentEmail.signature.text") },
        ]}
      />
      {kind === "made" ? (
        <>
          <GroupedHeader>{t("settings.account.chat.wallpaper.title")}</GroupedHeader>
          <SignatureBackgrounds
            of={of}
            color={agentLook(agent).color}
            draft={draft}
            onPick={(background) => change({ background })}
            onPhoto={() => void choose("photo")}
          />
          {org?.logo ? (
            <>
              <Gap />
              <GroupedList>
                <GroupedRow
                  label={t("orgLogo.title")}
                  labelLines={0}
                  toggle={draft.logo}
                  onPress={() => change({ logo: !draft.logo })}
                />
              </GroupedList>
            </>
          ) : null}
        </>
      ) : kind === "picture" ? (
        <>
          <Gap />
          <GroupedList>
            <GroupedRow
              icon="image"
              label={t(draft.picture ? "agentEmail.signature.change" : "agentEmail.signature.choose")}
              labelLines={0}
              disabled={picking}
              onPress={() => void choose("picture")}
            />
            {draft.picture ? (
              <GroupedRow
                icon="trash"
                label={t("agentEmail.signature.remove")}
                labelLines={0}
                onPress={() => change({ picture: null })}
              />
            ) : null}
          </GroupedList>
          {draft.picture ? null : <GroupedFooter>{t("agentEmail.signature.size")}</GroupedFooter>}
        </>
      ) : null}
      <GroupedHeader>{label}</GroupedHeader>
      <TextArea
        key={label}
        value={written}
        onChangeText={(text) => change(alone ? { text } : { line: text })}
        accessibilityLabel={label}
        placeholder={t("agentEmail.signature.example")}
        limit={limit}
        invalid={Boolean(error)}
        multiline={alone}
        minHeight={alone ? TWO_LINES : ONE_LINE}
        {...(alone ? {} : { returnKeyType: "done" as const })}
      />
      {error ? <GroupedFooter wrong>{error}</GroupedFooter> : null}
      {onFollow ? (
        <>
          <Gap />
          <GroupedList>
            <GroupedRow
              icon="undo"
              label={t("agentEmail.signature.follow")}
              labelLines={0}
              onPress={() => void send(onFollow)}
            />
          </GroupedList>
        </>
      ) : null}
    </SettingsPage>
  );
}

/** A sample email as it leaves with the draft: the server's picture, and the words as they are typed. */
function Preview({ of, agent, draft }: { of: SignatureOf; agent: string; draft: SignatureDraft }) {
  const { t } = useTranslation();
  const c = useColors();
  const signature = draftedSignature(draft);
  const shown = useSignaturePreview(useOrg().orgId, of, signature ?? undefined);
  const { kind } = draft;
  // The last one stands while the next is drawn, whichever kind it was.
  const picture = signature && kind !== "text" ? (shown.data?.picture ?? null) : null;
  // Its place, until one is chosen and while the first is drawn: what is under it doesn't move.
  const waits = kind !== "text" && !picture && (!signature || shown.isFetching);
  return (
    <View style={styles.preview}>
      <Text variant="subhead">{t("agentEmail.signature.sample")}</Text>
      {shown.isError && !shown.data ? (
        <LoadFailed size="inline" error={shown.error} onRetry={() => void shown.refetch()} />
      ) : (
        <EmailSignature
          agent={agent}
          picture={picture}
          art={
            waits ? (
              <View style={[signaturePlace, styles.waits, { backgroundColor: c.sunken }]}>
                {signature ? null : <Icon name="image" size={24} color={c.faint} />}
              </View>
            ) : undefined
          }
          lines={signatureWords(kind === "text" ? draft.text : draft.line)}
          ai={shown.data?.ai}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  preview: { padding: SPACE[4], gap: SPACE[4] },
  waits: { borderRadius: RADIUS.md, alignItems: "center", justifyContent: "center" },
});
