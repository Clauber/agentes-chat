import { memo, useLayoutEffect, useState } from "react";
import { useUnreadConversations, useWaitingCount } from "@/features/shared/queries";
import { AppTabs } from "@/features/tabs/AppTabs";

/**
 * What the bar shows besides its places: Conversas' unread conversations and what waits on you in Caixa. Threads with
 * something new count on their row in the menu.
 */
interface BarNow {
  chats: number;
  waiting: number;
}

const QUIET: BarNow = { chats: 0, waiting: 0 };

/**
 * Reads what the bar shows, in a leaf of its own that draws nothing. The lists behind it (conversations, runs) refresh
 * at every message and step: each refresh redraws this leaf alone, and the bar only when a count changes. Handed over
 * before the frame is shown, so a mark never comes in a frame late.
 */
const BarSources = memo(function BarSources({ onChange }: { onChange: (now: BarNow) => void }) {
  const chats = useUnreadConversations();
  const waiting = useWaitingCount();
  useLayoutEffect(() => onChange({ chats, waiting }), [onChange, chats, waiting]);
  return null;
});

/**
 * Conversas (the home), Drive (the workspace's files), Agentes and Caixa (`activity`: the inbox, ADR 0218), the same
 * in a team's and a personal workspace (ADR 0159), each a stack with a native header, held by the system's tabs, and
 * the search over all of them. Threads and missions have no place of their own since the Drive took theirs (ADR 0035,
 * addendum of 2026-11-29): the menu under Conversas and You have them. The bar at their foot is ours (`AppTabs`): the
 * search's field over the places.
 */
export default function TabsLayout() {
  const [now, setNow] = useState(QUIET);
  return (
    <>
      <BarSources onChange={setNow} />
      <AppTabs {...now} />
    </>
  );
}
