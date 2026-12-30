import type { ArtifactDetail } from "@agenteschat/client";
import { useTranslation } from "react-i18next";
import { Button, EmptyState } from "@/ui";
import { PaperScreen } from "../../shared/PaperScreen";
import type { useFileActions } from "../actions";
import { useFilePage } from "./useFilePage";

/**
 * A file the phone doesn't draw: it opens in another app. `tooLarge`: it would, were it not for its size. `title`: what
 * to say of one of a kind the phone does draw, damaged or closed by a password.
 */
export function NoPreview({
  detail,
  tooLarge = false,
  title,
}: {
  detail: ArtifactDetail;
  tooLarge?: boolean;
  title?: string;
}) {
  const [{ actions, ...page }, file] = useFilePage(detail);
  return (
    // The page's own button sends a copy: its bar has no second one.
    <PaperScreen {...page} actions={tooLarge ? actions : actions.filter(({ icon }) => icon !== "share")}>
      <NothingToShow file={file} tooLarge={tooLarge} title={title} />
    </PaperScreen>
  );
}

/** What stands in its place, and what to do with it. */
export function NothingToShow({
  file,
  tooLarge = false,
  title,
}: {
  file: ReturnType<typeof useFileActions>;
  tooLarge?: boolean;
  title?: string | undefined;
}) {
  const { t } = useTranslation();
  // One this large is saved without being read here first.
  const does = tooLarge ? "download" : "share";
  return (
    <EmptyState
      size="page"
      icon="file"
      title={title ?? t("mobile.files.noPreviewTitle")}
      subtitle={tooLarge ? t("files.tooBigToPreview") : t("mobile.files.noPreview")}
      action={
        <Button
          variant="primary"
          centered
          label={tooLarge ? t("artifacts.download") : t("mobile.files.sendCopy")}
          loading={file.busy === does}
          disabled={file.busy !== null}
          onPress={() => void (tooLarge ? file.download() : file.share())}
        />
      }
    />
  );
}
