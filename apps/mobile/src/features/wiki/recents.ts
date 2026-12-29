import { readValueSync, STORED, writeValueSync } from "@/lib/storage";
import { parseRecents, withRecent } from "./logic";

const kept = () => parseRecents(readValueSync(STORED.wikiRecent));

/** The pages last read on this phone in a workspace, by their slugs, newest first ("Continuar lendo"). */
export const lastRead = (orgId: string): string[] => kept()[orgId] ?? [];

/** A page was opened: it is the first of them. */
export const keepRead = (orgId: string, slug: string) =>
  writeValueSync(STORED.wikiRecent, JSON.stringify(withRecent(kept(), orgId, slug)));
