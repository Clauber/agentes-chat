import { createDraftFiles } from "@agenteschat/client/lib/draft-files";
import { File, Paths } from "expo-file-system";
import { drafts } from "@/lib/drafts";
import { placeKey } from "@/lib/server";
import { LOCAL_FILES, localFilesOf } from "../files/local-files";
import type { PendingFile } from "./AttachmentStrip";
import { isLibraryUri } from "./attach/photo-file";

/** The files waiting over each conversation's field, live, for as long as the app runs. */
export const boxes = createDraftFiles<PendingFile>();

const keyOf = (draftKey: string) => `files:${draftKey}`;

/**
 * What waits over a conversation's field, written down beside its words (`drafts`: its age, its place and its person).
 * They are the phone's own copies: nothing is in the Drive before the message goes. `place`: where that field is. An
 * upload can end after a change of account, and its files are never written among the other person's drafts.
 */
export function keepFiles(place: string, draftKey: string, files: readonly PendingFile[]): void {
  if (place !== placeKey()) return;
  drafts.set(keyOf(draftKey), files.length > 0 ? JSON.stringify(files.map(({ state: _, ...file }) => file)) : "");
}

/** The files a conversation's field was left with when the app closed, without the ones the phone no longer has. */
export function keptFiles(draftKey: string): PendingFile[] {
  const saved = drafts.get(keyOf(draftKey));
  if (!saved) return [];
  return localFilesOf({ [LOCAL_FILES]: JSON.parse(saved) }).flatMap((file, i) => {
    const uri = addressNow(file.uri);
    return uri ? [{ ...file, uri, id: `${i}-${uri}`, state: "waiting" as const }] : [];
  });
}

const CACHES = "/Library/Caches/";

/** Where a kept file is today: an iPhone moves the app's folder on updates. Null: the phone cleaned it up. */
function addressNow(uri: string): string | null {
  if (isLibraryUri(uri) || new File(uri).exists) return uri;
  const [, inCaches] = uri.split(CACHES);
  if (!inCaches) return null;
  const moved = `${Paths.cache.uri.replace(/\/$/, "")}/${inCaches}`;
  return new File(moved).exists ? moved : null;
}
