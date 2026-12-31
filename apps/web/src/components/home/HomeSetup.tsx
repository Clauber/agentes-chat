import { type HomePart, type HomePlace, homeParts, isUsualHome, withPartShown } from "@agenteschat/client/lib/home";
import { Button, cx, PHONE_QUERY, Popover, Switch, useMatchMedia } from "@agenteschat/ui";
import { type Ref, useId } from "react";
import { useTranslation } from "react-i18next";
import { useGridDrag } from "@/lib/grid-drag";
import "./home-setup.css";

interface HomeSetupProps {
  parts: readonly HomePlace[];
  /** What each part is called on the page. */
  names: Readonly<Record<HomePart, string>>;
  /** The parts with nothing in them now, which show once there is. */
  empty: ReadonlySet<HomePart>;
  onChange: (parts: HomePlace[]) => void;
}

/**
 * "Personalizar", in Início's header: each part of the page with its switch and the grip that moves it (dragged, or by
 * its keys). A change shows at once on the page beside it and is kept on the person's home board, so their other
 * browsers and the desktop app show the same (ADR 0135, addendum of 2026-12-30). Open by `open`: a panel's own menu
 * opens it too.
 */
export function HomeSetup({
  open,
  onOpenChange,
  button,
  ...setup
}: HomeSetupProps & { open: boolean; onOpenChange: (open: boolean) => void; button?: Ref<HTMLButtonElement> }) {
  const { t } = useTranslation();
  const phone = useMatchMedia(PHONE_QUERY);
  const title = t("home.customize.title");
  return (
    <Popover
      open={open}
      onOpenChange={onOpenChange}
      label={title}
      side="bottom"
      align="end"
      className="home-setup"
      trigger={
        phone ? (
          <Button ref={button} size="sm" iconOnly icon="sliders" aria-label={title} title={title} />
        ) : (
          <Button ref={button} size="sm" icon="sliders" title={title}>
            {t("home.customize.open")}
          </Button>
        )
      }
    >
      <PartList {...setup} />
    </Popover>
  );
}

/** Mounted with the popover, so Esc in the middle of a drag reaches the drag before it reaches the popover. */
function PartList({ parts, names, empty, onChange }: HomeSetupProps) {
  const { t } = useTranslation();
  const id = useId();
  const grid = useGridDrag<{ id: HomePart; w: 1; h: 1 }, HTMLUListElement>({
    items: parts.map(({ key }) => ({ id: key, w: 1, h: 1 })),
    enabled: true,
    onDrop: ({ order }) => {
      onChange(order.flatMap((key) => parts.find((p) => p.key === key) ?? []));
      return true;
    },
    words: {
      picked: (x) => t("widgets.organize.picked", { title: names[x.id] }),
      moved: (x, position, total) => t("widgets.organize.moved", { title: names[x.id], position, total }),
      dropped: (x, position, total) => t("widgets.organize.dropped", { title: names[x.id], position, total }),
      canceled: (x) => t("widgets.organize.canceled", { title: names[x.id] }),
    },
  });
  return (
    <>
      <h2 className="home-setup__title">{t("home.customize.show")}</h2>
      <p id={`${id}-help`} className="ac-visually-hidden">
        {t("widgets.organize.help")}
      </p>
      <p className="ac-visually-hidden" aria-live="assertive">
        {grid.live}
      </p>
      <ul ref={grid.root} className="home-setup__list">
        {grid.entries.map((entry) => {
          if (entry.kind === "spot")
            return <li key={entry.key} className="wb-spot" data-spot style={entry.style} aria-hidden="true" />;
          const { item, state } = entry;
          const name = names[item.id];
          const shown = !parts.find((p) => p.key === item.id)?.hidden;
          const note = shown && empty.has(item.id) ? `${id}-${item.id}-note` : undefined;
          return (
            <li
              key={item.id}
              className={cx("home-setup__slot", state === "picked" && "is-picked")}
              data-slot={item.id}
              hidden={state === "hidden" || undefined}
              data-landing={state === "landing" || undefined}
              {...grid.cell(item)}
            >
              <div className="home-setup__row" data-shown={shown || undefined}>
                <Button
                  variant="ghost"
                  size="sm"
                  iconOnly
                  icon="grip"
                  className="home-setup__grip"
                  aria-label={t("shell.sidebarSetup.moveTool", { name })}
                  aria-describedby={`${id}-help`}
                  {...grid.grip(item)}
                />
                <label htmlFor={`${id}-${item.id}`} className="home-setup__name">
                  {name}
                  {note && (
                    <span id={note} className="home-setup__note">
                      {t("home.customize.later")}
                    </span>
                  )}
                </label>
                <Switch
                  id={`${id}-${item.id}`}
                  checked={shown}
                  onCheckedChange={(next) => onChange(withPartShown(parts, item.id, next))}
                  aria-describedby={note}
                />
              </div>
            </li>
          );
        })}
      </ul>
      {!isUsualHome(parts) && (
        <div className="home-setup__foot">
          <Button
            variant="ghost"
            size="sm"
            className="home-setup__reset"
            onClick={() => {
              grid.animateNext();
              onChange(homeParts());
            }}
          >
            {t("shell.sidebarSetup.reset")}
          </Button>
        </div>
      )}
    </>
  );
}
