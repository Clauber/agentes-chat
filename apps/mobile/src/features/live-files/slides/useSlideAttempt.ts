import { LiveEditError } from "@agenteschat/live";
import { useTranslation } from "react-i18next";
import { useAttempt } from "../shared/useAttempt";

const SAYS = {
  not_found: "live.slides.errors.notFound",
  too_many: "live.slides.errors.tooMany",
  too_large: "live.slides.errors.tooLarge",
  invalid: "live.slides.errors.invalid",
} as const satisfies Record<LiveEditError["code"], string>;

/** Runs an edit of the presentation, and says why one is refused. */
export function useSlideAttempt() {
  const { t } = useTranslation();
  return useAttempt((error) => t(SAYS[error instanceof LiveEditError ? error.code : "invalid"]));
}
