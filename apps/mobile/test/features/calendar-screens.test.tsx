import { afterEach, beforeEach, expect, setSystemTime, test } from "bun:test";
import {
  type ApiClient,
  ApiError,
  type CalendarEvent,
  type CalendarRange,
  type ExternalCalendar,
  type ExternalEvent,
  type Routine,
  type RoutineRun,
} from "@agenteschat/client";
import { toYmd } from "@agenteschat/client/lib/format";
import { useState } from "react";
import { LODI_ID, withRightHand } from "../../../web/test/fake-api";
import { fakeVoiceCalls } from "../../../web/test/fakes/calls";
import { goTo, pressBack } from "../native";
import {
  ADA_ID,
  asked,
  controls,
  show as draw,
  ENG_ID,
  type FakeState,
  field,
  meWithRole,
  ORG_ID,
  phone,
  press,
  seedState,
  settle,
  tell,
  toPress,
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
const { EventForm } = await import("../../src/features/calendar/EventForm");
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
  expect(controls()).toContain("Nov 20, Start date");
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

test("a finger that stays on an empty hour begins the event of that hour", async () => {
  const start = new Date(2026, 10, 20, 9).toISOString();
  const end = new Date(2026, 10, 20, 10).toISOString();
  await agenda({ params: { day: "2026-11-20" }, server: calendarIs([event({ start, end })]) });
  const there = toPress(/^Launch review/);
  const hours = [...document.querySelectorAll("[aria-hidden=true]")].find((el) =>
    el.nextElementSibling?.contains(there),
  );
  // The stand-in's finger is at the top of what it touches: midnight.
  await press(hours as HTMLElement, { hold: 600 });
  expect(controls()).toEqual(expect.arrayContaining(["Nov 20, Start date", "12:00 AM, Start"]));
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

const own = (): ExternalEvent => ({
  id: "g1",
  title: "Call with a supplier",
  start: ago(5),
  end: ago(-40),
  allDay: false,
  startDate: null,
  endDate: null,
  location: "Room 2",
  meetUrl: MEET,
  url: "https://calendar.google.com/event?eid=g1",
});
/** The person's own Google Calendar, from a server that reads 63 days of it at most. */
const googleIs = (external: ExternalCalendar) => (api: ApiClient) => {
  calendarIs([])(api);
  api.calendar.external = async (_org, from, to) => {
    if (Date.parse(to) - Date.parse(from) > 63 * 24 * 60 * MIN) throw new Error("The range is too long");
    return external;
  };
};

test("my own Google Calendar: an event among the day's, and its tray with the way in, the room and Google's page", async () => {
  const server = googleIs({ events: [own()], reconnectId: null });
  await agenda({ server });
  await press(/Call with a supplier/);
  expect(phone.opened).toHaveLength(1);
  const params = Object.fromEntries(new URL(String(phone.opened[0]), "https://example.com").searchParams);
  expect(params.key).toBe("google-g1");
  await show(<EventTray />, { server, params });
  expect(words()).toContain("Call with a supplier");
  expect(words()).toContain("Google Meet");
  expect(words()).toContain("Room 2");
  await press("Join");
  expect(phone.links).toEqual([MEET]);
  await press("Open in Google Calendar");
  expect(phone.links.at(-1)).toBe("https://calendar.google.com/event?eid=g1");
});

test("my Google Calendar's sign-in stopped working: today has the way to its connection, another day doesn't", async () => {
  await agenda({ server: googleIs({ events: [], reconnectId: "conn-1" }) });
  await press("Reconnect Google Calendar");
  expect(phone.opened).toEqual(["/connectors/conn-1"]);
  await press("Friday, November 20");
  expect(controls()).not.toContain("Reconnect Google Calendar");
});

test("a reminder that hasn't come yet opens with all its words, their link, and the conversation it is posted in", async () => {
  const message = `Compare the two reports.\n\nThe template is at https://example.com/reports\n\n${"One more line of notes. ".repeat(12)}The end.`;
  const reminder = {
    id: "r1",
    message,
    at: ago(-60),
    forUserId: "u-walter",
    channelId: ENG_ID,
    threadId: null,
    agentId: ADA_ID,
    createdBy: "u-joao",
    canCancel: true,
  };
  const server = calendarIs([], { reminders: [reminder] } as never);
  await agenda({ server });
  await press(/Compare the two reports/);
  const params = Object.fromEntries(new URL(String(phone.opened[0]), "https://example.com").searchParams);
  await show(<EventTray />, { server, params });
  expect(words()).toContain("The end.");
  expect(words()).toContain("Today, 1 PM");
  expect(words()).toContain("Ada");
  expect(words()).toContain("Set by João");
  await press("Posts in #eng");
  expect(phone.opened.at(-1)).toContain(ENG_ID);
});

test("my Google Calendar signed in to again on the screen over the calendar: back on it, its events are there", async () => {
  let external: ExternalCalendar = { events: [], reconnectId: "conn-1" };
  await agenda({
    server: (api) => {
      calendarIs([])(api);
      api.calendar.external = async () => external;
    },
  });
  expect(controls()).toContain("Reconnect Google Calendar");
  await tell(() => goTo({ focused: false }));
  external = { events: [own()], reconnectId: null };
  await tell(() => goTo({ focused: true }));
  expect(controls()).not.toContain("Reconnect Google Calendar");
  expect(said("Call with a supplier")).not.toBeNull();
});

/** The tray, until `trayGoes`: a phone's leaves a moment after it is told to. */
let trayGoes = () => {};
function LeavingTray() {
  const [up, setUp] = useState(true);
  trayGoes = () => setUp(false);
  return up ? <EventTray /> : null;
}

test("an event's Delete that the server refuses once the tray left is said over the day", async () => {
  let refuse = (_why: Error) => {};
  const server = (api: ApiClient) => {
    calendarIs([event({})])(api);
    api.calendar.remove = () => new Promise((_, no) => (refuse = no));
  };
  await show(<LeavingTray />, { server, params: { key: "ev" } });
  await press("More options");
  await press("Delete");
  await press("Delete");
  await tell(trayGoes);
  await tell(() => refuse(new Error("offline")));
  expect(words()).toContain("Something went wrong");
});

test("a reminder is cancelled from its tray, asked first; a refusal is said after the tray left; not by who may not", async () => {
  const reminder = {
    id: "r1",
    message: "Send the report",
    at: ago(-60),
    forUserId: "u-walter",
    channelId: ENG_ID,
    threadId: null,
    agentId: ADA_ID,
    createdBy: "u-walter",
    canCancel: true,
  };
  const cancelled: string[] = [];
  let answer = { refuse: (_why: Error) => {} };
  const server = (mine: boolean) => (api: ApiClient) => {
    calendarIs([], { reminders: [{ ...reminder, canCancel: mine }] } as never)(api);
    api.reminders = {
      ...api.reminders,
      cancel: (_org: string, id: string) => {
        cancelled.push(id);
        return new Promise((_, refuse) => (answer = { refuse }));
      },
    } as never;
  };
  await show(<LeavingTray />, { server: server(true), params: { key: "reminder-r1" } });
  await press("More options");
  await press("Cancel reminder");
  expect(words()).not.toContain("Reminder cancelled");
  expect(cancelled).toEqual([]);
  await press("Cancel reminder");
  expect(cancelled).toEqual(["r1"]);
  // Off the calendar at once: the tray goes with its words still in it.
  expect(phone.back).toBe(1);
  expect(words()).toContain("Send the report");
  await tell(trayGoes);
  await tell(() => answer.refuse(new Error("offline")));
  expect(words()).toContain("Something went wrong");

  await show(<EventTray />, { server: server(false), params: { key: "reminder-r1" } });
  expect(words()).toContain("Send the report");
  expect(controls()).not.toContain("More options");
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

test("who goes is picked from the people and the agents at once, whoever makes the event left out", async () => {
  const state = seedState();
  await create(state);
  await type("Title", "Daily");
  await press("Add a person or agent");
  expect(controls().filter((name) => name.startsWith("Walter"))).toEqual([]);
  await press(/^João/);
  await press(/^Ada/);
  await press("Close");
  expect(words()).toMatch(/João.*Ada/s);
  await press("Create");
  const ada = { type: "agent", id: ADA_ID };
  expect(asked(state, "calendar.create")).toEqual([
    [expect.objectContaining({ title: "Daily", participants: [walter, joao, ada] })],
  ]);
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

/** The workspace's routines are these, each like the seed's first but for what it says. */
const routinesAre =
  (...some: Partial<Routine>[]) =>
  (api: ApiClient) => {
    const { list } = api.routines;
    api.routines = {
      ...api.routines,
      list: async (org) => {
        const [one] = await list(org);
        return some.map((over, i) => ({ ...(one as Routine), agentId: ADA_ID, id: `r${i}`, state: "active", ...over }));
      },
    };
  };
const runOf = (over: Partial<RoutineRun>): RoutineRun => ({
  id: "run",
  at: ago(1),
  status: "running",
  code: null,
  summary: "",
  brain: "model",
  link: null,
  finishedAt: null,
  ...over,
});
const rows = (names: RegExp) => controls().filter((name) => names.test(name));

test("a routine whose run waits its turn says so, never that it works", async () => {
  await show(<CalendarPlace first="routines" />, {
    server: routinesAre(
      { name: "Digest", state: "running", recentRuns: [runOf({ status: "queued" })] },
      { name: "Triage", state: "running", recentRuns: [runOf({})] },
    ),
  });
  expect(rows(/^Digest/)[0]).toEndWith("Queued");
  expect(rows(/^Triage/)[0]).toEndWith("Now");
});

/** What was sent to change the routines, in order, and `refused` answered as the server refuses a change. */
const changesOf = (refused?: string) => {
  const sent: [string, string, unknown?][] = [];
  const answer = (what: string) => async (_org: string, id: string, to?: unknown) => {
    sent.push([what, id, ...(to === undefined ? [] : [to])] as [string, string, unknown?]);
    if (id === refused) throw new ApiError(403, "forbidden", "Forbidden");
    return {} as Routine;
  };
  const server = (api: ApiClient) => {
    api.routines.setActive = answer("active") as ApiClient["routines"]["setActive"];
    api.routines.remove = answer("remove") as unknown as ApiClient["routines"]["remove"];
  };
  return { sent, server };
};
const three = [
  { name: "Digest" },
  { name: "Triage", state: "running", recentRuns: [runOf({})] },
  { name: "Not mine", canManage: false },
  {
    name: "Report once",
    active: false,
    trigger: { type: "once", at: ago(600), timezone: "UTC", description: "" },
  },
] satisfies Partial<Routine>[];

test("several routines are picked together and paused, asked first when one of them is running", async () => {
  const { sent, server } = changesOf();
  const list = () =>
    show(<CalendarPlace first="routines" />, {
      server: (api) => {
        routinesAre(...three)(api);
        server(api);
      },
    });
  await list();
  await press("More options");
  await press("Select");
  // Only what this person may change is there to pick, and nothing opens.
  expect(rows(/^(Digest|Triage|Not mine|Report)/)).toHaveLength(2);
  expect(controls()).not.toContain("New routine");
  await press(/^Digest/);
  expect(words()).toContain("1 routine");
  await press("Pause");
  expect(sent).toEqual([["active", "r0", false]]);
  // Done: the rows open their routines again.
  expect(controls()).toContain("New routine");
  await list();
  await press("More options");
  await press("Select");
  await press("Select all");
  expect(controls()).not.toContain("Select all");
  await press("Pause");
  expect(words()).toContain("Runs in progress stop too, and can't be continued.");
  await press("Cancel");
  expect(sent).toHaveLength(1);
  await press("Pause");
  await press("Pause");
  expect(sent.slice(1)).toEqual([
    ["active", "r0", false],
    ["active", "r1", false],
  ]);
  expect(words()).toContain("2 routines paused.");
  expect(words()).toContain("Runs in progress stopped too.");
});

test("routines deleted together are asked about once, and the ones that didn't go stay picked, with why", async () => {
  const { sent, server } = changesOf("r1");
  await show(<CalendarPlace first="routines" />, {
    server: (api) => {
      routinesAre(...three)(api);
      server(api);
    },
  });
  // One already done is there to pick once it is unfolded, and may only be deleted.
  await press(/^Done/);
  await press("More options");
  await press("Select");
  await press(/^Report once/);
  expect(controls()).not.toContain("Pause");
  await press("Select all");
  await press("Delete");
  expect(words()).toContain("Runs in progress stop too");
  await press("Delete");
  expect(sent).toEqual([
    ["remove", "r0"],
    ["remove", "r1"],
    ["remove", "r3"],
  ]);
  expect(words()).toContain("1 routine didn't change.");
  expect(words()).toContain("2 routines deleted. You don't have permission for this");
  expect(controls()).not.toContain("New routine");
  // Leaving the picking for the agenda ends it.
  await press("Schedule");
  await press("Routines");
  expect(controls()).toContain("New routine");
});

test("paused routines picked together are resumed, and who changes none has nothing to pick", async () => {
  const { sent, server } = changesOf();
  await show(<CalendarPlace first="routines" />, {
    server: (api) => {
      routinesAre({ name: "Digest", active: false, state: "paused" })(api);
      server(api);
    },
  });
  await press("More options");
  await press("Select");
  await press(/^Digest/);
  await press("Resume");
  expect(sent).toEqual([["active", "r0", true]]);
  await show(<CalendarPlace first="routines" />, { server: routinesAre({ name: "Digest", canManage: false }) });
  expect(controls()).not.toContain("More options");
  await show(<CalendarPlace first="routines" />, {
    server: routinesAre({ name: "Digest", canManage: false }, { name: "Triage", canManage: false }),
  });
  await press("More options");
  expect(controls()).not.toContain("Select");
});

test("a routine whose start can't reach it says why in the list, in place of when it starts", async () => {
  const telegram = (lacks: "bot" | "access" | null) =>
    ({ type: "event", event: "telegram.message", lacks }) satisfies Routine["trigger"];
  await show(<CalendarPlace first="routines" />, {
    server: routinesAre(
      { name: "Digest", trigger: telegram("bot") },
      { name: "Triage", trigger: telegram("access") },
      { name: "Report", trigger: telegram(null) },
      {
        name: "Mail",
        trigger: { type: "email", accountId: "a", folder: "INBOX", filter: {}, status: "needs_reconnect" },
      },
    ),
  });
  expect(rows(/^Digest/)[0]).toContain("Connect a Telegram bot first.");
  expect(rows(/^Triage/)[0]).toContain("Ada can't read Telegram yet.");
  expect(rows(/^Report/)[0]).toContain("When a Telegram message arrives");
  expect(rows(/^Mail/)[0]).toContain("econnect");
});

test("the list goes by the next run, or by the week's use with each one's tokens", async () => {
  const spent = (tokens: number): Routine["usage"] => ({ runs: 1, tokens, costNanoUsd: 0, billedTo: "plan" });
  await show(<CalendarPlace first="routines" />, {
    server: routinesAre(
      { name: "Digest", active: false, state: "paused", nextRunAt: null, usage: spent(9000) },
      { name: "Report", nextRunAt: ago(-30 * 60), usage: spent(120_000) },
      { name: "Triage", nextRunAt: ago(-60), usage: spent(0) },
      { name: "Backup", nextRunAt: ago(-90), usage: spent(0) },
    ),
  });
  const names = () => rows(/^(Digest|Report|Triage|Backup),/).map((name) => name.split(",")[0]);
  expect(names()).toEqual(["Triage", "Backup", "Report", "Digest"]);
  await press("More options");
  await press("Most used this week");
  expect(names()).toEqual(["Report", "Digest", "Triage", "Backup"]);
  expect(rows(/^Report/)[0]).toEndWith("120k tokens");
  // A paused one still says so.
  expect(rows(/^Digest/)[0]).toMatch(/Paused · .*9,000 tokens$/);
  expect(rows(/^Triage/)[0]).not.toContain("tokens");
  await press("More options");
  await press("Next run");
  expect(names()).toEqual(["Triage", "Backup", "Report", "Digest"]);
});

test("picking leaves how many are on as it was, and one routine beside those done has no order", async () => {
  await show(<CalendarPlace first="routines" />, { server: routinesAre(...three) });
  expect(words()).toContain("3 active routines");
  await press("More options");
  expect(controls()).toContain("Next run");
  await press("Select");
  expect(words()).toContain("3 active routines");
  await show(<CalendarPlace first="routines" />, { server: routinesAre({ name: "Digest" }, ...three.slice(3)) });
  await press("More options");
  expect(controls()).toContain("Select");
  expect(controls()).not.toContain("Next run");
});

test("while the picked ones change, nothing more is picked", async () => {
  await show(<CalendarPlace first="routines" />, {
    server: (api) => {
      routinesAre({ name: "Digest" }, { name: "Report" })(api);
      api.routines.setActive = () => new Promise(() => {});
    },
  });
  await press("More options");
  await press("Select");
  await press(/^Digest/);
  await press("Pause");
  expect(controls()).toContain("Select all (off)");
});

test("picking routines takes the glass from the one being written, whose words wait", async () => {
  await show(<CalendarPlace first="routines" />, { server: routinesAre({ name: "Digest" }) });
  await press("New routine");
  await type("What should be done, and when?", "Sum up the sales every Friday");
  await press(/^More options$/);
  await press("Select");
  await press(/^Digest/);
  expect(words()).toContain("1 routine");
  await press("Stop selecting");
  await press("New routine");
  expect(field("What should be done, and when?").value).toBe("Sum up the sales every Friday");
});
