import { useWikiAction, useWikiPage, type WikiPageSummary } from "@agenteschat/client";
import { partsOf, partToName } from "@agenteschat/client/lib/wiki";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button, GroupedList, GroupedRow, Locked, SheetFoot, SheetTitle, useSheetWay, useToast } from "@/ui";
import { useFailed } from "../routines/hooks";
import { useHoldWhileBusy } from "../shared/hold-screen";
import { useOrgId } from "../shared/hooks";
import { type PickOption, pickOne } from "../shared/PickerSheet";
import { PromptForm } from "../shared/PromptForm";
import { successHaptic } from "../shared/parts";
import { useSheet } from "../shared/SheetHost";
import { pathSaid } from "./logic";

/** What isn't one of the page's parts. */
const WHOLE = "/whole";
const NAMED = "/named";

/** Two pages disagree: which one holds instead of this one, or of a part of it. */
export function WikiReplaceTray({ page, pages }: { page: WikiPageSummary; pages: WikiPageSummary[] }) {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const sheet = useSheet();
  const way = useSheetWay();
  const toast = useToast();
  const failed = useFailed();
  const action = useWikiAction(orgId);
  const went = useHoldWhileBusy(action.isPending);
  const { data } = useWikiPage(orgId, page.slug);
  const [by, setBy] = useState<string>();
  /** "" for the whole page. */
  const [part, setPart] = useState("");
  const holds = pages.find(({ slug }) => slug === by);
  const headings = data ? partsOf(data) : [];
  const parts = !part || headings.includes(part) ? headings : [...headings, part];

  const choosePage = async () => {
    const key = await pickOne({
      title: t("wiki.replaced.by"),
      search: true,
      value: by,
      options: pages
        .filter(({ slug }) => slug !== page.slug)
        .map(
          ({ slug, title, folder }): PickOption => ({
            key: slug,
            label: title,
            sub: folder ? pathSaid(folder) : undefined,
            leading: { kind: "icon", name: "doc" },
          }),
        ),
    });
    if (key !== null) setBy(key);
  };
  const choosePart = async () => {
    const key = await pickOne({
      title: t("wiki.replaced.what"),
      acts: true,
      value: part || WHOLE,
      options: [
        { key: WHOLE, label: t("wiki.replaced.whole") },
        ...parts.map((text) => ({ key: text, label: text })),
        { key: NAMED, label: t("wiki.replaced.namePart"), leading: { kind: "icon", name: "plus" }, section: "" },
      ],
    });
    if (key === NAMED) way.push?.(<NamePart parts={parts} onName={setPart} />);
    else if (key !== null) setPart(key === WHOLE ? "" : key);
  };
  const replace = () =>
    holds &&
    void action.mutateAsync({ type: "replaced", slug: page.slug, by: holds.slug, part: part || undefined }).then(() => {
      successHaptic();
      toast({ title: t("wiki.replaced.done", { title: holds.title }) });
      went(() => sheet.close());
    }, failed);
  return (
    <>
      <SheetTitle title={t("wiki.replaced.title", { title: page.title })} subtitle={t("wiki.replaced.hint")} />
      <Locked when={action.isPending}>
        <GroupedList>
          <GroupedRow
            label={t("wiki.replaced.by")}
            value={holds?.title ?? t("wiki.replaced.choose")}
            menu
            onPress={() => void choosePage()}
          />
          <GroupedRow
            label={t("wiki.replaced.what")}
            value={part || t("wiki.replaced.whole")}
            menu
            onPress={() => void choosePart()}
          />
        </GroupedList>
      </Locked>
      <SheetFoot>
        <Button
          variant="primary"
          wide
          label={t("wiki.replaced.go")}
          loading={action.isPending}
          disabled={!holds}
          onPress={replace}
        />
      </SheetFoot>
    </>
  );
}

/** A part the page has no heading for. */
function NamePart({ parts, onName }: { parts: string[]; onName: (part: string) => void }) {
  const { t } = useTranslation();
  const { back } = useSheetWay();
  return (
    <PromptForm
      title={t("wiki.replaced.namePart")}
      placeholder={t("wiki.replaced.what")}
      submitLabel={t("common.continue")}
      limit={{ max: 120 }}
      onSubmit={(typed) => {
        onName(partToName(typed, parts) ?? typed);
        back?.();
      }}
    />
  );
}
