import { useWikiAction, type WikiPage } from "@agenteschat/client";
import { toggleTask } from "@agenteschat/client/lib/wiki";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useToast } from "@/ui";
import { useFailed } from "../routines/hooks";
import { useOrgId } from "../shared/hooks";
import { errorHaptic, useLatest } from "../shared/parts";

/** A text ahead of the page's own, up to the version that has it: none yet while it is on its way. */
interface Ahead {
  body: string;
  until: number;
}

/**
 * The tasks of a page's text, ticked where they are read: a tick shows at once and is saved behind it, each over the
 * version the last one made, so several in a row don't stand in each other's way. One that didn't go through (somebody
 * changed the text meanwhile) takes back those still waiting, and says why.
 */
export function useTicks(page: WikiPage | undefined, refetch: () => unknown) {
  const { t } = useTranslation();
  const toast = useToast();
  const failed = useFailed();
  const action = useWikiAction(useOrgId());
  const [ahead, setAhead] = useState<Ahead | null>(null);
  const body = !page ? "" : ahead && page.version < ahead.until ? ahead.body : page.body;
  const now = useRef({ page, body });
  now.current = { page, body };
  const queue = useRef<Promise<WikiPage | null>>(Promise.resolve(null));
  const left = useRef(0);
  /** Which run of them it is: one refused ends it, for those behind it too. */
  const run = useRef(0);

  const save = async (line: number, last: WikiPage | null) => {
    const read = now.current.page;
    const over = last && (!read || last.version > read.version) ? last : read;
    if (!over) return null;
    const input = { body: toggleTask(over.body, line), baseVersion: over.version };
    return action.mutateAsync({ type: "update", slug: over.slug, input });
  };
  const refused = (error: unknown) => {
    run.current += 1;
    setAhead(null);
    if ((error as { code?: string }).code === "version_conflict") {
      errorHaptic();
      void refetch();
      toast({ title: t("mobile.wiki.taskConflict"), icon: "x" });
    } else failed(error);
    return null;
  };
  const tick = useLatest((line: number) => {
    const next = toggleTask(now.current.body, line);
    if (next === now.current.body) return;
    now.current.body = next;
    setAhead({ body: next, until: Number.POSITIVE_INFINITY });
    left.current += 1;
    const mine = run.current;
    queue.current = queue.current.then(async (last) => {
      const saved = mine === run.current ? await save(line, last).catch(refused) : null;
      left.current -= 1;
      if (saved && left.current === 0) setAhead((was) => was && { ...was, until: saved.version });
      return saved;
    });
  });
  return { body, tick };
}
