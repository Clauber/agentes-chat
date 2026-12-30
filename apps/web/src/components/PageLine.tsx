import type { MessagePage } from "@agenteschat/client/lib/message-pages";
import { Icon } from "@agenteschat/ui";

const MARK = { element: "pointer", selection: "quote", page: "globe" } as const;

/** Over a message sent from the browser extension, the page it is about (ADR 0341): a click opens it in a new tab. */
export function PageLine({ page }: { page: MessagePage }) {
  return (
    <a className="msg-quote lf-about" href={page.url} target="_blank" rel="noopener noreferrer">
      <Icon name={MARK[page.mark]} size={14} />
      <span className="msg-quote__who">{page.what}</span>
      <span className="msg-quote__excerpt">{page.where}</span>
    </a>
  );
}
