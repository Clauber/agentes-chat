import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, within } from "storybook/test";
import { type FakeState, seedDm, withChatPrefs } from "../../test/fake-api";
import { ADA_ID, ENG_ID, ORG_ID, screen } from "../app";
import { dialogOpen, onPage, press, pressInHead } from "../plays";
import { edited } from "../shell/shell";
import { said } from "./said";

const meta = {
  title: "Web/Chat/Report and block",
  parameters: {
    covers: {
      route: "/org/$orgId/c/$channelId",
      files: [
        "components/moderation/ReportDialog.tsx",
        "components/moderation/BlockDialog.tsx",
        "components/moderation/BlockedHere.tsx",
      ],
    },
  },
} satisfies Meta;
export default meta;

const JOAO = "u-joao";
const ENG = `/org/${ORG_ID}/c/${ENG_ID}`;
const DM = `/org/${ORG_ID}/dm/person/${JOAO}`;

/** A server whose reports somebody reads. */
const moderated = (more: (s: FakeState) => void = () => {}, joao = "João") =>
  edited((s) => {
    if (s.me) s.me.user = { ...s.me.user, aiSharing: true };
    s.authConfig = { ...s.authConfig, feedback: true, cloud: true };
    s.approvals = [];
    for (const m of s.members) if (m.userId === JOAO) m.name = joao;
    seedDm(s, { type: "person", id: JOAO }, { body: "Did you see the numbers I sent?" });
    more(s);
  });

async function openReport(from: string) {
  const row = await onPage(`article[data-message-id="${from}"]`);
  await userEvent.hover(row);
  // A touch screen has no bar to hover: its buttons are there, unseen.
  const more = await within(row).findByRole("button", { name: "More message actions" }, { timeout: 5000 });
  await userEvent.click(more, { pointerEventsCheck: 0 });
  await press("Report", "menuitem");
  return within(await dialogOpen(/^Report /));
}

/** Why, one reason, with where the report goes under them. */
export const Report: StoryObj = {
  ...screen(ENG, {
    state: moderated(),
    play: async () => {
      const dialog = await openReport("m-1");
      await userEvent.click(dialog.getByRole("radio", { name: "Scam or lie" }));
    },
  }),
  tags: ["narrow"],
};

/** Sent: where the answer comes, and the way to block who wrote it. */
export const ReportSent: StoryObj = {
  ...screen(ENG, {
    state: moderated(undefined, "Bartholomew Featherstonehaugh Cavendish"),
    play: async () => {
      const dialog = await openReport("m-1");
      await userEvent.click(dialog.getByRole("radio", { name: "Scam or lie" }));
      await userEvent.click(dialog.getByRole("button", { name: "Send report" }));
      await dialogOpen("Report sent");
    },
  }),
  tags: ["narrow"],
};

/** What blocking a person does, before it is done. */
export const Block: StoryObj = {
  ...screen(DM, {
    state: moderated(undefined, "Bartholomew Featherstonehaugh Cavendish"),
    play: async () => {
      await pressInHead(/^Block /);
      await dialogOpen(/^Block /);
    },
  }),
  tags: ["narrow"],
};

/** The direct conversation with a person I blocked: what was said, and the way back in the field's place. */
export const BlockedDirect: StoryObj = {
  ...screen(DM, {
    state: moderated((s) => {
      s.personBlocks = [JOAO];
    }),
    play: async () => void (await onPage(".agent-owner-note")),
  }),
  tags: ["narrow", "long-text"],
};

const folded = moderated((s) => {
  s.personBlocks = [JOAO];
  s.messages = [
    said("m-b1", { type: "person", id: JOAO }, "Nobody asked you.", 40),
    said("m-b2", { type: "person", id: JOAO }, "The deploy is broken again, and I know who did it.", 39),
    said("m-b3", { type: "person", id: "u-walter" }, "Ada, can you look at the deploy?", 30),
    said("m-b4", { type: "agent", id: ADA_ID }, "On it. The build has been red since 9:40.", 29, {
      meta: {
        replyTo: {
          messageId: "m-b2",
          author: { type: "person", id: JOAO },
          authorName: "João",
          excerpt: "The deploy is broken again",
        },
      },
    }),
  ];
});
const showOne = async () => {
  await onPage('[data-message-id="m-b1"]');
  const line = await onPage('[data-message-id="m-b2"]');
  await userEvent.click(within(line).getByRole("button", { name: "Show" }));
};

/** In a channel: a line for each of their messages, one of them shown, and a quote of it that stays folded. */
export const Folded: StoryObj = {
  ...screen(ENG, { state: folded, play: showOne }),
  tags: ["narrow"],
};

/** The same in the compact look. */
export const FoldedCompact: StoryObj = screen(ENG, {
  state: (s) => withChatPrefs(folded(s), { channelStyle: "compact" }),
  play: showOne,
});
