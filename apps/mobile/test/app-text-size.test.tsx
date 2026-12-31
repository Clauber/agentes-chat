import { beforeEach, expect, mock, test } from "bun:test";
import type { Proposal, TeamPlan } from "@agenteschat/client";
import { PRIVATE_AUDIENCE } from "@agenteschat/client/lib/audience";
import { Children, createElement, type ReactNode } from "react";
import { createFakeApi } from "../../web/test/fake-api";
import { styleOf } from "./native";
import { ADA_ID, controls, on, seedState, settle, show } from "./render";

type Native = { [prop: string]: unknown; children?: ReactNode };
const native = await import("react-native");
/** What the system was asked to draw: each text's words, size, line and cap; each control's name and reach. */
let texts: Record<string, unknown> = {};
let reach: Record<string, unknown> = {};
const RNText = native.Text;
const Pressable = native.Pressable;
mock.module("react-native", () => ({
  ...native,
  Text: (props: Native) => {
    const { fontSize, lineHeight } = native.StyleSheet.flatten(props.style as object) as Record<string, unknown>;
    const said = Children.toArray(props.children as ReactNode).filter((part) => typeof part === "string");
    if (said.length > 0) texts[said.join("")] = [fontSize, lineHeight, props.maxFontSizeMultiplier];
    return createElement(RNText, props);
  },
  Pressable: (props: Native) => {
    if (props.accessibilityLabel) reach[props.accessibilityLabel as string] = props.hitSlop;
    return createElement(Pressable, props as object);
  },
}));
const nothing = () => null;
let server: unknown;
mock.module("../src/lib/api", () => ({ createApi: () => server, refreshCookieOnRefusal: () => nothing }));
mock.module("../src/features/home-widgets/HomeWidgetWork", () => ({ HomeWidgetWork: nothing }));
const { AppProviders } = await import("../src/providers/AppProviders");
const { Button, GroupedRow, HoldButton, LineIcon } = await import("../src/ui");
const { Text } = await import("../src/ui/Text");
const { TextScaleProvider } = await import("../src/ui/text-scale");
const { NewAudienceLine } = await import("../src/features/agents/NewAudience");
const { ChangeInChat } = await import("../src/features/agents/InstructionProposalCard");
const { TeamMapSheet, TeamRows } = await import("../src/features/right-hand/TeamCard");

beforeEach(() => {
  texts = {};
  reach = {};
});

test("the person's text size grows a text and its line, never one that set its own size; a cap bounds it and the system's together", async () => {
  const lines = (
    <>
      <Text>words</Text>
      <Text style={{ fontSize: 30 }}>drawn mark</Text>
      <Text maxFontSizeMultiplier={1}>fixed</Text>
      <Text maxFontSizeMultiplier={1.4}>capped</Text>
      <Text maxFontSizeMultiplier={1.1}>capped below the step</Text>
    </>
  );
  await show(<TextScaleProvider size="xl">{lines}</TextScaleProvider>);
  expect(texts).toEqual({
    words: [21, 27, undefined],
    "drawn mark": [30, 22, undefined],
    fixed: [17, 22, 1],
    capped: [21, 27, 1.4 / (21 / 17)],
    "capped below the step": [19, 25, 1],
  });
  await show(<TextScaleProvider size="xs">{lines}</TextScaleProvider>);
  expect(texts).toMatchObject({ words: [13, 17, undefined], fixed: [17, 22, 1] });
});

test("the whole app is drawn in the text size the person chose", async () => {
  const state = seedState();
  if (state.me) for (const org of state.me.organizations) org.chatPrefs = { ...org.chatPrefs, textSize: "xl" };
  server = createFakeApi(state, { seed: true });
  await show(
    <AppProviders>
      <Text>words</Text>
    </AppProviders>,
    { state },
  );
  await settle(8);
  expect(texts).toEqual({ words: [21, 27, undefined] });
});

test("an icon before a conversation's words stays on their first line, whose size already carries the step", async () => {
  const heights = async (size: "xs" | "md" | "xl", text: { fontSize: number; lineHeight: number }) => {
    await show(
      <TextScaleProvider size={size}>
        <LineIcon variant="small" text={text} grown size={14}>
          <Text>mark</Text>
        </LineIcon>
      </TextScaleProvider>,
    );
    return styleOf(on().getByText("mark").parentElement as Element).height;
  };
  expect(await heights("md", { fontSize: 17, lineHeight: 26 })).toBe(26);
  expect(await heights("xl", { fontSize: 21, lineHeight: 32 })).toBe(32);
  expect(await heights("xs", { fontSize: 13, lineHeight: 20 })).toBe(20);
});

test("a small button's touch target is a finger's 44 points, held or pressed", async () => {
  await show(
    <>
      <Button label="Small" variant="primary" size="sm" onPress={() => {}} />
      <HoldButton label="Held" size="sm" onConfirm={() => {}} />
    </>,
  );
  expect(controls()).toEqual(["Small", "Held"]);
  expect(reach).toEqual({ Small: { top: 5, bottom: 5 }, Held: { top: 5, bottom: 5 } });
});

test("a line joined by dots is drawn to break after one, never before; what can be selected is drawn as written", async () => {
  await show(
    <>
      <Text>Ada · Due tomorrow</Text>
      <Text>
        {"Ada"} · {"3 files"}
      </Text>
      <Text selectable>copied · as is</Text>
      <GroupedRow label="Step 1" sub="Ada · Due tomorrow · 3 files" />
    </>,
  );
  expect(Object.keys(texts)).toEqual([
    "Ada\u00a0· Due tomorrow",
    "Ada\u00a0· 3 files",
    "copied · as is",
    "Step 1",
    "Ada\u00a0· Due tomorrow\u00a0· 3 files",
  ]);
});

test("the dot after a card's bold words stays with them: a team's plan, who can talk, a change's rows", async () => {
  const plan: TeamPlan = {
    lead: "",
    agents: [
      {
        name: "Iara",
        handle: "iara",
        role: "Support",
        line: "Answers customers.",
        instructions: "",
        appearance: null,
        channel: "eng",
        routines: [
          {
            name: "Weekly numbers",
            prompt: "",
            schedule: "every Monday at 9",
            rule: null,
            cron: "0 9 * * 1",
            timezone: "UTC",
            description: "",
            report: "always",
            access: "read",
          },
        ],
        firstTask: "",
      },
    ],
    newChannels: [],
    skills: [{ name: "refunds", title: "Refunds", description: "When to give one", body: "", agents: ["iara"] }],
    weekly: null,
    approvals: "Refunds over 100",
    invite: [],
  };
  const change = (over: Partial<Proposal>): Proposal => ({
    id: "p1",
    agentId: ADA_ID,
    proposedByAgentId: ADA_ID,
    target: { type: "agent_settings", agentId: ADA_ID },
    settings: [{ field: "budget", from: 10_000_000_000, to: 20_000_000_000 }],
    undoActionId: null,
    title: "",
    why: "",
    evidence: [],
    before: "",
    after: "",
    status: "accepted",
    stale: false,
    canDecide: true,
    decider: { type: "admins" },
    createdAt: new Date().toISOString(),
    decidedBy: null,
    decidedByAgent: null,
    review: null,
    reviewed: false,
    undoable: false,
    undoneBy: null,
    undoneAt: null,
    decidedAt: null,
    ...over,
  });
  await show(
    <>
      <TeamRows plan={plan} reviewer="Lodi" />
      <TeamMapSheet plan={plan} open onClose={nothing} />
      <NewAudienceLine value={PRIVATE_AUDIENCE} onChange={nothing} />
      <ChangeInChat rows={[change({}), change({ id: "p2", status: "refused" })]} />
    </>,
  );
  expect(Object.keys(texts).filter((said) => said.includes("·"))).toEqual([
    "\u00a0· Iara, #eng: Weekly numbers",
    "\u00a0· When to give one",
    "\u00a0· ",
    "\u00a0· Refunds over 100",
    "\u00a0· Only you, for now",
  ]);
});
