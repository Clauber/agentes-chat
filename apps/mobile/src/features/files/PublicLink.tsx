import { useDriveLink } from "@agenteschat/client";
import { errorText, knownErrorText, restrictionLine } from "@agenteschat/client/lib/errors";
import { upcomingAt } from "@agenteschat/client/lib/format";
import type { ReactElement } from "react";
import { useTranslation } from "react-i18next";
import { confirmAction, GroupedRow, useToast } from "@/ui";
import { useOrgId } from "../shared/hooks";
import { pickOne } from "../shared/PickerSheet";
import { successHaptic } from "../shared/parts";

export interface PublicLink {
  /** Its address, once there is one to copy. */
  url: string | null;
  /** It is being made: the one to copy is on its way. */
  making: boolean;
  /** It is being made, dated again or taken back. */
  busy: boolean;
  /** Its rows in the share tray's list. */
  rows: ReactElement[];
}

/**
 * A file's link for anyone who has it (ADR 0300, 0309), as rows of its share tray: a switch that makes it at once and
 * takes it back (which asks first: whoever has it loses it), saying beforehand what it opens and, under it while it is
 * on, when it ends. Apart from who sees the file in the workspace, which never publishes anything.
 */
export function usePublicLink(artifactId: string): PublicLink {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const { inspection, pending, publicUrl, neverExpires, setNeverExpires, publish, renew, revoke } = useDriveLink(
    useOrgId(),
    { artifactId },
    { onSuccess: successHaptic, onError: (e) => toast({ title: errorText(t, e, i18n.language), icon: "x" }) },
  );
  const link = inspection.data?.link;
  const failed = inspection.isError && !inspection.data;
  // Ended by whoever runs the server: it says why, with nothing to press.
  const ended = restrictionLine(t, inspection.data?.ended && "drive.link_ended", inspection.data?.ended);
  // Where the finger left it, while the server catches up; none before it is known.
  const on = pending === "publish" || (link !== undefined && link !== null && pending !== "revoke");
  const flip = () => {
    if (!on) return publish();
    confirmAction({
      title: t("publicLink.revokeTitle"),
      text: t("publicLink.revokeText"),
      action: t("publicLink.revoke"),
      onConfirm: revoke,
    });
  };
  const ends = () =>
    void pickOne({
      title: t("invites.expiresIn"),
      value: neverExpires ? "never" : null,
      options: [
        // One that ends gets its day again from now.
        { key: "day", label: t(neverExpires ? "publicLink.day" : "publicLink.renew") },
        { key: "never", label: t("publicLink.never") },
      ],
    }).then((key) => {
      if (key === "day") renew();
      else if (key === "never" && !neverExpires) setNeverExpires(true);
    });
  const rows = [
    <GroupedRow
      key="public"
      icon="globe"
      label={t("publicLink.title")}
      sub={
        failed
          ? (knownErrorText(t, inspection.error, i18n.language) ?? t("publicLink.failed"))
          : (ended ?? t("publicLink.file"))
      }
      subLines={0}
      {...(failed
        ? { action: { label: t("common.retry"), onPress: () => void inspection.refetch() } }
        : inspection.data && !ended
          ? { toggle: on, onPress: flip }
          : {})}
    />,
  ];
  if (on && link)
    rows.push(
      <GroupedRow
        key="ends"
        icon="clock"
        label={t("invites.expiresIn")}
        value={link.expiresAt ? upcomingAt(t, i18n.language, link.expiresAt) : t("publicLink.never")}
        menu
        onPress={ends}
      />,
    );
  return { url: on && publicUrl ? publicUrl : null, making: pending === "publish", busy: pending !== null, rows };
}
