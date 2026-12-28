import type { Artifact, LivePresent } from "@agenteschat/client";
import { whoSees } from "@agenteschat/client/lib/drive";
import { joinNames } from "@agenteschat/client/lib/format";
import { useTranslation } from "react-i18next";
import { useRowDirectory } from "../chat/row-data";
import { useInItNow } from "../live-files/shared/HereFaces";
import { usePeerLook } from "../live-files/shared/peers";
import { useMeId, useWhen } from "../shared/hooks";
import { kindKey } from "./logic";

/** Who changed a file last, and when ("Nilo · 13:20"). */
export function useLastChange() {
  const { t } = useTranslation();
  const dir = useRowDirectory();
  const me = useMeId() ?? "";
  const when = useWhen();
  return ({ updatedBy: by, updatedAt }: Pick<Artifact, "updatedBy" | "updatedAt">) => {
    const name = by.type === "person" && by.id === me ? t("sideColumn.you") : dir.nameOf(by);
    const time = when.short(updatedAt);
    return name ? t("mobile.drive.by", { name, when: time }) : time;
  };
}

/**
 * What a file says under its name, on its row and on its card: who is changing it now, else who changed it last and
 * when. And what only its page shows or nothing on it says, for who hears it: what it is, who may see it, who is in it.
 */
export function useFileSays(a: Artifact, present: readonly LivePresent[] | undefined) {
  const { t } = useTranslation();
  const dir = useRowDirectory();
  const me = useMeId() ?? "";
  const look = usePeerLook();
  const inItNow = useInItNow(present);
  const editing = present?.filter((one) => one.mode === "editing") ?? [];
  const last = useLastChange()(a);
  /** Who sees a private one; null for the workspace's. */
  const whose = whoSees(t, a, dir.nameOf, me);
  const names = joinNames(
    editing.map((one) => look(one).name),
    t,
  );
  return {
    line: editing.length > 0 ? t("mobile.drive.editing", { count: editing.length, names }) : last,
    editing,
    /** Who has it open only to read it. */
    looking: present?.filter((one) => one.mode !== "editing") ?? [],
    whose,
    said: [a.title, t(`mobile.drive.kind.${kindKey(a)}`), last, whose, inItNow].filter(Boolean).join(", "),
    /** Its menu among a screen reader's actions, where a finger holds it. */
    more: { name: "menu", label: t("drive.folderMore", { name: a.title }) },
  };
}
