import type { Widget } from "@agenteschat/client";
import { type CardSource, homeCard } from "./card";
import { type Change, type Choice, type HomeStore, onWidgetError, type Placed } from "./logic";

/** The app's own reads at a place, with its session. */
export interface PlaceReads {
  /** Whose the session is and where they may be; null once it ended. */
  me(): Promise<{
    user: { id: string; deletion?: unknown };
    organizations: { id: string; standing?: { state: string } }[];
  } | null>;
  widget(orgId: string, id: string): Promise<CardSource & Pick<Widget, "id" | "dashboardId" | "draft">>;
}

export interface Reads {
  at(place: string): PlaceReads;
  language: string;
  say(key: string): string;
}

/**
 * Reads again the cards on the Home Screen that nothing on screen reads (`which`; all of them on a system wake, which
 * may come without the app's screens): each place with its own session, checked before any widget is asked for, and
 * written once. False when the phone refused a write.
 */
export async function refreshHomeCards(
  store: HomeStore,
  reads: Reads,
  which: (choice: Choice) => boolean = () => true,
) {
  const byPlace = new Map<string, Placed[]>();
  for (const placed of store.placed()) {
    const { place } = placed.choice;
    if (which(placed.choice)) byPlace.set(place, [...(byPlace.get(place) ?? []), placed]);
  }
  const written = await Promise.all(
    [...byPlace].map(async ([place, asked]) => {
      const changes = await readPlace(reads.at(place), asked, reads);
      return changes.length === 0 || store.settle(asked, changes);
    }),
  );
  return written.every(Boolean);
}

async function readPlace(at: PlaceReads, asked: Placed[], { language, say }: Reads): Promise<Change[]> {
  const all = (action: "signed-out" | "hide"): Change[] => asked.map(({ choice }) => ({ key: choice.key, action }));
  // With no answer, the last reading stays on the card, with its time.
  const me = await at.me().catch(() => undefined);
  if (me === undefined) return [];
  if (me === null) return all("signed-out");
  if (me.user.deletion) return all("hide");
  const open = new Set(me.organizations.filter((o) => o.standing?.state !== "suspended").map((o) => o.id));
  const changes: Change[] = [];
  const readable: Placed[] = [];
  for (const placed of asked) {
    const { key, userId, orgId } = placed.choice;
    if (userId === me.user.id && open.has(orgId)) readable.push(placed);
    else changes.push({ key, action: "hide" });
  }
  // Limit simultaneous reads even if someone has enabled a whole board.
  for (let offset = 0; offset < readable.length; offset += 3) {
    await Promise.all(
      readable.slice(offset, offset + 3).map(async ({ choice, card }) => {
        const { key, orgId, widgetId } = choice;
        try {
          const w = await at.widget(orgId, widgetId);
          // One back from hiding has its agent's looks again once the app opens its workspace.
          const look = card ?? "sky";
          if (w.id !== widgetId || w.draft) changes.push({ key, action: "forget" });
          else changes.push({ key, dashboardId: w.dashboardId, card: homeCard(key, w, look, language, say) });
        } catch (error) {
          const action = onWidgetError(error);
          if (action !== "keep") changes.push({ key, action });
        }
      }),
    );
    if (changes.some((change) => "action" in change && change.action === "signed-out")) return all("signed-out");
  }
  return changes;
}
