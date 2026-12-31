import { replacedWhen } from "@agenteschat/client/lib/wiki";
import { Button } from "@agenteschat/ui";
import type { Replaced } from "@agenteschat/ui/replaced";
import type { JSX } from "react";
import { useTranslation } from "react-i18next";
import { TYPED_VALUES } from "@/i18n";
import { Trans } from "@/i18n/Trans";

/** What a page says of itself, or of a part of it, once another one holds: the page to read, who confirmed it and when. */
export function ReplacedNote({
  replaced,
  link,
  onHolds,
}: {
  replaced: Replaced;
  /** The page that holds. */
  link: JSX.Element;
  /** It holds again. For who may edit the page. */
  onHolds?: () => void;
}) {
  const { t, i18n } = useTranslation();
  const { part } = replaced;
  const when = replacedWhen(t, i18n.language, replaced);
  return (
    <aside className="md__callout" data-kind="warning">
      <div className="ac-actline">
        <span>
          <b className="md__callout-title">
            <Trans
              i18nKey={part ? "wiki.replaced.part" : "wiki.replaced.page"}
              values={{ part }}
              components={{ page: link }}
              {...TYPED_VALUES}
            />
          </b>
          {when && <span className="md__callout-when">{when}</span>}
        </span>
        {onHolds && (
          <Button size="sm" onClick={onHolds}>
            {t("wiki.replaced.undo")}
          </Button>
        )}
      </div>
    </aside>
  );
}
