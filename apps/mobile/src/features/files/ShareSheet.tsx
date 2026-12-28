import { type ArtifactDetail, useArtifact } from "@agenteschat/client";
import { onlyItsConversation, whoSees } from "@agenteschat/client/lib/drive";
import { isGone } from "@agenteschat/client/lib/errors";
import { filePath } from "@agenteschat/client/lib/message-links";
import { modeKey } from "@agenteschat/client/lib/workspace-mode";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { serverUrl } from "@/lib/server";
import { useOrg } from "@/providers/org";
import {
  Button,
  DECISION_STAYS,
  DecisionMade,
  DecisionRow,
  EmptyState,
  GroupedFooter,
  GroupedList,
  GroupedRow,
  Locked,
  SheetFoot,
  SheetScreen,
  SheetTitle,
  SkeletonList,
  useDecisionMade,
  useSheetWay,
  useToast,
} from "@/ui";
import { kindKey } from "../drive/logic";
import { LoadFailed } from "../shared/FirstUse";
import { useDirectory, useMeId, useOrgId } from "../shared/hooks";
import { copyText, successHaptic } from "../shared/parts";
import { FileAccessPage, readsAccessOnly } from "./FileAccess";
import { FilePage } from "./FilePreview";
import { type PublicLink, usePublicLink } from "./PublicLink";

/**
 * Compartilhar on the phone (ADR 0157, 0202, 0339), in a tray led by the file's own small page: who sees it, opening on
 * the levels (`FileAccessPage`), its public link as a switch (`usePublicLink`), and at the foot the one thing people
 * come for, its link, which says it was copied and goes. While the file has a public link, that is the one to copy.
 */
export function FileShareSheet({ id }: { id: string }) {
  return (
    <SheetScreen fit>
      <Share id={id} />
    </SheetScreen>
  );
}

function Share({ id }: { id: string }) {
  const { t } = useTranslation();
  const query = useArtifact(useOrgId(), id);
  const a = query.data;
  if (a) {
    // Who only looks makes no public link, but in a public channel whoever edits the file does.
    const publicChannel = a.audience.kind === "channel" && !a.audience.private;
    const publishes = !readsAccessOnly(a) || (publicChannel && a.myAccess === "edit");
    return publishes ? <Published artifact={a} /> : <File artifact={a} />;
  }
  return (
    <>
      <SheetTitle />
      {/* The rows' shape while the file's details come; a file that's gone says so, a failure offers to try again. */}
      {isGone(query.error) ? (
        <EmptyState size="inline" icon="file" title={t("errors.artifact.notFound")} />
      ) : query.isError ? (
        <LoadFailed error={query.error} onRetry={() => void query.refetch()} />
      ) : (
        <SkeletonList rows={2} />
      )}
    </>
  );
}

const Published = ({ artifact }: { artifact: ArtifactDetail }) => (
  <File artifact={artifact} link={usePublicLink(artifact.id)} />
);

/** The small page that leads the tray. */
const PAGE = { width: 56, height: 64 };

function File({ artifact: a, link }: { artifact: ArtifactDetail; link?: PublicLink }) {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const { org } = useOrg();
  const dir = useDirectory();
  const meId = useMeId() ?? "";
  const { push } = useSheetWay();
  const { copied, copy, stay } = useCopy();
  const made = useDecisionMade(copied ? { done: true, words: t("common.copied") } : null, true);
  const makerName = dir.nameOf(a.createdBy);
  const url = link?.url ?? null;
  const own = `${serverUrl().replace(/\/+$/, "")}${filePath(orgId, a.id)}`;
  const whose = [t(`mobile.drive.kind.${kindKey(a)}`), makerName].filter(Boolean).join(" · ");
  // A file only its conversation sees, or its maker: its link opens for nobody else.
  const closed = url
    ? null
    : !onlyItsConversation(a)
      ? null
      : a.audience.kind !== "workspace"
        ? t("share.onlyHere")
        : a.createdBy.type === "person" && a.createdBy.id === meId
          ? t("share.onlyYouLink")
          : t("share.onlyMakerLink", { name: makerName });
  return (
    <>
      <SheetTitle
        leading={<FilePage artifact={a} {...PAGE} />}
        title={a.title}
        subtitle={whose}
        label={[t("share.title", { name: a.title }), whose].join(", ")}
      />
      <Locked when={link?.busy ?? false}>
        <GroupedList>
          <GroupedRow
            icon="members"
            label={t("whoSees.label")}
            value={whoSees(t, a, dir.nameOf, meId) ?? t(modeKey(org, "whoSees.everyone"))}
            chevron
            onPress={() => {
              stay();
              push?.(<FileAccessPage id={a.id} />);
            }}
          />
          {link?.rows}
          {url ? <GroupedRow icon="link" label={t("share.copyLink")} onPress={() => void copy(own)} /> : null}
        </GroupedList>
      </Locked>
      {closed ? <GroupedFooter>{closed}</GroupedFooter> : null}
      <SheetFoot>
        <DecisionMade.Provider value={made}>
          <DecisionRow
            main={
              <Button
                variant="primary"
                wide
                label={t(copied && !made ? "common.copied" : url ? "publicLink.copy" : "share.copyLink")}
                loading={link?.making ?? false}
                onPress={() => void copy(url ?? own)}
              />
            }
          />
        </DecisionMade.Provider>
      </SheetFoot>
    </>
  );
}

/** Copies a link: the button that did it says so, and the tray goes once that was read, unless the person stays. */
function useCopy() {
  const { t } = useTranslation();
  const toast = useToast();
  const { close } = useSheetWay();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const goes = setTimeout(() => close?.(), DECISION_STAYS);
    return () => clearTimeout(goes);
  }, [copied, close]);
  return {
    copied,
    stay: () => setCopied(false),
    copy: async (address: string) => {
      const ok = await copyText(address);
      if (ok) successHaptic();
      else toast({ title: t("mobile.app.failed"), icon: "x" });
      setCopied(ok);
    },
  };
}
