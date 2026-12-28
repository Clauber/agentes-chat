import type { LinkPreview, Message } from "@agenteschat/client";
import { ADA_ID, ENG_ID, type FakeState } from "../../test/fake-api";
import { said } from "./said";

const picture = (width: number, height: number, drawn: string) =>
  `data:image/svg+xml;base64,${btoa(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="sans-serif">${drawn}</svg>`,
  )}`;

/** A page's picture with words from side to side, as code hosts draw theirs. */
const REPO = picture(
  1200,
  600,
  `<path fill="#fff" d="M0 0h1200v600H0z"/><path fill="#2f81f7" d="M0 570h1200v30H0z"/><text x="80" y="130" font-size="42" fill="#57606a">acme / trips</text><g font-size="62" font-weight="700" fill="#24292f"><text x="80" y="250">Keep the seats a traveler</text><text x="80" y="345">picked when the dates change</text></g><text x="80" y="480" font-size="38" fill="#57606a">3 comments   12 files   +184 -36</text>`,
);
const SQUARE = picture(
  400,
  400,
  '<path fill="#f5b942" d="M0 0h400v400H0z"/><circle cx="200" cy="200" r="110" fill="#fff"/>',
);
const TALL = picture(
  720,
  1280,
  '<path fill="#6d5ae6" d="M0 0h720v1280H0z"/><circle cx="360" cy="560" r="200" fill="#f4f0ff"/>',
);

const PULL = "https://github.com/acme/trips/pull/42";
const RECIPE = "https://example.com/recipes/orange-cake";
const CLIP = "https://example.org/clips/packing-light";
const PLAIN = "https://example.net/fares";

const card = (url: string, title: string, rest: Partial<LinkPreview> = {}): LinkPreview => ({
  url,
  title,
  description: null,
  siteName: null,
  image: null,
  icon: null,
  ...rest,
});

/** What the pages say: a long title with a wide picture, a square one, a tall one, and a title alone. */
const PAGES: Record<string, LinkPreview> = {
  [PULL]: card(
    PULL,
    "Keep the seats a traveler picked when the dates change by joao-acme · Pull Request #42 · acme/trips",
    {
      description:
        "A traveler who moves the trip by a day keeps the seats already picked. When a seat is taken on the new flight, the page says which one and offers the nearest.",
      siteName: "GitHub",
      image: REPO,
    },
  ),
  [RECIPE]: card(RECIPE, "Orange cake", {
    description: "Three eggs, two oranges and one bowl.",
    siteName: "Example Kitchen",
    image: SQUARE,
  }),
  [CLIP]: card(CLIP, "Packing light for ten days", { image: TALL }),
  [PLAIN]: card(PLAIN, "Fares"),
};

/** What hangs under a message with links: one card, several, a file and reactions, someone else's and mine. */
export function linkCards(state: FakeState) {
  const myId = state.me?.user.id ?? "";
  const me: Message["author"] = { type: "person", id: myId };
  const joao: Message["author"] = { type: "person", id: "u-joao" };
  const ada = state.agents.find((agent) => agent.id === ADA_ID);
  if (ada) ada.audience = { mode: "owner", userIds: [] };
  state.linkPreviews = PAGES;
  state.approvals = [];
  state.messages = [
    ...state.messages.filter((m) => m.channelId !== ENG_ID),
    said("cards-theirs", joao, `The change is up: ${PULL}`, 30),
    said(
      "cards-mine",
      me,
      `Can you look at ${PULL} today? It keeps the seats someone picked when the trip moves by a day, and the page now says which seat was taken and offers the nearest one.`,
      24,
      { meta: { via: { kind: "app", name: "Claude Code", brand: "claude" } } },
    ),
    said("cards-short", me, `Lunch ${RECIPE}`, 18, {
      reactions: [{ reaction: "👍", count: 2, userIds: ["u-joao", myId] }],
    }),
    said("cards-several", me, `For the trip: ${CLIP} ${PLAIN} ${RECIPE}`, 12),
    said("cards-asked", me, "@ada can you check the fares?", 6, { mentionedAgentIds: [ADA_ID] }),
  ];
  return state;
}
