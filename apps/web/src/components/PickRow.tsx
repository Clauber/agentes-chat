import { Button, Checkbox } from "@agenteschat/ui";
import { type ReactNode, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import "./pick-row.css";

/**
 * An item to pick from a list (`ul.pick-rows`): its box, its name with a quiet line after it, what ends its line
 * (Editar, the arrow that opens its whole text), and under them its text opened in place or the fields that edit it.
 */
export function PickRow({
  title,
  line,
  lead,
  label,
  on,
  disabled,
  quiet,
  onToggle,
  text,
  end,
  error,
  children,
}: {
  title: string;
  line?: ReactNode;
  lead?: ReactNode;
  /** The box's name for screen readers. */
  label: string;
  on: boolean;
  disabled?: boolean;
  /** Its words go muted: an item left out of what comes whole. */
  quiet?: boolean;
  onToggle: (on: boolean) => void;
  /** The item's whole text (instructions, a page, what a routine asks), opened under it by the arrow. */
  text?: string;
  end?: ReactNode;
  /** Why its last press didn't go through, under the line at the row's width. */
  error?: string;
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  const id = useId();
  const [open, setOpen] = useState(false);
  return (
    <li className="pick-row" data-off={quiet || undefined}>
      <span className="pick-row__box">
        <Checkbox
          id={id}
          checked={on}
          disabled={disabled}
          onCheckedChange={onToggle}
          aria-label={label}
          aria-describedby={[line && `${id}-line`, error && `${id}-error`].filter(Boolean).join(" ") || undefined}
        />
      </span>
      <div className="pick-row__body">
        <div className="pick-row__head">
          {lead && (
            <span className="pick-row__lead" aria-hidden="true">
              {lead}
            </span>
          )}
          <label htmlFor={id} className="pick-row__text">
            <span className="pick-row__title">
              <bdi>{title}</bdi>
            </span>
            {line && (
              <span id={`${id}-line`} className="pick-row__line">
                {" "}
                {line}
              </span>
            )}
          </label>
          {end}
          {text && !children && (
            <Button
              size="sm"
              variant="ghost"
              iconOnly
              icon={open ? "chevronUp" : "chevronDown"}
              className="pick-row__end"
              aria-expanded={open}
              aria-controls={`${id}-text`}
              aria-label={t("agentPackage.showText", { name: title })}
              onClick={() => setOpen(!open)}
            />
          )}
        </div>
        {error && (
          <p id={`${id}-error`} className="ac-field__error pick-row__error">
            {error}
          </p>
        )}
        {children ??
          (text && open && (
            <p id={`${id}-text`} className="pick-row__full">
              {text}
            </p>
          ))}
      </div>
    </li>
  );
}
