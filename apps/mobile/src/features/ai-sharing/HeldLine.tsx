import { useTranslation } from "react-i18next";
import { ComposerNote, RowAction } from "@/ui";

/** In the field after "Agora não": the words are still there, not sent, and the question is one tap away. */
export function HeldLine({ onReview }: { onReview: () => void }) {
  const { t } = useTranslation();
  return (
    <ComposerNote icon="alert" acts={<RowAction strong label={t("mobile.aiSharing.review")} onPress={onReview} />}>
      {t("mobile.aiSharing.held")}
    </ComposerNote>
  );
}
