import { router } from "@/ui/navigation";
import { openFile } from "../files/open";
import { chatHref } from "../links/logic";
import type { DidLine } from "./logic";

/** Opens what a line of "What it did for you" is about: its task, its conversation, its file or the request. */
export function openDid(href: DidLine["href"]) {
  if (!href) return;
  if (href.kind === "issue") router.push(`/issues/${href.number}`);
  else if (href.kind === "chat") router.push(chatHref(href.channelId, href.threadId));
  else if (href.kind === "file") openFile({ id: href.id });
  else router.push(`/approval/${href.id}`);
}
