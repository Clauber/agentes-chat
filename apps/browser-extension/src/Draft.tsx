import { Button, Icon } from "@agenteschat/ui";
import { useState } from "react";
import { Text } from "./Text";
import { t } from "./words";

/** An agent's answer to a draft request: the words to put in the field, apart from what it says of them. */
export function draftIn(body: string) {
  const block = /```[^\n`]*\n([\s\S]*?)\n?```/.exec(body);
  const text = block?.[1]?.trim();
  return block && text ? { text, about: body.slice(0, block.index).trim() } : null;
}

export type Placed = "in" | "out";
export type DraftActs = {
  /** What became of a message's words on the page, by the message's id. */
  placed: Record<string, Placed>;
  /** Whether the person is in a field on the page that takes them. None: no field of this page does. */
  field?: boolean;
  put: (id: string, text: string) => void;
  undo: (id: string) => void;
  shorter: () => void;
};

/** Words for the field the person is writing in (ADR 0341 §4). They stay theirs to send: nothing here sends. */
export function DraftCard({
  id,
  draft,
  last,
  acts,
}: {
  id: string;
  draft: { text: string; about: string };
  last: boolean;
  acts: DraftActs;
}) {
  const [copied, setCopied] = useState(false);
  const isIn = acts.placed[id] === "in";
  return (
    <section className="card">
      {draft.about && (
        <h2>
          <Text>{draft.about}</Text>
        </h2>
      )}
      <div className="inset words">{draft.text}</div>
      {last && (
        <>
          <p className="placed" aria-live="polite">
            {isIn && <Icon name="check" size={18} tone="ok" />}
            {isIn ? t("itsThere") : acts.field === false && t("whichField")}
          </p>
          <div className="choices">
            {isIn ? (
              <Button onClick={() => acts.undo(id)}>{t("undo")}</Button>
            ) : (
              <Button
                onClick={() =>
                  void navigator.clipboard.writeText(draft.text).then(
                    () => setCopied(true),
                    () => {},
                  )
                }
              >
                {t(copied ? "copied" : "copy")}
              </Button>
            )}
            {isIn || !acts.field ? (
              <Button onClick={acts.shorter}>{t("shorter")}</Button>
            ) : (
              <Button variant="primary" onClick={() => acts.put(id, draft.text)}>
                {t("putThere")}
              </Button>
            )}
          </div>
        </>
      )}
    </section>
  );
}
