import { afterEach, beforeEach, expect, setSystemTime, test } from "bun:test";
import type { ApiClient, CalendarEvent, CalendarRange } from "@agenteschat/client";
import { toYmd } from "@agenteschat/client/lib/format";
import { LODI_ID, withRightHand } from "../../../web/test/fake-api";
import { fakeVoiceCalls } from "../../../web/test/fakes/calls";
import { pressBack } from "../native";
import {
  ADA_ID,
  asked,
  controls,
  show as draw,
  ENG_ID,
  type FakeState,
  meWithRole,
  ORG_ID,
  phone,
  press,
  seedState,
  settle,
  type,
  words,
} from "../render";

/** The fake server with its calls under the phone's own names (`phoneCallsShape`), once what they ask has arrived. */
const show: typeof draw = async (ui, options = {}) => {
  const server = (api: ApiClient) => {
    api.calls = Object.assign(api.calls, { addAgent: api.calls.inviteAgent });
    options.server?.(api);
  };
  const drawn = await draw(ui, { ...options, server });
  await settle();
  return drawn;
};

const { CalendarPlace } = await import("../../src/features/calendar/CalendarPlace");
const { EventTray } = await import("../../src/features/calendar/EventTray");
const { EventForm, NewEventRoute } = await import("../../src/features/calendar/EventForm");
const { OfferCard } = await import("../../src/features/ai/OfferCard");

const MEET = "https://meet.google.com/abc-defg-hij";
const MIN = 60_000;
const ago = (minutes: number) => new Date(Date.now() - minutes * MIN).toISOString();
const walter = { type: "person", id: "u-walter" } as const;
const joao = { type: "person", id: "u-joao" } as const;
const lodi = { type: "agent", id: LODI_ID } as const;

/** On now, for 45 minutes, unless told otherwise. */
const event = (over: Partial<CalendarEvent>): CalendarEvent => ({
  id: "ev",
  title: "Launch review",
  description: "",
  start: ago(10),
  end: ago(-35),
  allDay: false,
  timezone: "UTC",
  recurrence: "none",
  participants: [walter],
  rsvp: [],
  channelId: null,
  issueId: null,
  createdBy: walter,
  ...over,
});

const calendarIs =
  (events: CalendarEvent[], more: Partial<CalendarRange> = {}) =>
  (api: ApiClient) => {
    api.calendar = {
      ...api.calendar,
      range: async () => ({ events, routines: [], deadlines: [], proposals: [], ...more }),
    };
  };
const withCalls = (state = seedState(), calls: Parameters<typeof fakeVoiceCalls>[0] = {}) => {
  state.voiceCalls = fakeVoiceCalls(calls);
  return state;
};
const inCall = { channelId: ENG_ID, call: true };
const agenda = (options: Parameters<typeof show>[1] = {}) => show(<CalendarPlace first="agenda" />, options);
/** What a thing of the calendar says of itself, found by its title. An hour's space before PM is a narrow one. */
const said = (title: string) =>
  controls()
    .map((name) => name.replace(/\s/g, " "))
    .find((name) => name.includes(title)) ?? null;
const eventPage = (state: FakeState, ev: CalendarEvent) =>
  show(<EventTray />, { state, server: calendarIs([ev]), params: { key: ev.id } });

/** Both people in the channel's call, as the live calls have it. */
const bothIn = (state: FakeState) => {
  state.voiceCalls?.live.push({
    id: "call-1",
    channelId: ENG_ID,
    kind: "channel",
    state: "live",
    startedAt: ago(5),
    endedAt: null,
    endReason: null,
    participants: [
      ...[walter, joao].map(({ id }) => ({ kind: "person", id, state: "in" })),
      { kind: "agent", id: ADA_ID, state: "joining" },
    ],
  } as never);
  return state;
};

// A Wednesday's noon: "in an hour" is still that day whenever these run.
beforeEach(() => void setSystemTime(new Date(2026, 10, 18, 12)));
afterEach(() => void setSystemTime());

test("a day on its hours: a call on now says who is in it and has its Join, a task due stands over them", async () => {
  const state = bothIn(withCalls());
  const due = { issueId: "i", number: 7, title: "Pricing page", date: toYmd(new Date()) };
  await agenda({ state, server: calendarIs([event(inCall)], { deadlines: [due] }) });
  expect(said("Launch review")).toEndWith("Launch review, Call in #eng, 2 in the call");
  await press("Task due, Pricing page");
  expect(phone.opened).toEqual(["/issues/7"]);
  await press("Join");
  expect(asked(state, "calls.start").map(([channel]) => channel)).toEqual([ENG_ID]);
});

test("an outside meeting on now opens its own address; one that is over has no Join", async () => {
  await agenda({ server: calendarIs([event({ location: MEET })]) });
  expect(said("Launch review")).toEndWith("Launch review, Google Meet");
  await press("Join");
  expect(phone.links).toEqual([MEET]);
  await agenda({ server: calendarIs([event({ location: MEET, start: ago(20), end: ago(5) })]) });
  expect(said("Launch review")).not.toBeNull();
  expect(controls()).not.toContain("Join");
});

test("Lodi in an outside meeting sent from the event's channel: nobody is in its call, and no Join into that meeting", async () => {
  const state = bothIn(withCalls());
  Object.assign(state.voiceCalls?.live[0] ?? {}, { meetingId: "m1" });
  await agenda({ state, server: calendarIs([event(inCall)]) });
  expect(said("Launch review")).toEndWith("Launch review, Call in #eng");
  expect(controls()).not.toContain("Join");
  await eventPage(state, event(inCall));
  expect(controls()).not.toContain("Join");
});

test("a server from before calls in the calendar, or with none: the event shows, nothing to join", async () => {
  await agenda({ state: withCalls(), server: calendarIs([event({ channelId: ENG_ID })]) });
  expect(said("Launch review")).not.toBeNull();
  expect(controls()).not.toContain("Join");
  await agenda({ server: calendarIs([event(inCall)]) });
  expect(said("Launch review")).toEndWith("Launch review, Call in #eng");
  expect(controls()).not.toContain("Join");
  // Held in a channel this person can't see: a call, unnamed.
  await agenda({ state: withCalls(), server: calendarIs([event({ call: true })]) });
  expect(said("Launch review")).toEndWith("Launch review, Call");
  expect(controls()).not.toContain("Join");
});

test("another day is a touch on the week away, or on the month its name unfolds, and Today comes back", async () => {
  const day = (d: number) => new Date(2026, 10, d, 15).toISOString();
  await agenda({
    server: calendarIs([
      event({ id: "a", title: "Stand-up", start: day(20), end: day(20) }),
      event({ id: "b", title: "Retro", start: day(30), end: day(30) }),
    ]),
  });
  // Nothing this day: what comes next, and the way there.
  expect(controls()).not.toContain("Today");
  await press(/^Nothing planned ?Next: Stand-up, Fri, Nov 20, 3\sPM$/);
  expect(said("Stand-up, 3 to")).not.toBeNull();
  await press(/^Today$/);
  expect(said("Stand-up, 3 to")).toBeNull();
  await press("November");
  expect(controls()).toContain("Friday, November 6");
  await press("Monday, November 30, Event");
  expect(said("Retro, 3 to")).not.toBeNull();
  // The month went back into that day's week.
  expect(controls()).not.toContain("Friday, November 6");
  expect(controls()).toContain("Sunday, November 29");
});

test("Android's way back folds the month first", async () => {
  await agenda({});
  await press("November");
  expect(controls()).toContain("Friday, November 6");
  expect(pressBack()).toBe(true);
  await settle();
  expect(controls()).not.toContain("Friday, November 6");
});

test("a time an agent proposes says who with, and is answered among the hours", async () => {
  const proposal = {
    id: "p1",
    agentId: ADA_ID,
    title: "Kickoff",
    start: ago(-60),
    end: ago(-105),
    participants: [walter, joao, { type: "agent" as const, id: ADA_ID }],
    note: null,
    status: "pending" as const,
    location: null,
    meeting: "teams" as const,
  };
  const answers: string[] = [];
  await agenda({
    server: (api) => {
      calendarIs([], { proposals: [proposal] })(api);
      api.calendar.confirmProposal = async (_org, id) => {
        answers.push(id);
        return event({ id: "new", title: proposal.title });
      };
    },
  });
  expect(words()).toContain("KickoffAda suggests this time, with João and Ada");
  expect(controls()).toContain("Another time, Kickoff");
  await press("Confirm, Kickoff");
  expect(answers).toEqual(["p1"]);
});

test("its two halves each keep what they show, and a link to a day opens the calendar on it", async () => {
  await agenda({ params: { day: "2026-11-20" } });
  expect(said("Friday, November 20")).not.toBeNull();
  expect(controls()).toContain("Today");
  await press("Routines");
  expect(said("Friday, November 20")).toBeNull();
  expect(controls()).toContain("New routine");
  await press("Schedule");
  await press("New event");
  expect(phone.opened).toEqual(["/calendar/new?day=2026-11-20"]);
});

test("words for the right hand say the day in sight, unless it is today or it was taken off", async () => {
  /** What reaches them of words written with this day in sight. */
  const sent = async (day: string, body: string, before?: () => Promise<unknown>) => {
    const { state } = await agenda({ state: withRightHand(seedState()), params: { day } });
    await press("Ask Lodi to book something");
    await type("Ask Lodi to book something", body);
    await before?.();
    await press("Send");
    await settle(4);
    return asked(state, "chat.post").map((call) => (call.at(-1) as { body: string }).body);
  };
  expect(await sent("2026-11-20", "Lunch at noon")).toEqual(["Friday, November 20: Lunch at noon"]);
  expect(await sent("2026-11-20", "Lunch, any day", () => press("Remove Friday, November 20"))).toEqual([
    "Lunch, any day",
  ]);
  expect(await sent("2026-11-18", "Coffee at four")).toEqual(["Coffee at four"]);
});

test("an hour that was held starts the event it makes", async () => {
  await show(<NewEventRoute />, { params: { day: "2026-11-20", at: "14:30" } });
  expect(words()).toContain("Fri, Nov 202:30 PM");
  expect(words()).toContain("Fri, Nov 203:00 PM");
});

test("an agent's proposal in the chat says where it is held: the service, or the channel of its call", async () => {
  const proposal = {
    id: "p1",
    agentId: ADA_ID,
    title: "Kickoff",
    start: ago(-60),
    end: ago(-105),
    participants: [joao],
    note: null,
    status: "pending" as const,
    requesterUserId: walter.id,
  };
  const card = (held: object) => {
    const calendarProposal = { ...proposal, ...held };
    const message = {
      id: "m1",
      channelId: ENG_ID,
      body: "",
      author: { type: "agent", id: ADA_ID },
      meta: { calendarProposal },
    };
    return show(<OfferCard message={message as never} />);
  };
  await card({ location: null, meeting: "meet" });
  expect(words()).toContain("Google Meet");
  await card({ callChannelId: ENG_ID });
  expect(words()).toContain("Call in #eng");
  // From an older server, or with no place: nothing about where.
  await card({});
  expect(words()).toContain("Kickoff");
  expect(words()).not.toContain("Event");
});

test("an event's tray: when, where with who is in, Join, and Edit and Delete behind its menu", async () => {
  const state = bothIn(withCalls());
  const ev = event({ ...inCall, participants: [walter, joao, { type: "agent", id: ADA_ID }] });
  await eventPage(state, ev);
  expect(words()).toContain("Today, now");
  expect(words()).toContain("You and João are in");
  expect(words()).toContain("You, João, and Ada");
  await press("Join");
  expect(asked(state, "calls.start").map(([channel]) => channel)).toEqual([ENG_ID]);
  // Nobody left in it, whatever the calendar said when it was read.
  await eventPage(withCalls(), { ...ev, inCall: [walter] });
  expect(words()).not.toContain("in the call");
  await press("More options");
  expect(controls()).toEqual(expect.arrayContaining(["Edit", "Delete"]));
});

test("Lodi joins: a switch on a meeting's page that sends the whole guest list, with or without it", async () => {
  const state = withCalls(withRightHand(seedState()), { meetings: {} });
  await eventPage(state, event({ location: MEET, participants: [walter, joao] }));
  await press("Lodi joins");
  expect(asked(state, "calendar.update")).toEqual([["ev", { participants: [walter, joao, lodi] }, undefined]]);

  const on = withCalls(withRightHand(seedState()), { meetings: {} });
  await eventPage(on, event({ location: MEET, participants: [walter, lodi], joinError: "meeting.workspace_full" }));
  expect(words()).toContain("Lodi");
  await press("Lodi joins");
  expect(asked(on, "calendar.update")).toEqual([["ev", { participants: [walter] }, undefined]]);

  // A recurring one asks which occurrences first.
  const weekly = withCalls(withRightHand(seedState()), { meetings: {} });
  const rule = { freq: "weekly", interval: 1, start: toYmd(new Date()), times: ["10:00"], timezone: "UTC" };
  await eventPage(weekly, event({ location: MEET, recurrence: "weekly", rule: rule as never }));
  await press("Lodi joins");
  expect(asked(weekly, "calendar.update")).toEqual([]);
  await press("This event");
  expect(asked(weekly, "calendar.update")[0]?.[2]).toMatchObject({ scope: "this" });

  // No meetings on this server, or an event with no meeting: no switch.
  await eventPage(withCalls(withRightHand(seedState())), event({ location: MEET }));
  expect(controls()).not.toContain("Lodi joins");
  await eventPage(withCalls(withRightHand(seedState()), { meetings: {} }), event({ location: "Room 2" }));
  expect(controls()).not.toContain("Lodi joins");
});

const invited = (over: Partial<CalendarEvent> = {}) =>
  event({
    location: MEET,
    createdBy: joao,
    participants: [joao, walter],
    rsvp: [{ ...walter, status: "needs_action" }],
    ...over,
  });

test("a guest reads the meeting and answers; the switch and the menu are who edits it's", async () => {
  const state = withCalls(withRightHand(seedState()), { meetings: {} });
  meWithRole(state, []);
  await eventPage(state, invited());
  expect(words()).toContain("Organized by João");
  // It is on: the way in, or a no.
  expect(controls()).toEqual(expect.arrayContaining(["Join", "Not going"]));
  expect(controls()).not.toContain("Lodi joins");
  expect(controls()).not.toContain("More options");
  // An hour before, the answer is what is left to give.
  await eventPage(state, invited({ start: ago(-60), end: ago(-90) }));
  expect(controls()).not.toContain("Join");
  await press("Going");
  expect(asked(state, "calendar.respond")).toEqual([[ORG_ID, "ev", "accepted"]]);
  // It asked one thing, and goes once it is answered.
  expect(phone.back).toBe(1);
});

test("an answer already given is changed in its own row, and who goes says each one's", async () => {
  const events = [invited({ rsvp: [{ ...walter, status: "accepted" }] })];
  const server = (api: ApiClient) => {
    calendarIs(events)(api);
    api.calendar.respond = async (_org, _id, status) => {
      events[0] = invited({ rsvp: [{ ...walter, status }] });
      return events[0];
    };
  };
  await show(<EventTray />, { server, params: { key: "ev" } });
  await press(/^Are you going\?/);
  await press("Not going");
  expect(said("Are you going?")).toBe("Are you going?, Not going");
  expect(phone.back).toBe(0);
  await press(/^You and João|^You, João/);
  expect(words()).toContain("Participants");
  expect(words()).toContain("Younot going");
});

test("my own event asks me nothing; one that is over has nothing to join or send", async () => {
  const state = withCalls(withRightHand(seedState()), { meetings: {} });
  const rsvp = [{ ...walter, status: "accepted" as const }];
  await eventPage(state, event({ location: MEET, rsvp }));
  expect(controls()).toContain("Join");
  expect(controls()).not.toContain("Not going");
  await eventPage(state, event({ location: MEET, rsvp, start: ago(120), end: ago(75) }));
  expect(controls()).not.toContain("Join");
  expect(controls()).not.toContain("Lodi joins");
});

test("the largest text size: a call on now keeps its words and its Join", async () => {
  await agenda({ state: withCalls(), server: calendarIs([event(inCall)]), fontScale: 3 });
  expect(said("Launch review")).not.toBeNull();
  expect(controls()).toContain("Join");
});

const create = (state: FakeState) => show(<EventForm event={null} day={new Date()} />, { state });

test("create with a pasted link: Lodi joins appears, off, and turned on goes with the guests", async () => {
  const state = withCalls(withRightHand(seedState()), { meetings: {} });
  await create(state);
  await type("Title", "Kickoff");
  expect(controls()).not.toContain("Lodi joins");
  await type("Location or link", MEET);
  await settle();
  await press("Lodi joins");
  await press("Create");
  expect(asked(state, "calendar.create")).toEqual([
    [expect.objectContaining({ title: "Kickoff", location: MEET, participants: [walter, lodi] })],
  ]);
  expect(asked(state, "calendar.create")[0]?.[0]).not.toHaveProperty("call");
});

test("create a call in a channel, only where there are calls", async () => {
  const state = withCalls();
  await create(state);
  await type("Title", "Daily");
  await press("Call in a channel");
  await press(/^eng/);
  expect(words()).toContain("Call in #eng");
  await press("Create");
  expect(asked(state, "calendar.create")).toEqual([[expect.objectContaining({ channelId: ENG_ID, call: true })]]);

  await create(seedState());
  expect(controls()).not.toContain("Call in a channel");
});

test("what the first look leaves out is one press away, open when the event uses it", async () => {
  await create(seedState());
  expect(controls()).not.toContain("All day");
  await press("More options");
  expect(controls()).toEqual(expect.arrayContaining(["All day"]));
  await show(<EventForm event={event({ description: "Agenda" })} day={new Date()} />, {});
  expect(controls()).toEqual(expect.arrayContaining(["All day"]));
});

test("routines stand by when each runs next: the name, when it repeats and what is next, no search for a few", async () => {
  await show(<CalendarPlace first="routines" />, {
    server: (api) => {
      const { list } = api.routines;
      api.routines = {
        ...api.routines,
        list: async (org: string) =>
          (await list(org)).slice(0, 1).map((r) => ({
            ...r,
            agentId: ADA_ID,
            name: "Morning digest",
            state: "active",
            active: true,
            nextRunAt: ago(-10.5),
            trigger: {
              type: "schedule",
              phrase: null,
              cron: "*/15 * * * *",
              timezone: "UTC",
              description: "",
            } as never,
          })),
      };
    },
  });
  expect(words()).toContain("1 active routine");
  expect(words()).toContain("Today");
  expect(words()).toContain("Morning digest");
  expect(words()).toContain("In 10 min");
  expect(words()).toContain("15 minutes");
  expect(controls()).not.toContain("Search routines");
  expect(controls().filter((name) => name.includes("Morning digest"))).toHaveLength(1);
});
