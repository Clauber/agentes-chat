import { SheetError } from "@agenteschat/live/spreadsheet";
import { useTranslation } from "react-i18next";
import { useAttempt } from "../shared/useAttempt";

/** Runs an edit of the spreadsheet, and says why one is refused. */
export function useSheetAttempt() {
  const { t } = useTranslation();
  return useAttempt((error) => t(`live.sheet.failed.${error instanceof SheetError ? error.reason : "other"}`));
}
