import { heldWhole } from "@agenteschat/client/lib/format";
import { breaksAfterSlashes } from "@agenteschat/client/lib/text";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Share } from "react-native";
import { useOrg } from "@/providers/org";
import { GroupedList, GroupedRow, useToast } from "@/ui";
import { copyText, successHaptic } from "../shared/parts";

/** How long "Copied" stays on the copy row. */
const COPIED_MS = 1800;
/** The address row while the link is first made: the three lines its address takes, so nothing moves. */
const ADDRESS_PENDING = "…\n\u00a0\n\u00a0";

/**
 * An invitation link wherever one shows: its address whole, then Copy and Share. `url` null: the link is being made.
 * `off`: the address shows, but nothing copies or shares it yet.
 */
export function InviteLinkList({ url, off = false }: { url: string | null; off?: boolean }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const toast = useToast();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), COPIED_MS);
    return () => clearTimeout(timer);
  }, [copied]);
  const copy = async () => {
    if (!url) return;
    // A copy the system refused says so, never a row that did nothing.
    if (!(await copyText(url))) return toast({ title: t("mobile.app.failed"), icon: "x" });
    successHaptic();
    setCopied(true);
  };
  const share = () => {
    if (!url) return;
    void Share.share({ message: t("mobile.onb.shareMessage", { org: org?.name ?? "", url }) }).catch(() => undefined);
  };
  const disabled = off || !url;
  return (
    <GroupedList>
      {/* Broken after its slashes, never at a hyphen. */}
      <GroupedRow
        icon="link"
        label={url ? breaksAfterSlashes(heldWhole(url)) : ADDRESS_PENDING}
        labelLines={0}
        faint={!url}
      />
      <GroupedRow
        icon={copied ? "check" : "copy"}
        label={copied ? t("common.copied") : t("members.copyLink")}
        disabled={disabled}
        onPress={() => void copy()}
      />
      <GroupedRow icon="share" label={t("mobile.joinRequests.share")} disabled={disabled} onPress={share} />
    </GroupedList>
  );
}
