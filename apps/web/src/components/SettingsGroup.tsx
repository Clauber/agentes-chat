import { Button, Icon } from "@agenteschat/ui";
import { type ReactNode, useId, useState } from "react";
import { useKeptId } from "@/hooks/useKeptId";
import { STORAGE_KEYS } from "@/lib/storage";
import "./settings-group.css";

/**
 * A part of the settings list that opens and closes by its header: Advanced, and This {{device}} in the desktop app.
 * Closed at first, then as the person left it on this device. While it holds the page on screen it stays open, so the
 * marked row is always in sight, and it is still open after leaving that page, so the list doesn't move under the
 * pointer. Closed, `summary` (its rows' mark) shows on the header.
 */
export function SettingsGroup({
  id,
  title,
  current = false,
  summary,
  children,
}: {
  /** What the person's choice is kept by. */
  id: string;
  title: string;
  /** It holds the page on screen. */
  current?: boolean;
  summary?: ReactNode;
  children: ReactNode;
}) {
  const titleId = useId();
  const listId = useId();
  const [kept, keep] = useKeptId(STORAGE_KEYS.settingsOpened, id);
  const [visited, setVisited] = useState(current);
  if (current && !visited) setVisited(true);
  const open = visited || kept;
  const toggle = () => {
    if (current) return;
    setVisited(false);
    keep(!open);
  };
  return (
    <div className="settings__group">
      <h2 className="settings__group-head" id={titleId}>
        <Button
          variant="bare"
          className="settings__link"
          aria-expanded={open}
          aria-controls={open ? listId : undefined}
          aria-disabled={current || undefined}
          onClick={toggle}
        >
          <Icon name={open ? "chevronDown" : "chevronRight"} />
          {title}
          {!open && summary}
        </Button>
      </h2>
      {open && (
        <ul id={listId} aria-labelledby={titleId}>
          {children}
        </ul>
      )}
    </div>
  );
}
