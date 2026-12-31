import { useWikiAction, useWikiPage, type WikiPageSummary } from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import { partsOf, partToName } from "@agenteschat/client/lib/wiki";
import { pathSaid } from "@agenteschat/client/lib/wiki-places";
import {
  Button,
  Dialog,
  DialogBody,
  DialogFooter,
  Field,
  FormStack,
  Icon,
  Locked,
  SearchSelect,
  type SelectOption,
} from "@agenteschat/ui";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/components/org-context";
import { useToast } from "@/lib/toast";

/** All of the page, among its parts (no part is named so). */
const WHOLE = "/";

/** Two pages disagree: which one holds instead of this one, or of a part of it. */
export function WikiReplaceDialog({
  page,
  pages,
  onClose,
}: {
  page: WikiPageSummary;
  pages: WikiPageSummary[];
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const toast = useToast();
  const action = useWikiAction(org.id);
  const { data } = useWikiPage(org.id, page.slug);
  const [by, setBy] = useState<string>();
  const [part, setPart] = useState(WHOLE);
  const headings = data ? partsOf(data) : [];
  const parts = part === WHOLE || headings.includes(part) ? headings : [...headings, part];
  const holds = pages.find(({ slug }) => slug === by);
  const go = () =>
    holds &&
    action.mutate(
      { type: "replaced", slug: page.slug, by: holds.slug, part: part === WHOLE ? undefined : part },
      {
        onSuccess: () => {
          toast.show(t("wiki.replaced.done", { title: holds.title }), "success");
          onClose();
        },
        onError: (e) => toast.show(errorText(t, e, i18n.language), "error"),
      },
    );
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t("wiki.replaced.title", { title: page.title })}
      description={t("wiki.replaced.hint")}
    >
      <DialogBody>
        <Locked when={action.isPending}>
          <FormStack>
            <Field label={t("wiki.replaced.by")}>
              <SearchSelect
                value={by}
                onValueChange={setBy}
                options={pages
                  .filter(({ slug }) => slug !== page.slug)
                  .map(
                    ({ slug, title, folder }): SelectOption => ({
                      value: slug,
                      label: title,
                      description: folder && pathSaid(folder),
                      leading: <Icon name="document" size={16} />,
                    }),
                  )}
                placeholder={t("wiki.replaced.choose")}
                labels={{
                  search: t("wiki.replaced.search"),
                  searchPlaceholder: t("wiki.replaced.search"),
                  list: t("wiki.replaced.by"),
                }}
              />
            </Field>
            <Field label={t("wiki.replaced.what")}>
              <SearchSelect
                value={part}
                onValueChange={setPart}
                options={[
                  { value: WHOLE, label: t("wiki.replaced.whole") },
                  ...parts.map((text) => ({ value: text, label: text })),
                ]}
                create={(typed) => {
                  const text = partToName(typed, parts);
                  return text
                    ? {
                        value: text,
                        label: t("wiki.replaced.onlyPart", { part: text }),
                        leading: <Icon name="plus" size={16} />,
                      }
                    : undefined;
                }}
                labels={{
                  search: t("wiki.replaced.searchPart"),
                  searchPlaceholder: t("wiki.replaced.searchPart"),
                  list: t("wiki.replaced.what"),
                }}
              />
            </Field>
          </FormStack>
        </Locked>
      </DialogBody>
      <DialogFooter>
        <Button onClick={onClose}>{t("common.cancel")}</Button>
        <Button variant="primary" loading={action.isPending} disabled={!holds} onClick={go}>
          {t("wiki.replaced.go")}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}
