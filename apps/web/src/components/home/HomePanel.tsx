import type { HomePart } from "@agenteschat/client/lib/home";
import { Card, CardHorizon, MenuItem, MoreMenu } from "@agenteschat/ui";
import { type ReactNode, useRef } from "react";
import { useTranslation } from "react-i18next";

/**
 * The parts of Início that take the page's whole width where the others stand two by two: the widgets, and of an odd
 * run of panels between them the one that would stand alone. That is where I left off when it opens a line, for its
 * places read well side by side, else the run's last.
 */
export function wideParts(shown: readonly HomePart[]): Set<HomePart> {
  const wide = new Set<HomePart>();
  let run: HomePart[] = [];
  const close = () => {
    const recents = run.indexOf("recents");
    const alone = recents >= 0 && recents % 2 === 0 ? "recents" : run.at(-1);
    if (run.length % 2 && alone) wide.add(alone);
    run = [];
  };
  for (const key of shown) {
    if (key === "widgets") {
      close();
      wide.add(key);
    } else run.push(key);
  }
  close();
  return wide;
}

/**
 * A panel of Início (what waits on me, who works now, where I left off): its title and count, the way to the whole
 * list, and its own ⋯, which puts it away (`onHide`) or opens Personalizar (`onCustomize`). It is as tall as what it
 * holds or as the one beside it, and the horizon takes the room that leaves under its rows. `wide`: across the page,
 * its rows side by side while they fit.
 */
export function HomePanel({
  part,
  title,
  count = 0,
  more,
  wide = false,
  onHide,
  onCustomize,
  children,
}: {
  part: HomePart;
  title: string;
  count?: number;
  /** "Ver tudo", at the head's end. */
  more?: ReactNode;
  wide?: boolean;
  /** Left out while Início can't be changed (a workspace being deleted, its choice not come yet). */
  onHide?: (() => void) | undefined;
  onCustomize?: (() => void) | undefined;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const body = useRef<HTMLDivElement>(null);
  // What an item does runs once the menu is gone, so the focus goes where that leads, not back to the ⋯.
  const afterMenu = useRef<(() => void) | null>(null);
  const menu = t("widgets.menu.label");
  return (
    <Card as="section" className="wg home-panel" aria-label={title} data-part={part} data-wide={wide || undefined}>
      <div className="wg__head">
        <h2 className="wg__title">
          {title}
          {count > 0 && <span className="wg__badge">{count}</span>}
        </h2>
        {more}
        {onHide && onCustomize && (
          <MoreMenu
            label={`${menu}: ${title}`}
            title={menu}
            onClosed={() => {
              afterMenu.current?.();
              afterMenu.current = null;
            }}
          >
            <MenuItem icon="eyeOff" onSelect={() => (afterMenu.current = onHide)}>
              {t("home.customize.hide")}
            </MenuItem>
            <MenuItem icon="sliders" onSelect={() => (afterMenu.current = onCustomize)}>
              {t("home.customize.title")}
            </MenuItem>
          </MoreMenu>
        )}
      </div>
      <div ref={body} className="wg__body">
        {children}
      </div>
      <CardHorizon content={body} />
    </Card>
  );
}
