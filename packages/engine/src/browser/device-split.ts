import type { Judge, JudgeAnswer, JudgeQuestion } from "../judge";
import { ASK_MS, foldedIn, toOpen, whichToOpen } from "./device-opening";
import { rowsAsked } from "./device-rows";
import { calledAs, type PageLine, pageLine, placesIn, wordsOf as words } from "./page-lines";

/**
 * Who does what of a request several agents got at once, and where on the page each begins (ADR 0341 §7), settled
 * before any of them starts. A model that plans for the others takes seconds, and all of them would wait on it: here the
 * request is cut where the person's own words part, and the calibrated judge says whose each piece is, in two asks of
 * about a tenth of a second. A piece is the person's words and nothing else. Whatever the judge can't tell stays as it
 * was: that agent says its own part with its first steps (`takePart`).
 */
export interface Share {
  /** Its piece, in the person's words. None: nothing in the request is its own. Two with the same one do it together. */
  part?: string;
  /** Where on the page it begins, as a script names a control: `Notes @ Bass`. Written by the page. */
  at?: string;
  /** `click Notes @ Bass`: opens the folded part of the page its piece is made in. */
  open?: string;
  /** `set Snare, step {29-32} = on`: what its piece spells out of the rows in sight. */
  sets?: string[];
}
export interface Teammate {
  id: string;
  name: string;
  role: string;
  /** What the person who made it wrote of its work. */
  about?: string;
}

/** Past these the request is a document: nobody waits for that to be cut up. */
const MOST = { request: 4_000, pieces: 40, about: 280 };

const AND = "e|y|and|et|und";
const WITH = "com|con|with|avec|mit";
/** Spaces are looked through from the first of them only: a message may hold thousands. */
const PARTS = new RegExp(`([.!?;:]\\s+|(?<!\\s)\\s*\\n\\s*)|,\\s+(?![\\s\\d])|(?<!\\s)\\s+(?:${AND})\\s+`, "giu");
const TOGETHER = new RegExp(`(?<!\\s)\\s+(?:${WITH})\\s+`, "giu");
/** "In pattern B, the theme again": where or when what follows goes, at the head of a sentence. So does a label's colon. */
const LEADS = /^\s*(?:n[oa]s?|em|ao|à|para|pra|in|on|at|for|en|al|dans|sur|im|am|auf)\s/iu;
/** "A clap on the second and on the fourth beat": one thing at two places. */
const THERE =
  "(?:n[oa]s?|em|aos?|às?|in|on|at|en|al|dans|sur|im|am|auf)\\s+(?:(?:the|el|la|los|las|les?|de[rmn]|die|das)\\s+)?[\\p{L}\\p{N}]+(?:\\s+[\\p{L}\\p{N}]+)?";
const ENDS_THERE = new RegExp(`(?:^|\\s)${THERE}$`, "iu");
const ONLY_THERE = new RegExp(`^${THERE}(?:\\s+(?:${AND})\\s.*)?$`, "iu");
/** A title or a verse is one thing, whatever is in it. */
const SAID = /“[^”]*”|«[^»]*»|"[^"\n]*"/gu;
const BEFORE = new RegExp(`^[\\s,.;:•*-]+|^(?:${AND})\\s+`, "giu");
const AFTER = new RegExp(`(?<!\\s)(?:\\s+(?:${AND}))?[\\s,.;:]*$`, "iu");
const trimmed = (text: string) => text.replace(BEFORE, "").replace(AFTER, "");

interface Span {
  from: number;
  to: number;
  /** It begins a sentence or a line. */
  starts: boolean;
  /** One thing "with" another, or one more place of it: two pieces only where each clearly has somebody. */
  soft: boolean;
}

/** The request cut at its sentences, its commas and its joining words. What says nothing alone goes with its neighbour. */
export function pieces(text: string, names: string[]): Span[] {
  const empty = new Set([...names.flatMap(words), ...AND.split("|"), "a", "o", "as", "os", "the"]);
  const says = (from: number, to: number) => words(text.slice(from, to)).filter((word) => !empty.has(word)).length;
  const said = [...text.matchAll(SAID)].map(({ 0: all, index }) => ({ from: index, to: index + all.length }));
  const inside = (at: number) => said.some(({ from, to }) => at > from && at < to);
  const all: Span[] = [];
  let [from, starts, soft] = [0, true, false];
  const cut = (to: number, next: number) => {
    const last = all.at(-1);
    if (last && ((says(from, to) < 2 && !starts) || says(last.from, last.to) < 1)) last.to = to;
    else if (words(text.slice(from, to)).length) all.push({ from, to, starts, soft });
    from = next;
  };
  for (const { 0: sign, 1: end, index } of text.matchAll(PARTS)) {
    const next = index + sign.length;
    const leads = sign.startsWith(",") ? LEADS.test(text.slice(from, index)) : /^: +$/.test(sign);
    if ((leads && starts && says(from, index) <= 3) || inside(index)) continue;
    const rest = /^[^.!?;:,\n]*/.exec(text.slice(next))?.[0] ?? "";
    if (!end && !sign.startsWith(",") && (says(from, index) < 2 || says(next, next + rest.length) < 2)) continue;
    const place = !end && ENDS_THERE.test(text.slice(from, index)) && ONLY_THERE.test(rest);
    cut(index, next);
    [starts, soft] = [!!end, place];
  }
  cut(text.length, text.length);
  return all.flatMap((span) => {
    const some: Span[] = [];
    let at = span.from;
    const add = (to: number) =>
      some.push({ from: at, to, starts: at === span.from && span.starts, soft: at !== span.from || span.soft });
    for (const { 0: sign, index } of text.slice(span.from, span.to).matchAll(TOGETHER)) {
      const to = span.from + index;
      if (inside(to) || says(at, to) < 2 || says(to + sign.length, span.to) < 2) continue;
      add(to);
      at = to + sign.length;
    }
    add(span.to);
    return some;
  });
}

type Odds = Record<string, number>;
const EVERYONE = "everyone";
const NOBODY = "nobody";
const oddsOf = (answer: JudgeAnswer | undefined): Odds => answer?.probabilities ?? {};

/** Each one's piece, by the names the judge was given. `alike`: two who do the same kind of work. */
function settle(
  request: string,
  all: Span[],
  given: Odds[],
  names: string[],
  alike: (one: string, other: string) => boolean,
): Map<string, string> {
  const spans = all.map((span) => ({ ...span }));
  const odds = [...given];
  const clear = (p: Odds | undefined) => Object.keys(p ?? {}).find((name) => (p?.[name] ?? 0) >= 0.6);
  for (let i = spans.length - 1; i > 0; i--) {
    const [before, span, p, q] = [spans[i - 1], spans[i], odds[i - 1], odds[i]];
    if (!before || !span?.soft || !p || !q) continue;
    const [one, other] = [clear(p), clear(q)];
    if (one && other && one !== other) continue;
    before.to = span.to;
    odds[i - 1] = Object.fromEntries(Object.keys({ ...p, ...q }).map((k) => [k, ((p[k] ?? 0) + (q[k] ?? 0)) / 2]));
    spans.splice(i, 1);
    odds.splice(i, 1);
  }
  const owners: (string | undefined)[] = [];
  for (const [i, p] of odds.entries()) {
    const ranked = names.map((name) => ({ name, p: p[name] ?? 0 })).sort((a, b) => b.p - a.p);
    const sum = ranked.reduce((all, one) => all + one.p, 0);
    const [first] = ranked;
    const before = spans[i]?.starts ? undefined : owners[i - 1];
    const goesOn = first && ranked.find(({ name, p }) => name === before && p >= first.p * 0.85);
    const has = ({ name }: { name: string }) => owners.filter((owner) => owner === name).length;
    // Clearly one's: theirs. As good for whoever has what the sentence said before it: theirs too. Else who has least.
    const near = !first || sum < 0.5 ? [] : goesOn ? [goesOn] : first.p >= sum * 0.55 ? [first] : ranked;
    owners.push(near.filter(({ p }) => p >= (first?.p ?? 0) * 0.6).sort((a, b) => has(a) - has(b))[0]?.name);
  }
  // What says how a thing is, right before what to do about it, tells that one which thing.
  for (let i = spans.length - 1; i > 0; i--) {
    const [before, span, p, who] = [spans[i - 1], spans[i], odds[i - 1] ?? {}, owners[i]];
    const about = who && !owners[i - 1] && !span?.starts && (p[NOBODY] ?? 0) >= 0.5 && (p[who] ?? 0) >= 0.1;
    if (!before || !span || !about || names.some((name) => (p[name] ?? 0) > (p[who] ?? 0))) continue;
    Object.assign(span, { from: before.from, starts: before.starts });
    for (const list of [spans, odds, owners]) list.splice(i - 1, 1);
  }
  // One left with nothing takes a piece from a colleague who has another. It does theirs with them when that is all there
  // is to do, when it says both their names, or when they are of one kind.
  const shared = new Map<string, Span>();
  for (const name of names) {
    if (owners.includes(name)) continue;
    const [best] = odds
      .map((p, at) => ({ at, p: p[name] ?? 0 }))
      .filter(({ at, p }) => owners[at] && p >= 0.2)
      .sort((a, b) => b.p - a.p);
    const theirs = best && owners[best.at];
    const span = best && spans[best.at];
    if (!theirs || !span) continue;
    if (owners.filter((owner) => owner === theirs).length > 1) owners[best.at] = name;
    else {
      const named = words(request.slice(span.from, span.to)).includes(words(name)[0] ?? "");
      if (named || alike(name, theirs) || owners.filter(Boolean).length === 1) shared.set(name, span);
    }
  }
  const said = (from: number, to: number) => trimmed(request.slice(from, to));
  const parts = new Map<string, string[]>(names.map((name) => [name, []]));
  let last: { who?: string; from: number } | undefined;
  spans.forEach(({ from, to }, i) => {
    const who = owners[i];
    // Two in a row of the same one's read as the person wrote them.
    const goesOn = who !== undefined && last?.who === who;
    if (!goesOn) last = { who, from };
    if (!who || !last) return;
    const own = parts.get(who);
    if (goesOn) own?.pop();
    own?.push(said(last.from, to));
  });
  for (const [name, { from, to }] of shared) parts.set(name, [said(from, to)]);
  return new Map([...parts].flatMap(([name, own]) => (own.length ? [[name, own.join(". ")] as const] : [])));
}

/** Its name, and the words it stands by. A row of controls is its first one. */
const placeOf = (line: string) => {
  const place = pageLine(line);
  return place && calledAs(place);
};

const QUOTED = /"((?:[^"\\]|\\.)*)"/g;
/** Lines near each other that share a word few others have are one place: a track's buttons and its row of steps. */
function grouped(lines: string[]): number[] {
  const quoted = lines.map((line) => [...line.matchAll(QUOTED)].map(([, said = ""]) => said));
  const telling = (text: string) => text.toLowerCase().match(/\p{L}{3,}/gu) ?? [];
  const said = quoted.map(([name = "", ...others]) => {
    // Two called the same are each at a place of their own: only the rest of the line says where.
    const twice = quoted.filter(([other]) => other === name).length > 1;
    const own = new Set([name, ...others].flatMap(telling));
    if (twice) for (const word of telling(name)) own.delete(word);
    return own;
  });
  const often = new Map<string, number>();
  for (const own of said) for (const word of own) often.set(word, (often.get(word) ?? 0) + 1);
  const group = lines.map((_, i) => i);
  for (let i = 0; i < lines.length; i++)
    for (let j = Math.max(0, i - 4); j < i && group[i] === i; j++)
      if ([...(said[i] ?? [])].some((word) => said[j]?.has(word) && (often.get(word) ?? 0) <= 5))
        group[i] = group[j] ?? i;
  return group;
}

/** How sure a place has to be: for one with a piece of its own, and for one that goes there by its role alone. */
const SURE = { piece: 0.15, role: 0.35 };
/** How likely an agent's work begins at a place, which may be several lines. */
const oddsAt = (group: number[], odds: Odds | undefined, place: number | undefined) =>
  group.reduce((sum, g, i) => sum + (g === place ? (odds?.[`p${i}`] ?? 0) : 0), 0);
/** A place each, no two the same: the surest first, and the others go by what is left. */
function placed(
  lines: string[],
  group: number[],
  answers: Map<string, Odds>,
  parts: Map<string, string>,
): Map<string, string> {
  const at = new Map<string, string>();
  const taken = new Set<number>();
  while (true) {
    const open = [...new Set(group)].filter((place) => !taken.has(place));
    const sure = [...answers.keys()].flatMap((name) => {
      if (at.has(name)) return [];
      const all = open.map((place) => ({ name, place, p: oddsAt(group, answers.get(name), place) }));
      const left = Math.max(
        0.05,
        all.reduce((sum, { p }) => sum + p, 0),
      );
      const least = parts.has(name) ? SURE.piece : SURE.role;
      return all.map((one) => ({ ...one, p: one.p / left })).filter(({ p }) => p >= least);
    });
    const [best] = sure.sort((a, b) => b.p - a.p);
    if (!best) return at;
    taken.add(best.place);
    const own = lines.map((line, i) => ({ line, i })).filter(({ i }) => group[i] === best.place);
    const p = ({ i }: { i: number }) => answers.get(best.name)?.[`p${i}`] ?? 0;
    const line = own.find((one) => /^\d+ .* in a row/.test(one.line)) ?? own.sort((a, b) => p(b) - p(a))[0];
    at.set(best.name, (line && placeOf(line.line)) ?? "");
  }
}

const ALL_AT_ONCE = "The request went to all of these agents at once, and each does";

/**
 * Each agent's share, by its id. Empty when there is nothing to divide by: no judge that can tell, one agent, or a
 * request too long. `page`: the page they all work on, as an agent reads it.
 */
export async function divideRequest(
  judge: Judge | undefined,
  { orgId, request, team, page }: { orgId: string; request: string; team: Teammate[]; page?: string },
): Promise<Map<string, Share>> {
  const none = new Map<string, Share>();
  if (!judge || team.length < 2 || request.length > MOST.request) return none;
  // Always asked the same way whoever asks: each agent's own message comes here, and one answer serves them all.
  const all = [...team].sort((a, b) => (a.id < b.id ? -1 : 1));
  const used = new Set([EVERYONE, NOBODY]);
  const byName = new Map<string, Teammate>();
  for (const agent of all) {
    let name = agent.name;
    for (let n = 2; used.has(name.toLowerCase()); n++) name = `${agent.name} ${n}`;
    used.add(name.toLowerCase());
    byName.set(name, agent);
  }
  const names = [...byName.keys()];
  const agents = Object.fromEntries(
    [...byName].map(([name, { role, about }]) => {
      const does = about?.replace(/\s+/g, " ").trim().slice(0, MOST.about);
      return [name, [role, does].filter(Boolean).join(". ") || name];
    }),
  );
  const spans = pieces(request, names);
  if (!spans.length || spans.length > MOST.pieces) return none;
  const ask = (questions: Record<string, JudgeQuestion>, about: Record<string, unknown> = { agents }) =>
    judge
      .ask({
        orgId,
        kind: "browser_split",
        calibrated: true,
        timeoutMs: ASK_MS,
        state: { request, ...about },
        questions,
      })
      .catch(() => null);
  const whose = await ask(
    Object.fromEntries(
      spans.map(({ from, to }, i) => [
        `c${i}`,
        {
          type: "choice",
          instructions: {
            task: `${ALL_AT_ONCE} the part of it that fits what they do. Who does this piece of it?`,
            piece: trimmed(request.slice(from, to)),
          },
          criteria: {
            ...agents,
            [EVERYONE]:
              "Everyone: it says how the whole is or should be, as its size, key, style or mood, or what all of them do",
            [NOBODY]: "Nobody: it says how things already are, what not to do, or what the person does on their own",
          },
        },
      ]),
    ),
  );
  if (!whose) return none;
  const odds = spans.map((_, i) => oddsOf(whose[`c${i}`]));
  const parts = settle(request, spans, odds, names, (one, other) => agents[one] === agents[other]);
  // Of several with one role and no piece, nothing tells who begins where.
  const alone = (name: string) => names.filter((other) => agents[other] === agents[name]).length === 1;
  const going = names.filter((name) => parts.has(name) || alone(name));
  const lines = page ? placesIn(page) : [];
  const { folded, sight } = foldedIn(lines);
  const does = (name: string) => `${name}, ${agents[name]}`;
  const rows = new Map(
    [...parts].map(([name, piece]) => {
      const as = `${names.indexOf(name)}r`;
      return [name, rowsAsked(page ?? "", piece, { as, agent: does(name) })];
    }),
  );
  const ofRows = Object.assign({}, ...[...rows.values()].map(({ questions }) => questions));
  const [where, inside, spelled] = await Promise.all([
    going.length && lines.length > 1
      ? ask(
          Object.fromEntries(
            going.map((name, i) => [
              `a${i}`,
              {
                type: "choice",
                instructions: {
                  task: `${ALL_AT_ONCE} their own piece of it, all at the same time on one page. Where on the page does this one begin? Each begins at a place of their own, and nobody exports, publishes or sends anything.`,
                  agent: does(name),
                  ...(parts.has(name) ? { piece: parts.get(name) } : {}),
                },
                criteria: Object.fromEntries(lines.map((line, n) => [`p${n}`, line])),
              },
            ]),
          ),
        )
      : null,
    parts.size && folded.length
      ? ask(
          Object.fromEntries(
            [...parts].map(([name, piece]) => [
              `o${names.indexOf(name)}`,
              whichToOpen(folded, { agent: does(name), piece }),
            ]),
          ),
          { in_sight: sight },
        )
      : null,
    Object.keys(ofRows).length ? ask(ofRows, {}) : null,
  ]);
  const group = grouped(lines);
  const begins = new Map(going.map((name, i) => [name, oddsOf(where?.[`a${i}`])]));
  const at = where && placed(lines, group, begins, parts);
  const beside = (line: PageLine) => group[lines.findIndex((one) => placeOf(one) === calledAs(line))];
  const shares = [...byName].map(([name, { id }], i) => {
    const [part = "", place] = [parts.get(name), at?.get(name)];
    const sets = rows.get(name)?.lines(spelled) ?? [];
    const answer = inside?.[`o${i}`];
    const open = toOpen(folded, answer, part, sets.length > 0, (line) => oddsAt(group, begins.get(name), beside(line)));
    const share: Share = {
      ...(part ? { part } : {}),
      ...(place ? { at: place } : {}),
      ...(open ? { open } : {}),
      ...(sets.length ? { sets } : {}),
    };
    return { id, share, p: Math.max(0, ...Object.values(oddsOf(answer))) };
  });
  // One opens a part for all who need it, whoever does most surely: a second click would shut it again.
  const opened = new Set<string>();
  for (const { share } of [...shares].sort((a, b) => b.p - a.p)) {
    if (share.open && opened.has(share.open)) delete share.open;
    else if (share.open) opened.add(share.open);
  }
  return new Map(shares.map(({ id, share }) => [id, share]));
}
