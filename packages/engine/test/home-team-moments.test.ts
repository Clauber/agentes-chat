import { expect, test } from "bun:test";
import { type TeamNow, teamMoments } from "../src/home-team/moments";

/**
 * What the widget on a phone's Home Screen says of the person's agents (ADR 0307, addendum of 2026-12-30): one read,
 * worded for the hours ahead, which the phone turns through by its own clock with nobody asking again.
 */

const look = { color: "sky", eyes: "round", accessory: "none" };
const agent = (name: string) => ({ id: name.toLowerCase(), name, look, accent: null });
const working = (name: string, line: string | null = null) => ({ agent: agent(name), line, url: null });

/** A quarter past nine at night in São Paulo. */
const at = new Date("2026-12-30T00:15:00Z");
const team = [agent("Lodi"), agent("Ada"), agent("Bento")];
const quiet: TeamNow = { at, waiting: [], working: [], paused: [], last: null, team };
/** A widget four columns wide, and one of two. */
const ptBR = { locale: "pt-BR", timeZone: "America/Sao_Paulo", room: 178, linesWith: (): 1 | 2 => 2 } as const;
const small = { ...ptBR, room: 140 } as const;

/** What it shows at `time`, a clock time of that evening or of the next day (`+`). */
function shown(now: TeamNow, time: string, options: Parameters<typeof teamMoments>[1] = ptBR) {
  const [day, clock] = time.startsWith("+") ? ["2026-12-30", time.slice(1)] : ["2026-12-29", time];
  const when = Date.parse(`${day}T${clock}:00-03:00`);
  const found = teamMoments(now, options)
    .filter((m) => m.from <= when)
    .at(-1);
  return found && `${found.title} / ${found.line}`;
}

test("who works is said while it is news, then with the time it was seen, then no more", () => {
  const now = { ...quiet, working: [working("Ada", "Revisando o contrato"), working("Lodi"), working("Bento")] };
  expect(shown(now, "21:15")).toBe("3 trabalhando / Ada · Revisando o contrato");
  expect(shown(now, "21:50")).toBe("3 trabalhando / 21:15 · Ada, Lodi e Bento");
  expect(shown(now, "+00:20")).toBe("Seu time / Toque para ver como estão");
  // A small widget has room for their names alone.
  expect(shown(now, "21:15", small)).toBe("3 trabalhando / Ada, Lodi e Bento");
});

test("what the first one is at takes a second line, and gives way to their names where there is none", () => {
  const long = "Revisando o contrato da Atlas com o jurídico";
  const now = { ...quiet, working: [working("Ada", long), working("Lodi")] };
  expect(teamMoments(now, ptBR)[0]).toMatchObject({ line: `Ada · ${long}`, lines: 2 });
  const low = { ...ptBR, linesWith: (): 1 | 2 => 1 };
  expect(teamMoments(now, low)[0]).toMatchObject({ line: "Ada e Lodi", lines: 1 });
  // Short enough, it is one line and the picture keeps the room.
  const short = { ...now, working: [working("Ada", "Lendo o Drive"), working("Lodi")] };
  expect(teamMoments(short, ptBR)[0]).toMatchObject({ line: "Ada · Lendo o Drive", lines: 1 });
});

test("one agent is named in the title, unless its name takes more than the title has", () => {
  const one = (name: string) => ({ ...quiet, working: [working(name, "Revisando o contrato")] });
  expect(shown(one("Ada"), "21:15")).toBe("Ada trabalhando / Revisando o contrato");
  expect(shown(one("Henrique"), "21:15")).toBe("Henrique trabalhando / Revisando o contrato");
  expect(shown(one("Henrique"), "21:15", small)).toBe("1 trabalhando / Henrique");
  expect(shown(one("Assistente de Marketing"), "21:15")).toBe("1 trabalhando / Assistente de Marketing");
});

test("a request waiting on the person comes before the work, and a tap opens it", () => {
  const url = "agenteschat://island?org=o&channel=c";
  const asks = (name: string) => ({ agent: agent(name), line: "Enviar o contrato para a Marina", url });
  const now = { ...quiet, waiting: [asks("Ada")], working: [working("Lodi")] };
  expect(shown(now, "21:15")).toBe("Ada espera você / Enviar o contrato para a Marina");
  expect(teamMoments(now, ptBR)[0]).toMatchObject({ url, up: [{ name: "Ada" }, { name: "Lodi" }] });
  const two = { ...now, waiting: [asks("Ada"), asks("Nina")] };
  expect(shown(two, "21:15")).toBe("2 esperam você / Ada e Nina");
  expect(teamMoments(two, ptBR)[0]?.url).toBe("agenteschat://activity");
});

test("work stopped at a limit says when it goes on, and says it no longer once that time has come", () => {
  const stopped = (name: string, until: Date | null) => ({
    agent: agent(name),
    line: "Esperando o plano",
    url: null,
    until,
  });
  const eleven = new Date("2026-12-30T02:00:00Z");
  const now = { ...quiet, paused: [stopped("Ada", eleven)] };
  expect(shown(now, "21:15")).toBe("Ada em pausa / Volta às 23:00");
  expect(shown(now, "22:59")).toBe("Ada em pausa / Volta às 23:00");
  expect(shown(now, "23:00")).toBe("Seu time / Toque para ver como estão");
  // Its time unknown, or days away: what it waits for.
  expect(shown({ ...quiet, paused: [stopped("Ada", null)] }, "21:15")).toBe("Ada em pausa / Esperando o plano");
  const friday = new Date("2027-01-01T12:00:00Z");
  expect(shown({ ...quiet, paused: [stopped("Ada", friday)] }, "21:15")).toBe("Ada em pausa / Esperando o plano");
  const two = { ...quiet, paused: [stopped("Ada", eleven), stopped("Lodi", null)] };
  expect(shown(two, "21:15")).toBe("2 em pausa / Ada e Lodi");
  // Whoever is at work is the news.
  expect(shown({ ...two, working: [working("Bento")] }, "21:15")).toMatch(/^Bento trabalhando /);
});

test("with nobody at work it says who finished last, and past midnight that it was yesterday", () => {
  const now = { ...quiet, last: { name: "Ada", at: new Date("2026-12-29T23:54:00Z") } };
  expect(shown(now, "21:15")).toBe("Tudo quieto / Ada terminou às 20:54");
  // Nobody asked again since: it can't say the others are quiet.
  expect(shown(now, "22:00")).toBe("Seu time / Ada terminou às 20:54");
  expect(shown(now, "+00:20")).toBe("Seu time / Ada terminou ontem às 20:54");
  const english = { ...ptBR, locale: "en" } as const;
  expect(shown(now, "21:15", english)).toMatch(/^All quiet \/ Ada finished at 8:54\sPM$/);
  const older = { ...quiet, last: { name: "Ada", at: new Date("2026-12-26T23:54:00Z") } };
  expect(shown(older, "21:15")).toBe("Tudo quieto / Toque para ver como estão");
});

test("the light follows the phone's own clock through the next day", () => {
  const lights = (timeZone: string) =>
    teamMoments(quiet, { ...ptBR, timeZone })
      .map((m) => [new Date(m.from).toLocaleTimeString("pt-BR", { timeZone, timeStyle: "short" }), m.light])
      .filter(([, light], i, all) => light !== all[i - 1]?.[1]);
  expect(lights("America/Sao_Paulo")).toEqual([
    ["21:15", "night"],
    ["05:00", "dawn"],
    ["07:00", "day"],
    ["17:00", "dusk"],
    ["19:00", "night"],
  ]);
  // Kathmandu's clock is 5:45 ahead of UTC.
  expect(lights("Asia/Kathmandu")[1]).toEqual(["07:00", "day"]);
});

test("many names are cut to what a line holds", () => {
  const all = ["Ada", "Lodi", "Bento", "Nina", "Téo", "Luma"].map((name) => working(name));
  const now = { ...quiet, working: all };
  expect(shown(now, "21:15")).toBe("6 trabalhando / Ada, Lodi, Bento e mais 3");
  expect(shown(now, "21:15", small)).toBe("6 trabalhando / Ada, Lodi e mais 4");
});

test("before the first agent, it says where one comes from", () => {
  expect(shown({ ...quiet, team: [] }, "21:15")).toBe("Seu time / Crie seu primeiro agente");
});

test("whoever isn't at work rests beside the ones who are, and all of them do once nobody knows", () => {
  const faces = (now: TeamNow, from = 0) => {
    const { up = [], low = [] } = teamMoments(now, ptBR)[from] ?? {};
    return [up, low].map((agents) => agents.map((a) => a.name));
  };
  const now = { ...quiet, working: [working("Ada")] };
  expect(faces(now)).toEqual([["Ada"], ["Lodi", "Bento"]]);
  // Half an hour on it is still said, with its time; three hours on, no more.
  expect(faces(now, 1)).toEqual([["Ada"], ["Lodi", "Bento"]]);
  expect(faces(now, 2)).toEqual([[], ["Ada", "Lodi", "Bento"]]);
  // The one stopped at a limit comes first of the ones at rest.
  const stopped = { agent: agent("Bento"), line: "Esperando o plano", url: null, until: null };
  expect(faces({ ...quiet, paused: [stopped] })).toEqual([[], ["Bento", "Lodi", "Ada"]]);
});
