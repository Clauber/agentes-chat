import type { Approval, ApprovalEmail } from "@agenteschat/client";
import { withoutSignature } from "@agenteschat/client/lib/agent-email";
import { approvalWords } from "@agenteschat/client/lib/approval-origin";
import { approvalChange } from "@agenteschat/client/lib/approval-review";
import {
  approvalLetter,
  approvalLetterTo,
  approvalPostFiles,
  ownRequestWords,
} from "@agenteschat/client/lib/approval-words";
import { textParts } from "@agenteschat/client/lib/text";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { Excerpt, Text, useFontScale } from "@/ui";
import { SPACE } from "@/ui/rhythm";
import { EmailSignature } from "../agents/SignatureParts";
import { MessageText } from "../chat/MessageText";
import { useDirectory } from "../shared/hooks";
import { approvalTable } from "./logic";
import { useConnectorNamer } from "./parts";

/**
 * What a request is about to write, on a paper of its own in its tray (ADR 0273, ADR 0339): an email as it goes, a
 * message a connector sends, a description or a comment as the app draws one, a post with the names of the files it
 * makes public over its text, or what an agent says it will do in its own request. Nothing for an action that writes no
 * text: its values are in the details.
 *
 * One to read first (`Approval.readFirst`) is never cut, and is plain text to its last value: what is approved is what
 * was read.
 */
export function RequestPaper({ approval: a }: { approval: Approval }) {
  const { t } = useTranslation();
  const whole = t("approval.seeWholeText");
  if (a.email) {
    return (
      <Excerpt
        head={<EmailHead email={a.email} />}
        more={a.readFirst ? undefined : t("mobile.approval.sheet.wholeEmail")}
      >
        <EmailLetter email={a.email} agentId={a.agentId} />
      </Excerpt>
    );
  }
  if (a.readFirst) return <WholeValues approval={a} />;
  const letter = approvalLetter(a);
  if (letter) {
    const to = approvalLetterTo(t, letter);
    return (
      <Excerpt
        head={
          to ? (
            <Text variant="footnote" tone="muted">
              {to}
            </Text>
          ) : null
        }
        more={whole}
      >
        <Letter subject={letter.subject} body={letter.body} />
      </Excerpt>
    );
  }
  const change = approvalChange(a);
  const files = approvalPostFiles(a);
  if (change || files) {
    return (
      <Excerpt
        head={
          <>
            {change && files ? <Addresses label={t("issues.files.title")} who={[files]} /> : null}
            <Text variant="footnote" tone="muted">
              {change ? t(`approval.change.${change.kind}`) : t("issues.files.title")}
            </Text>
          </>
        }
        more={whole}
      >
        {change ? <MessageText body={change.text} card selectable={false} /> : <PlainWords text={files} />}
      </Excerpt>
    );
  }
  const own = ownRequestWords(a);
  if (!own || oneLine(own) === approvalWords(a)) return null;
  return (
    <Excerpt more={whole}>
      <Text variant="subhead">{own}</Text>
    </Excerpt>
  );
}

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

function Letter({ subject, body }: { subject: string; body: string }) {
  return (
    <View style={styles.letter}>
      {subject ? <Text variant="cardTitle">{subject}</Text> : null}
      {body ? <PlainWords text={body} /> : null}
    </View>
  );
}

/** An email's words, and under an agent's own the picture it leaves with. */
function EmailLetter({ email, agentId }: { email: ApprovalEmail; agentId: string }) {
  const { t } = useTranslation();
  const { subject, body } = email;
  const signature = email.signature?.picture ? email.signature : null;
  const agent = useDirectory().agentById.get(agentId)?.name ?? "";
  return (
    <View style={styles.signed}>
      <Letter
        subject={subject || t("approval.email.noSubject")}
        body={signature ? withoutSignature(body, signature) : body}
      />
      {signature ? <EmailSignature agent={agent} {...signature} /> : null}
    </View>
  );
}

/** A text as typed, never as Markdown. */
export function PlainWords({ text }: { text: string }) {
  return (
    <View>
      {/* iOS draws nothing for a text view thousands of points tall: a long text is several, one under another. */}
      {textParts(text).map((part, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: the parts of one text, always in its order
        <Text key={i} variant="subhead" tone="ink2">
          {part}
        </Text>
      ))}
    </View>
  );
}

/** Every value a request to read first runs with, whole, each under its label. */
function WholeValues({ approval: a }: { approval: Approval }) {
  const { t } = useTranslation();
  const values = approvalTable(a, Number.POSITIVE_INFINITY, useConnectorNamer(a), true, t("issues.files.title"));
  if (values.length === 0) return null;
  return (
    <Excerpt>
      <View style={styles.values}>
        {values.map(({ label, value }, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: two values may share a label, and their order is the request's
          <View key={i} style={styles.value}>
            <Text variant="footnote" tone="muted">
              {label ?? t("mobile.approval.sheet.service")}
            </Text>
            <PlainWords text={value || t("agentPage.empty")} />
          </View>
        ))}
      </View>
    </Excerpt>
  );
}

/** Who it goes from and to, a line each, and the message it answers or forwards. */
function EmailHead({ email }: { email: ApprovalEmail }) {
  const { t } = useTranslation();
  const { original } = email;
  const forwards = email.verb === "forward";
  return (
    <>
      <Addresses label={t("approval.email.from")} who={[email.from || email.mailbox]} note={email.provider} />
      <Addresses label={t("approval.email.to")} who={email.to} />
      <Addresses label={t("approval.email.cc")} who={email.cc} />
      <Addresses label={t("approval.email.bcc")} who={email.bcc} />
      {original ? (
        <Text variant="footnote" tone="muted">
          {original.from
            ? t(forwards ? "mobile.approval.forwardsFrom" : "mobile.approval.answersFrom", {
                subject: original.subject,
                from: original.from,
              })
            : t(forwards ? "mobile.approval.forwards" : "mobile.approval.answers", { subject: original.subject })}
        </Text>
      ) : null}
    </>
  );
}

/** The labels' column, so what they name starts one under the other: "Para" and its like in most languages. */
const LABEL = 36;

function Addresses({ label, who, note }: { label: string; who: readonly string[]; note?: string | null }) {
  const scale = useFontScale();
  if (who.length === 0) return null;
  return (
    <View style={styles.addresses} accessible>
      <Text variant="footnote" tone="muted" style={{ minWidth: LABEL * scale }}>
        {label}
      </Text>
      <Text variant="footnote" tone="ink" style={styles.who}>
        {who.join(", ")}
        {note ? (
          <Text variant="footnote" tone="muted">
            {` · ${note}`}
          </Text>
        ) : null}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  letter: { gap: SPACE[1] },
  signed: { gap: SPACE[4] },
  values: { gap: SPACE[3] },
  value: { gap: SPACE[1] },
  addresses: { flexDirection: "row", gap: SPACE[2] },
  who: { flex: 1, minWidth: 0 },
});
