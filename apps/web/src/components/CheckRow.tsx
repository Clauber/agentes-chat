import { Checkbox } from "@agenteschat/ui";
import type { ReactNode } from "react";
import "./check-row.css";

/**
 * One of several to pick in a dialog's list: its check, its face, its name and a few quiet words, at the row's end while
 * they fit beside the name, else under it.
 */
export function CheckRow({
  id,
  lead,
  name,
  about,
  checked,
  off = false,
  onChange,
}: {
  id: string;
  /** A face or a mark, 24 wide at most. */
  lead: ReactNode;
  name: string;
  about?: string | null | undefined;
  checked: boolean;
  /** Shown as it is, not to change here. */
  off?: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <label htmlFor={id} className="scope-row check-row" data-off={off || undefined}>
      <Checkbox id={id} checked={checked} disabled={off} onCheckedChange={(on) => onChange(on === true)} />
      <span className="check-row__lead">{lead}</span>
      <span className="check-row__text">
        <span className="check-row__name">{name}</span>
        {about && <span className="check-row__about">{about}</span>}
      </span>
    </label>
  );
}
