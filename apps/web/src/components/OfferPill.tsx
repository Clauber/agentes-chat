import type { IconName } from "@agenteschat/ui";
import type { ReactNode } from "react";
import { RequestOpen } from "@/components/RequestCard";

/** What asked for it, once taken: unseen and out of reach, in the room it took. */
const Held = ({ children }: { children: ReactNode }) => (
  <span className="offer__held" aria-hidden="true" inert>
    {children}
  </span>
);

/**
 * An agent's offer (ADR 0061), before and after it is taken: one pill that keeps its words, its reason and its details.
 * Taken (`done`), a check follows its words and what asked for it goes (the button, or, for who may not press it, the
 * line that said who may) while its room stays, so nothing under it moves. It waits for nobody then: in Bolhas it loses
 * its box and stands as a plain line, as every decided request does.
 */
export function OfferPill({
  mine,
  pending,
  done,
  who,
  action,
  below,
  ...pill
}: {
  /** The viewer may take it. */
  mine: boolean;
  icon: IconName;
  /** The logo of what it connects, in place of `icon`. */
  logo?: ReactNode;
  label: string;
  morphKey?: string;
  /** Taken and on its way ("Downloading the voice model"): said on a spinner in the check's place. */
  pending?: string | false | undefined;
  /** How it ended in a word or two ("Connected"), from live data: said on the check. */
  done?: string | false | undefined;
  /** For who may not take it: who may. */
  who?: ReactNode;
  action?: ReactNode;
  /** Its reason and its details. */
  below?: ReactNode;
  children: ReactNode;
}) {
  return (
    <RequestOpen
      {...pill}
      className="offer"
      mine={mine && !done}
      done={done || undefined}
      pending={pending || undefined}
      action={(done || pending) && action ? <Held>{action}</Held> : action}
      below={
        below || who ? (
          <>
            {below}
            {done && who ? <Held>{who}</Held> : who}
          </>
        ) : undefined
      }
    />
  );
}
