import type { QuestionEmail } from "@agenteschat/client/lib/agent-questions";
import { useTranslation } from "react-i18next";
import { Fact, Facts, SheetTitle, Text } from "@/ui";
import { useSheet } from "../shared/SheetHost";
import { parseInline } from "./logic";
import { Spans } from "./MessageSpans";

/** Opens what a question asked for an email leaves off its card; null when there is no more of it. */
export function useQuestionEmailSheet(email: QuestionEmail | null): (() => void) | null {
  const sheet = useSheet();
  return email?.subject || email?.why ? () => sheet.open(<QuestionEmailSheet email={email} />) : null;
}

/** The email's subject and why the agent asks, as the web's "Details". */
function QuestionEmailSheet({ email: { subject, why } }: { email: QuestionEmail }) {
  const { t } = useTranslation();
  return (
    <>
      <SheetTitle title={t("common.details")} />
      {subject ? (
        <Facts>
          <Fact key="subject" icon="mail" label={t("approval.email.subject")} value={subject} />
        </Facts>
      ) : null}
      {why ? (
        <Text variant="body" tone="ink2">
          <Spans inline={parseInline(why)} line="body" />
        </Text>
      ) : null}
    </>
  );
}
