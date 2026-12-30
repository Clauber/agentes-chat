import { expect, test } from "bun:test";
import { type Actor, type Control, familyOf, newActor, type Piece, type Shown, Stage } from "../src/stage";

/** A page of named controls in boxes. Clicking one runs its `click`, as the page's own code would. */
type El = Pick<Piece<object>, "place" | "part" | "menu" | "acts"> & {
  name: string;
  box?: El;
  on?: boolean;
  holds?: string;
  gone?: boolean;
  click?: () => void;
};
function page(...els: El[]) {
  const all = els;
  const inside = (outer: El, inner: El | undefined): boolean =>
    !!inner && (outer === inner || inside(outer, inner.box));
  const stage = new Stage<El>({
    isOn: (el) => !!el.on,
    shows: (el) => !el.gone,
    contains: inside,
    parent: (el) => el.box ?? null,
    now: (el) => (el.gone ? all.find((e) => !e.gone && e.name === el.name) : el),
    name: (el) => el.name,
    again: (el, old) => el.box === old.box,
  });
  const control = ({ name, holds = "", on, ...own }: El): Control => {
    const [kind = "", ...label] = name.split(" ");
    const shape = /(\S+) \d+$/.exec(name)?.[1];
    const { place, part, menu, acts } = own;
    return {
      family: familyOf(kind, label.join(" ")),
      name,
      place,
      part,
      menu,
      acts,
      holds: holds + (on ? " on" : ""),
      shape,
    };
  };
  const shown = (): Shown<El> => {
    const there = all.filter((el) => !el.gone);
    return { on: new Set(there.filter((el) => el.on)), controls: new Map(there.map((el) => [el, control(el)])) };
  };
  const piece = (el: El): Piece<El> => ({ el, ...control(el) });
  let now = 0;
  const agent = () => {
    const actor = newActor<El>();
    stage.actors.add(actor);
    stage.shows(actor, shown());
    return actor;
  };
  const click = (actor: Actor<El>, el: El, rest = 400, back = false) => {
    if (!stage.isPlain(piece(el))) stage.clicks(actor, piece(el), shown(), now, 0, { back });
    el.click?.();
    if (back) stage.getsBack(actor, now, rest);
    else stage.goesOn(actor, now, rest);
    return stage.settled(shown());
  };
  return {
    stage,
    piece,
    agent,
    click,
    /** A step of its own on this one, which turns nothing. */
    uses: (actor: Actor<El>, el: El) => stage.goesOn(actor, now, 400, false, piece(el)),
    settles: () => stage.settled(shown()),
    lost: (actor: Actor<El>, el: El) => stage.lost(actor, piece(el))?.el.name,
    waits: (actor: Actor<El>, el: El, action: "click" | "write" = "click") =>
      stage.waits(actor, piece(el), action, now),
    pass: (ms: number) => {
      now += ms;
    },
  };
}
/** Of these one is on at a time. */
const tabs = (all: El[], then?: (on: El) => void) => {
  for (const el of all)
    el.click = () => {
      for (const other of all) other.on = other === el;
      then?.(el);
    };
  return all;
};

function editor(...names: string[]) {
  const [left, right, top]: El[] = [{ name: "left" }, { name: "right" }, { name: "top" }];
  const title: El = { name: "text Título", box: right, holds: "" };
  const project: El = { name: "text Projeto", box: top, holds: "Maré" };
  const texts: Record<string, string> = {};
  const clips = tabs(
    ["beach.mp4", "waves.mp4", ...names].map((n) => ({ name: `button Select clip ${n}`, box: left, on: false })),
    (on) => {
      title.holds = texts[on.name] ?? on.name;
    },
  ) as [El, El, ...El[]];
  return { ...page(...clips, title, project), clips, beach: clips[0], waves: clips[1], title, project };
}

test("words an agent read are looked for in the tab they were in, once a colleague has turned it", () => {
  const [transcript, effects, captions] = tabs(
    ["Transcript", "Effects", "Captions"].map((name, i) => ({ name: `tab ${name}`, place: true, on: !i })),
  ) as [El, El, El];
  const { stage, agent, click } = page(transcript, effects, captions);
  const [otto, bia] = [agent(), agent()];
  const showed = () => stage.showed(otto, ({ place }) => !!place).map(({ name }) => name);
  expect(showed()).toEqual([]);
  click(bia, effects);
  expect(showed()).toEqual([transcript.name]);
  // The one it went to itself comes first.
  click(otto, captions);
  click(bia, effects);
  expect(showed()).toEqual([captions.name, transcript.name]);
});

test("a tab an agent went to is behind what a colleague closed it with, though the page doesn't say that it is a place", () => {
  const inner = tabs(
    ["Transcript", "Captions"].map((name, i) => ({ name: `tab ${name}`, place: true, part: true, on: !i })),
  ) as [El, El];
  const [media, words] = tabs(
    ["Media", "Words"].map((name, i) => ({ name: `button ${name}`, on: !!i })),
    (on) => {
      for (const tab of inner) tab.gone = on !== words;
    },
  ) as [El, El];
  const { stage, piece, agent, click } = page(media, words, ...inner);
  const [nina, theo] = [agent(), agent()];
  click(nina, inner[1]);
  expect(stage.isAway(nina)).toBe(false);
  click(theo, media);
  expect(stage.isAway(nina)).toBe(true);
  expect(stage.showed(nina, (el) => stage.isPlace(piece(el)))).toEqual([words]);
});

test("whoever gets its panel back is at the tab it had there, and not at the one a colleague left", () => {
  const list: El = { name: "list" };
  const line: El = { name: "button Line 1", box: list, gone: true };
  const inner = tabs(
    ["Transcript", "Captions"].map((name, i) => ({ name: `tab ${name}`, place: true, part: true, on: !i })),
    (on) => {
      line.gone = on !== inner[1];
    },
  ) as [El, El];
  const [media, words] = tabs(
    ["Media", "Words"].map((name, i) => ({ name: `button ${name}`, on: !!i })),
    (on) => {
      for (const tab of inner) tab.gone = on !== words;
      line.gone = on !== words || !inner[1].on;
    },
  ) as [El, El];
  const { agent, click, lost } = page(media, words, ...inner, line);
  const [nina, theo] = [agent(), agent()];
  const leaves = () => {
    click(theo, words);
    click(theo, inner[0]);
    click(theo, media);
  };
  click(nina, inner[1]);
  leaves();
  click(nina, words, 400, true);
  expect(inner[0].on).toBe(true);
  expect(lost(nina, line)).toBe("tab Captions");
  // One that opens the panel itself goes on with what it finds there.
  leaves();
  click(nina, words);
  expect(lost(nina, line)).toBeUndefined();
});

test("what another agent selected is turned back for a step that leans on it, and only for one that does", () => {
  const { agent, click, lost, pass, beach, waves, title, project } = editor();
  const [bia, theo] = [agent(), agent()];
  click(bia, beach);
  expect(lost(bia, title)).toBeUndefined();
  pass(1_000);
  click(theo, waves);
  expect(lost(bia, title)).toBe(beach.name);
  expect(lost(bia, project)).toBeUndefined();
  click(bia, beach);
  expect([lost(bia, title), lost(theo, title)]).toEqual([undefined, waves.name]);
  // Her next choice is her own: the first one doesn't come back.
  click(bia, waves);
  pass(1_000);
  click(theo, beach);
  expect(lost(bia, title)).toBe(waves.name);
});

test("a click that takes a place waits while its owner is at its steps, and not for ever", () => {
  const { agent, click, waits, pass, stage, beach, waves } = editor();
  const [bia, theo] = [agent(), agent()];
  click(bia, beach);
  click(theo, waves);
  click(bia, beach, 5_000);
  expect(waits(theo, waves)).toBe(true);
  expect(waits(theo, beach)).toBe(false);
  pass(5_100);
  expect(waits(theo, waves)).toBe(false);
  stage.goesOn(theo, 5_100, 400);
  stage.goesOn(bia, 5_100, 0);
  pass(500);
  expect(waits(bia, beach)).toBe(false);
});

test("two at work in one place have it by turns, several things each, and none is left in the middle of one", () => {
  const { agent, click, uses, lost, waits, pass, clips, title } = editor("dunes.mp4", "sky.mp4");
  const turns: { actor: Actor<El>; steps: number }[] = [];
  // A thing is a clip selected and two steps on it. Each goes from one of its two clips to the other.
  const works = [0, 1].map((i) => ({ actor: agent(), step: 0, own: clips.slice(2 * i, 2 * i + 2) }));
  for (let at = 0; at < 80; at++, pass(100))
    for (const work of works) {
      const { actor, step, own } = work;
      const clip = own[Math.floor(step / 3) % 2] as El;
      if (step % 3) {
        expect(lost(actor, title)).toBeUndefined();
        uses(actor, title);
      } else if (waits(actor, clip)) continue;
      else click(actor, clip);
      work.step++;
      if (turns.at(-1)?.actor !== actor) turns.push({ actor, steps: 0 });
      (turns.at(-1) as { steps: number }).steps++;
    }
  expect(turns.length).toBeGreaterThan(4);
  for (const { steps } of turns.slice(0, -1)) expect([12, 15]).toContain(steps);
});

test("whoever has waited long for a place has it from all that work there, though these wait for each other too", () => {
  const [rail, library, top]: El[] = [{ name: "rail" }, { name: "library" }, { name: "top" }];
  const file: El = { name: "button Add intro", box: library, acts: true };
  const [media, words] = tabs(
    ["Media", "Words"].map((name, i): El => ({ name: `tab ${name}`, place: true, part: true, box: rail, on: !i })),
    (on) => {
      file.gone = on !== media;
    },
  ) as [El, El];
  const cursor: El = { name: "text Cursor", box: top };
  const { agent, click, uses, waits, pass, stage, piece } = page(media, words, file, cursor);
  const [nina, ...others] = [agent(), agent(), agent()] as [Actor<El>, ...Actor<El>[]];
  for (const el of [words, media]) click(nina, el);
  // A thing of theirs: where it goes, which is one field for both, and three steps with the file.
  const works = others.map((actor) => ({ actor, step: 0 }));
  for (const { actor } of works) stage.joins(actor, piece(media));
  let ms = 0;
  for (; ms < 8_000; ms += 100, pass(100)) {
    for (const work of works) {
      const { actor, step } = work;
      if (step % 4) {
        click(actor, file);
        uses(actor, file);
      } else if (waits(actor, cursor, "write")) continue;
      else {
        uses(actor, cursor);
        actor.wrote.add(cursor);
      }
      work.step++;
    }
    if (ms > 500 && !waits(nina, words)) break;
  }
  expect(ms).toBeLessThan(3_000);
});

test("of two that each need what the other has, the one that has waited longer goes on", () => {
  const { beach, waves, title } = editor();
  const [media, words] = tabs(
    ["Media", "Words"].map((name): El => ({ name: `tab ${name}`, place: true, part: true, box: { name: "rail" } })),
  ) as [El, El];
  const { agent, click, waits, uses, pass } = page(beach, waves, title, media, words);
  const [bia, theo] = [agent(), agent()];
  // Learned: of each two one is on at a time.
  for (const el of [waves, beach, words, media]) click(bia, el);
  click(theo, words);
  click(bia, beach);
  expect(waits(theo, waves)).toBe(true);
  expect(waits(bia, media)).toBe(false);
  pass(100);
  expect(waits(theo, waves)).toBe(true);
  expect(waits(bia, media)).toBe(true);
  expect(waits(theo, waves)).toBe(false);
  // Once she waits no more he is the one that is waited for.
  pass(200);
  uses(theo, words);
  expect(waits(bia, media)).toBe(true);
});

test("what one got back for a step it has yet to make is kept for that, and it has waited for it all along", () => {
  const { beach, waves, title } = editor();
  const [text, captions] = tabs(
    ["Text", "Captions"].map((name, i): El => ({ name: `tab ${name}`, place: true, part: true, on: !!i })),
  ) as [El, El];
  const [media, words] = tabs(
    ["Media", "Words"].map((name, i): El => ({ name: `button ${name}`, on: !!i })),
    (on) => {
      for (const tab of [text, captions]) tab.gone = on !== words;
    },
  ) as [El, El];
  const { agent, click, uses, waits, pass } = page(beach, waves, title, media, words, text, captions);
  const [bia, nina, lia] = [agent(), agent(), agent()];
  for (const el of [waves, beach, media, words, text, captions]) click(bia, el);
  click(nina, captions);
  pass(1_000);
  click(bia, media);
  // Nina's next step is on a clip, once she has her captions again: Bia is at both.
  for (let ms = 0; ms < 2_900; ms += 100, pass(100)) {
    uses(bia, media);
    expect(waits(nina, words)).toBe(true);
  }
  pass(400);
  click(bia, beach);
  click(nina, words, 800, true);
  expect(captions.on).toBe(true);
  expect(waits(nina, waves)).toBe(true);
  pass(600);
  expect(waits(lia, text)).toBe(true);
  // Six seconds in all are the most that anybody waits.
  for (let ms = 0; ms < 2_300; ms += 100, pass(100)) {
    uses(bia, beach);
    waits(nina, waves);
  }
  expect(waits(nina, waves)).toBe(false);
  // The panel she had back first is still hers as she gets the next thing back.
  click(nina, waves, 800, true);
  expect(waits(lia, media)).toBe(true);
});

test("one that goes on using what it selected keeps it until it is done, and what it does elsewhere keeps nothing", () => {
  // How long another one waits for the place, with this one at its steps on that.
  const waited = (on: "title" | "project") => {
    const { agent, click, uses, waits, pass, beach, waves, ...more } = editor();
    const [bia, theo] = [agent(), agent()];
    click(theo, waves);
    click(bia, beach);
    let ms = 0;
    for (; waits(theo, waves); ms += 100) {
      uses(bia, more[on]);
      pass(100);
    }
    return ms;
  };
  expect([waited("project"), waited("title")]).toEqual([500, 6_000]);
});

test("a line of a list that the page never marks has the place of what was selected before", () => {
  const { beach, waves, title } = editor();
  const list: El = { name: "list" };
  const captions = [1, 2, 3].map((n): El => ({ name: `button Edit caption ${n}`, box: list }));
  for (const el of captions)
    el.click = () => {
      beach.on = waves.on = false;
      title.holds = el.name;
    };
  const [first] = captions as [El];
  const { agent, click, lost, waits, stage, piece } = page(beach, waves, title, ...captions);
  const [nina, bia] = [agent(), agent()];
  click(bia, beach);
  click(nina, first);
  expect([lost(bia, title), waits(bia, beach)]).toEqual([beach.name, true]);
  click(bia, beach);
  expect([stage.displaced(nina, piece(title))?.el, waits(nina, first)]).toEqual([first, true]);
  // Its click was seen to select it, so that is done again for her.
  expect(lost(nina, title)).toBe(first.name);
});

test("what the page never marks is not clicked again where that adds something each time", () => {
  const { beach, waves, title } = editor();
  const presets = ["Big", "Small"].map((n): El => ({ name: `button Preset text ${n}`, box: { name: "list" } }));
  const [made]: El[] = [{ name: "button Select clip Your title", box: beach.box, gone: true }];
  for (const el of presets)
    el.click = () => {
      beach.on = waves.on = (made as El).gone = false;
      title.holds = el.name;
    };
  const { agent, click, lost } = page(beach, waves, made as El, title, ...presets);
  const [lia, bia] = [agent(), agent()];
  click(bia, beach);
  click(lia, presets[0] as El);
  click(bia, beach);
  expect(lost(lia, title)).toBeUndefined();
});

test("a new thing's panel begins as the page has it, whatever its agent had turned in another one's", () => {
  const [line, panel]: [El, El] = [{ name: "line" }, { name: "panel" }];
  const [text, move] = tabs(
    ["Text", "Move"].map((n) => ({ name: `tab ${n}`, box: panel, place: true, part: true, gone: true })),
  ) as [El, El];
  const field: El = { name: "text Words", box: panel, gone: true };
  const [one, two, song] = tabs(
    ["title One", "title Two", "song"].map((n) => ({ name: `button Select ${n}`, box: line, on: false })),
    (on) => {
      for (const el of [text, move, field]) el.gone = on === song;
      [text.on, move.on, field.holds] = [on !== song, false, on.name];
    },
  ) as [El, El, El];
  const { agent, click, lost } = page(one, two, song, text, move, field);
  const [lia, theo] = [agent(), agent()];
  click(lia, one);
  click(lia, move);
  click(theo, song);
  // Back at the first one it is that tab again, and of the second one she has seen none yet.
  click(lia, one, 400, true);
  expect(lost(lia, field)).toBe(move.name);
  click(lia, two);
  expect(lost(lia, field)).toBeUndefined();
});

test("a playhead and a menu that each thing has are not about what is selected", () => {
  const { beach, waves, title } = editor();
  const monitor: El = { name: "monitor" };
  const playhead: El = { name: "text Playhead", box: monitor, holds: "0:00" };
  const handles: El = { name: "button Resize", box: monitor, gone: true };
  const files = ["a", "b"].map(
    (n): El => ({ name: `button Actions for ${n}.mp4`, box: { name: "library" }, menu: true }),
  );
  const clip: El = { name: "button Clip", box: { name: "bar" }, menu: true };
  const add: El = { name: "menuitem Add", acts: true };
  const { agent, stage, click, lost, pass } = page(beach, waves, title, playhead, handles, clip, add, ...files);
  const [bia, theo] = [agent(), agent()];
  const [file] = files as [El];
  const selects = [beach.click, waves.click];
  beach.click = () => {
    selects[0]?.();
    handles.gone = false;
  };
  click(bia, beach);
  click(theo, waves);
  // The clip's handles are drawn next to the playhead, so nobody knows yet.
  expect([playhead, file, clip].map((el) => lost(bia, el))).toEqual([beach.name, beach.name, beach.name]);
  stage.writes(playhead, 0);
  playhead.holds = "3:25";
  pass(400);
  click(bia, file);
  click(bia, beach);
  click(theo, waves);
  expect([playhead, file, clip, title].map((el) => lost(bia, el))).toEqual([
    undefined,
    undefined,
    beach.name,
    beach.name,
  ]);
  // Neither is what stands in that menu once she has it open.
  expect(lost(bia, add)).toBe(beach.name);
  stage.opens(bia, { el: add, one: add, from: file, by: file.name }, true);
  expect(lost(bia, add)).toBeUndefined();
});

test("a panel that comes long after its click is that click's, and until then nobody takes its place", () => {
  const { beach, waves, title } = editor();
  const colour: El = { name: "button Colour", box: { name: "right" }, gone: true };
  // That its click also moves the playhead there shows nothing of the caption.
  const playhead: El = { name: "text Playhead", box: { name: "monitor" }, holds: "0:00" };
  const list: El = { name: "list" };
  const captions = [1, 2].map((n): El => ({ name: `button Edit caption ${n}`, box: list }));
  for (const el of captions)
    el.click = () => {
      beach.on = waves.on = false;
      playhead.holds = el.name;
    };
  const all = page(beach, waves, title, colour, playhead, ...captions);
  const { agent, click, waits, pass, stage, piece, settles } = all;
  const [nina, bia] = [agent(), agent()];
  const [first] = captions as [El];
  click(bia, beach, 0);
  click(nina, first, 900);
  pass(300);
  expect([waits(bia, beach), waits(bia, title, "write")]).toEqual([true, false]);
  expect(stage.resumes(nina, title)).toBe(false);
  colour.gone = false;
  expect([stage.resumes(bia, colour), stage.resumes(nina, colour)]).toEqual([false, true]);
  settles();
  stage.goesOn(nina, 300, 400, false, piece(colour));
  click(bia, beach);
  expect(stage.displaced(nina, piece(colour))?.el).toBe(first);
});

test("where the page says nothing of what is selected, a step on another's selection is stopped", () => {
  const field: El = { name: "text Nome", box: { name: "top" }, holds: "" };
  const clips = ["Cena 1", "Cena 2"].map((n): El => ({ name: `button ${n}`, box: { name: "left" } }));
  for (const clip of clips)
    clip.click = () => {
      field.holds = clip.name;
    };
  const { agent, click, stage, piece } = page(...clips, field);
  const [bia, theo] = [agent(), agent()];
  const [one, two] = clips as [El, El];
  click(bia, one);
  expect(stage.displaced(bia, piece(field))).toBeUndefined();
  click(theo, two);
  expect(stage.displaced(bia, piece(field))?.el).toBe(one);
  expect(stage.displaced(theo, piece(field))).toBeUndefined();
  click(bia, one);
  expect(stage.displaced(bia, piece(field))).toBeUndefined();
  // What it had selected left the page: nobody can select it again.
  click(theo, two);
  one.gone = true;
  expect(stage.displaced(bia, piece(field))).toBeUndefined();
});

test("drawn again after another of its name, a control is still the one it was, and the other what the click showed", () => {
  const [bass, melody]: El[] = [{ name: "bass" }, { name: "melody" }];
  const was: El = { name: "select Escala", box: melody };
  const [low, high]: El[] = [
    { ...was, box: bass, gone: true },
    { ...was, gone: true },
  ];
  const notes: El = { name: "button Notas", box: { name: "top" } };
  notes.click = () => {
    [was.gone, (low as El).gone, (high as El).gone] = [true, false, false];
  };
  const { agent, click } = page(notes, was, low as El, high as El);
  expect(click(agent(), notes)?.shown).toEqual([low as El]);
});

test("steps of a grid wait for nobody once two of them were seen on together", () => {
  const steps = ["Kick", "Snare"].flatMap((row) =>
    [1, 2, 3].map((n): El => ({ name: `button ${row}, step ${n}`, on: false })),
  );
  for (const el of steps)
    el.click = () => {
      el.on = !el.on;
    };
  const { agent, click, lost, waits, stage, piece } = page(...steps);
  const [otto, nina] = [agent(), agent()];
  click(otto, steps[0] as El);
  expect(waits(nina, steps[1] as El)).toBe(true);
  click(nina, steps[4] as El);
  expect(waits(nina, steps[1] as El)).toBe(false);
  expect(stage.isPlain(piece(steps[5] as El))).toBe(true);
  // One of them turned off again is nobody's place to go back to.
  click(nina, steps[0] as El);
  expect(lost(otto, steps[2] as El)).toBeUndefined();
});

test("a note that also lights its own row's is a step of the grid all the same", () => {
  const note = (n: number): El => ({ name: `checkbox C4, step ${n}`, on: false });
  const row = (n: number): El => ({ name: `checkbox Melody, step ${n}`, on: false });
  const [first, second, row1, row2] = [note(1), note(2), row(1), row(2)];
  for (const [el, all] of [
    [first, row1],
    [second, row2],
  ] as const)
    el.click = () => {
      el.on = all.on = !el.on;
    };
  const { agent, click, stage, piece } = page(first, second, row1, row2);
  const [nina, bia] = [agent(), agent()];
  click(nina, first);
  click(bia, second);
  expect(stage.isPlain(piece(note(3)))).toBe(true);
});

test("whoever only saw a tab on goes on in it, and a setting another agent chose stays", () => {
  const grid: El = { name: "grid" };
  const kick: El = { name: "button Kick, step 1", box: grid, on: false };
  const patterns = tabs([
    { name: "button Pattern A", on: true, place: true },
    { name: "button Pattern B", on: false, place: true },
  ]);
  const kits = tabs([
    { name: "button Acoustic", on: true },
    { name: "button 808", on: false },
  ]);
  const { agent, click, lost } = page(...patterns, ...kits, kick);
  const [otto, theo] = [agent(), agent()];
  click(theo, kits[1] as El);
  expect(lost(otto, kick)).toBeUndefined();
  click(theo, patterns[1] as El);
  expect(lost(otto, kick)).toBe("button Pattern A");
  expect(lost(theo, kick)).toBeUndefined();
});

test("a pattern that a button of the page brings on is a place, and the notes that go with it are none", () => {
  const grid: El = { name: "grid" };
  // Each says that it is pressed and ends in a number, as a page of a list would.
  const steps = [1, 2, 3, 4, 5, 6].map(
    (n): El => ({ name: `button Snare, step ${n}`, box: grid, on: n < 3, place: true }),
  );
  const [, , third, fourth] = steps as [El, El, El, El];
  const [a, b] = tabs(
    [
      { name: "button Pattern A", on: true, place: true },
      { name: "button Pattern B", on: false, place: true, gone: true },
    ],
    // The other pattern has a fill, and this one its two steps.
    (on) => {
      for (const [i, el] of steps.entries()) el.on = i < 2 || on === b;
    },
  ) as [El, El];
  const fill: El = { name: "button Fill" };
  fill.click = () => {
    b.gone = false;
    b.click?.();
  };
  const { agent, click, lost, stage, piece } = page(a, b, fill, ...steps);
  const [otto, nina] = [agent(), agent()];
  click(otto, fill);
  // Nina saw the first one on: her next step is in there, and Otto's in his.
  expect([lost(nina, third), lost(otto, third)]).toEqual(["button Pattern A", undefined]);
  click(nina, a);
  expect([lost(nina, third), lost(otto, third)]).toEqual([undefined, "button Pattern B"]);
  // Something new to do begins with the page as it is.
  stage.begins(otto);
  expect(lost(otto, third)).toBeUndefined();
  // Four went off with it, which says nothing of what a click on one does.
  expect(stage.isOne(piece(fourth))).toBe(false);
  expect(stage.isOne(piece(b))).toBe(true);
});

test("an item that comes selected is where its maker is, and a field just written is left alone", () => {
  const { agent, click, lost, waits, stage, title, beach, ...more } = editor();
  const [lia, bia] = [agent(), agent()];
  click(bia, beach);
  const add: El = { name: "button Add text" };
  const text: El = { name: "button Select clip Text", box: beach.box, gone: true };
  const playhead: El = { name: "text Playhead", box: more.project.box, holds: "0" };
  const all = page(beach, title, add, text, playhead);
  const [nina, otto] = [all.agent(), all.agent()];
  all.click(otto, beach);
  add.click = () => {
    text.gone = false;
    text.on = true;
    beach.on = false;
    title.holds = "Text";
  };
  all.click(nina, add);
  expect(all.lost(otto, title)).toBe(beach.name);
  beach.click = () => {
    beach.on = true;
    text.on = false;
  };
  all.pass(1_000);
  all.click(otto, beach);
  expect(all.lost(nina, title)).toBe("button Select clip Text");
  otto.wrote.add(playhead);
  expect(all.waits(nina, playhead, "write")).toBe(true);
  all.stage.goesOn(otto, 1_000, 0);
  expect(all.waits(nina, playhead, "write")).toBe(false);
  expect([lost(lia, title), waits(lia, title), stage.pending]).toEqual([undefined, false, false]);
});

test("what one wrote before it waits for a colleague keeps nobody, and is not forgotten until its steps are over", () => {
  const { agent, stage, waits, project } = editor();
  const [nina, otto] = [agent(), agent()];
  nina.wrote.add(project);
  stage.goesOn(nina, 0, 0, false, undefined, true);
  expect([waits(otto, project, "write"), nina.wrote.has(project)]).toEqual([false, true]);
  stage.goesOn(nina, 0, 0);
  expect(nina.wrote.has(project)).toBe(false);
});

test("a tab got back for what one is to add keeps what one wrote for it, whatever a colleague's clip does meanwhile", () => {
  const { beach, waves, project: playhead } = editor();
  const [titles, captions] = tabs(
    ["Titles", "Captions"].map((name) => ({ name: `tab ${name}`, place: true, part: true, box: { name: "side" } })),
  ) as [El, El];
  const half: El = { name: "button Select clip beach.mp4 2", box: beach.box, gone: true };
  const { agent, click, stage } = page(beach, half, waves, playhead, titles, captions);
  const [lia, nina] = [agent(), agent()];
  beach.on = true;
  click(lia, titles);
  lia.wrote.add(playhead);
  click(nina, captions);
  const turn = titles.click;
  titles.click = () => {
    turn?.();
    [beach.on, half.on, half.gone] = [false, true, false];
  };
  stage.goesOn(nina, 0, 0);
  click(lia, titles, 400, true);
  expect(lia.wrote.has(playhead)).toBe(true);
});

test("a field for all holds what one wrote until that one has used it, and who came first is next", () => {
  const { beach, waves, title } = editor();
  const [playhead, menu]: [El, El] = [
    { name: "text Playhead", box: { name: "monitor" } },
    { name: "menu", gone: true },
  ];
  const add: El = { name: "menuitem Add", box: menu, acts: true, gone: true };
  const file: El = { name: "button Actions for file.mp4", box: { name: "library" } };
  const show = (on: boolean) => {
    menu.gone = add.gone = !on;
  };
  file.click = () => show(true);
  add.click = () => show(false);
  const { agent, click, waits, pass, stage, piece } = page(beach, waves, title, playhead, add, file);
  const [bia, theo, lia] = [agent(), agent(), agent()];
  // She lost her clip to him, which says nothing of what she writes elsewhere.
  click(bia, beach);
  click(theo, waves);
  const asks = (actor: Actor<El>) => waits(actor, playhead, "write");
  bia.wrote.add(playhead);
  expect(asks(theo)).toBe(true);
  pass(100);
  expect([asks(lia), asks(theo)]).toEqual([true, true]);
  // The menu covers the page for him too, who gets nowhere before her.
  const adds = () => {
    click(bia, file);
    stage.opens(bia, { el: menu, one: add, from: file, by: file.name, covers: piece(file).family }, true);
    click(bia, add);
  };
  adds();
  expect([asks(lia), asks(theo)]).toEqual([true, false]);
  expect(waits(bia, file)).toBe(false);
  // He has to wait for something else before he can use it: she needn't, since he can write it again.
  stage.goesOn(theo, 200, 400);
  theo.wrote.add(playhead);
  expect(asks(lia)).toBe(true);
  click(bia, beach);
  expect([waits(theo, waves), asks(lia)]).toEqual([true, false]);
});

test("a playhead that goes with what one selects is a field for all, and how that is set isn't", () => {
  const [list, panel]: [El, El] = [{ name: "list" }, { name: "panel" }];
  const playhead: El = { name: "text Playhead", box: { name: "monitor" }, holds: "0:00" };
  const font: El = { name: "text Font", box: panel };
  const set = [font, { name: "text Size", box: panel }, { name: "text Color", box: panel }];
  const [first, second] = tabs(
    [1, 2].map((n) => ({ name: `button Line ${n}`, box: list, on: false })),
    (on) => {
      for (const el of [playhead, ...set]) el.holds = on.name;
    },
  ) as [El, El];
  const { stage, piece, agent, click } = page(first, second, playhead, ...set);
  const [nina, theo] = [agent(), agent()];
  const isForAll = () => [playhead, font].map((el) => stage.isForAll(nina, piece(el)));
  click(nina, first);
  expect(isForAll()).toEqual([true, false]);
  // It says where his line is by now.
  click(theo, second);
  expect(isForAll()).toEqual([false, false]);
});

test("a playhead that a line moves, and a clip leaves as it was written, says how neither is set", () => {
  const { beach, waves, title } = editor();
  const playhead: El = { name: "text Playhead", box: { name: "monitor" }, holds: "0:00" };
  const lines = [1, 2].map((n): El => ({ name: `button Line ${n}`, box: { name: "captions" } }));
  for (const line of lines)
    line.click = () => {
      beach.on = waves.on = false;
      playhead.holds = title.holds = line.name;
    };
  const { stage, piece, agent, click, pass } = page(beach, waves, title, playhead, ...lines);
  const [bia, nina] = [agent(), agent()];
  const isShared = () => [playhead, title].map((el) => stage.isShared(piece(el)));
  click(bia, beach);
  stage.writes(playhead, 0);
  playhead.holds = "3:25";
  pass(400);
  click(bia, waves);
  expect(isShared()).toEqual([false, false]);
  click(nina, lines[0] as El);
  expect(isShared()).toEqual([true, false]);
});

test("what somebody writes while the page answers a click is no doing of that click", () => {
  const { beach, waves, title } = editor();
  const playhead: El = { name: "text Playhead", box: { name: "monitor" }, holds: "0:00" };
  const { stage, piece, agent, click } = page(beach, waves, title, playhead);
  const [bia, theo] = [agent(), agent()];
  const selects = beach.click;
  beach.click = () => {
    selects?.();
    stage.writes(playhead, 0);
    playhead.holds = "3:25";
  };
  click(bia, beach);
  click(theo, waves);
  // Her clip is no longer the one that is selected, and what she writes there still goes for what she does next.
  expect(stage.isForAll(bia, piece(playhead))).toBe(true);
  expect(stage.isForAll(bia, piece(title))).toBe(false);
});

test("a part an agent only saw open is kept for it while it works, not once all it has left is to look", () => {
  const tune: El = { name: "button Notes melody", on: true };
  const bass: El = { name: "button Notes bass" };
  const { agent, stage, waits } = page(tune, bass);
  const [nina, theo] = [agent(), agent()];
  stage.goesOn(nina, 0, 900);
  expect(waits(theo, bass)).toBe(true);
  stage.goesOn(nina, 0, 900, true);
  expect(waits(theo, bass)).toBe(false);
});

test("a menu is open for whoever opened it until its steps are over", () => {
  const menu: El = { name: "menu" };
  const copy: El = { name: "menuitem Copy", box: menu };
  const save: El = { name: "button Save" };
  const more: El = { name: "button More" };
  const { agent, stage, waits, pass } = page(copy, save, more);
  const [bia, theo] = [agent(), agent()];
  stage.opens(bia, { el: menu, one: copy, from: more, by: more.name }, true);
  stage.goesOn(bia, 0, 400);
  expect([waits(theo, save), waits(theo, copy)]).toEqual([true, false]);
  pass(500);
  expect(waits(theo, save)).toBe(false);
});

test("a menu is no place of whoever saw it open, and what was chosen in one is nobody's selection", () => {
  const [bar, layer, panel]: El[] = [{ name: "bar" }, { name: "layer" }, { name: "panel" }];
  const menu: El = { name: "button Clip", box: bar, menu: true };
  const field: El = { name: "text Length", box: panel, holds: "5" };
  const show = (on: boolean) => {
    menu.on = on;
    for (const item of items) item.gone = !on;
  };
  const items: El[] = ["Split", "Trim end"].map((n) => ({ name: `menuitem ${n}`, box: layer, acts: true, gone: true }));
  const [split, trim] = items as [El, El];
  for (const item of items)
    item.click = () => {
      show(false);
      field.holds = String(item.name.length);
    };
  menu.click = () => show(!menu.on);
  const { agent, stage, click, lost, piece, pass } = page(menu, ...items, field);
  const lia = agent();
  click(lia, menu);
  const otto = agent();
  click(lia, trim);
  // It saw it open, and another one's choice closed it.
  expect(lost(otto, field)).toBeUndefined();
  pass(1_000);
  click(otto, menu);
  click(otto, split);
  // Its own choice there is done with, whatever another one chooses.
  expect([lost(lia, field), stage.displaced(lia, piece(field))]).toEqual([undefined, undefined]);
  // Closed by somebody else before its choice, it is opened again for what is in there and for nothing else.
  click(lia, menu);
  const shut: El = { name: "button Help", box: bar, click: () => show(false) };
  click(otto, shut);
  expect([lost(lia, field), stage.held(lia)]).toEqual([undefined, undefined]);
  expect(stage.held(lia, piece(menu))?.el.name).toBe("button Clip");
});

test("what a button added is what its agent goes back to, and the button that added it is left alone", () => {
  const [left, line, panel]: El[] = [{ name: "left" }, { name: "line" }, { name: "panel" }];
  const text: El = { name: "text Words", box: panel, gone: true };
  const [clip, title]: El[] = ["beach.mp4", "New title"].map((n) => ({ name: `button Select ${n}`, box: line }));
  const [preset, intro]: El[] = [
    { name: "button Big title", box: left },
    { name: "tab Intro", box: left, gone: true },
  ];
  const add: El = { name: "button Titles", box: line };
  if (!clip || !title || !preset || !intro) throw new Error("no page");
  const select = (one: El) => {
    for (const el of [clip, title]) el.on = el === one;
    // The page marks the preset too, for as long as a title of its kind is selected.
    preset.on = one === title;
    text.gone = one !== title;
  };
  Object.assign(title, { gone: true, click: () => select(title) });
  clip.click = () => select(clip);
  preset.click = () => {
    title.gone = false;
    select(title);
  };
  const show = (on: boolean) => {
    add.on = on;
    intro.on = on;
    intro.gone = !on;
  };
  add.click = () => show(true);
  const help: El = { name: "button Help", box: line, click: () => show(false) };
  const { agent, stage, click, lost, piece } = page(clip, title, preset, intro, text, add, help);
  const [nina, otto] = [agent(), agent()];
  click(nina, preset);
  click(otto, clip);
  expect([lost(nina, help), stage.held(nina, piece(preset))]).toEqual([title.name, undefined]);
  expect(stage.own(nina)?.name).toBe(title.name);
  // What a panel begins with goes and comes with it: that one is opened again.
  click(nina, add);
  click(otto, help);
  expect(stage.held(nina)?.el.name).toBe(add.name);
});

test("of all that comes on with what a button added, its agent goes back to the thing and to none of its settings", () => {
  const root: El = { name: "root" };
  const [line, panel, preview]: El[] = [
    { name: "line", box: root },
    { name: "panel", box: root },
    { name: "preview", box: root },
  ];
  const setting = (name: string, box?: El): El => ({ name, box, gone: true });
  const [center, left] = [setting("button Align center", panel), setting("button Align left", panel)];
  const begins = { ...setting("tab Text", panel), place: true, part: true };
  const settings = [center, left, setting("button Lock ratio", preview), begins];
  const words = setting("text Words", panel);
  const items: El[] = ["clip beach.mp4", "title Hello", "title Bye"].map((n) => ({
    name: `button Select ${n}`,
    box: line,
    gone: n.startsWith("title"),
  }));
  const [clip, hello, bye] = items as [El, El, El];
  // A title added later has a track of its own, whose lock is drawn next to it.
  const lock = setting("button Lock track", line);
  const select = (one?: El) => {
    for (const el of items) el.on = el === one;
    for (const el of [...settings, words]) el.gone = !one || one === clip;
    for (const el of settings) el.on = !el.gone && el !== (one === bye ? center : left);
  };
  for (const el of items) el.click = () => select(el);
  const adds = (item: El, name: string): El => ({
    name,
    box: root,
    click: () => {
      item.gone = false;
      lock.gone = item !== bye;
      select(item);
    },
  });
  const [add, other] = [adds(hello, "button Big title"), adds(bye, "button Small title")];
  for (const [first, next] of [
    [clip, clip],
    [clip, other],
    [undefined, clip],
    [undefined, other],
  ] as [El | undefined, El][]) {
    for (const item of [hello, bye, lock]) item.gone = true;
    select(first);
    const { agent, stage, click, lost } = page(...items, ...settings, words, lock, add, other);
    const [nina, lia] = [agent(), agent()];
    click(nina, add);
    // The panel is gone, or it is there with somebody else's title, which is aligned in another way.
    click(lia, next);
    expect([lost(nina, words), stage.held(nina)?.el.name]).toEqual([hello.name, hello.name]);
    hello.gone = true;
    expect(stage.held(nina)).toBeUndefined();
  }
});

test("a place taken again right after it was had back is had again, and kept", () => {
  const { agent, stage, click, waits, pass, beach, waves } = editor();
  const [bia, theo] = [agent(), agent()];
  const both = [
    [bia, beach],
    [theo, waves],
  ] as const;
  pass(100);
  for (const [actor, clip] of both) click(actor, clip);
  pass(2_000);
  click(bia, beach);
  expect(stage.lostSince(bia, beach, 2_100)).toBe(false);
  pass(300);
  click(theo, waves);
  expect(stage.lostSince(bia, beach, 2_100)).toBe(true);
  // It had the place long ago too, which is no reason to wait less for it now.
  click(bia, beach, 5_000);
  expect(waits(theo, waves)).toBe(true);
  pass(900);
  expect(waits(theo, waves)).toBe(true);
  pass(4_200);
  expect(waits(theo, waves)).toBe(false);
});

test("of several that open the same, each agent goes back to the one it clicked", () => {
  const [line, panel]: El[] = [{ name: "line" }, { name: "panel" }];
  const words: El = { name: "text Words", box: panel, gone: true };
  const titles = tabs(
    [1, 2].map((): El => ({ name: "button Select title", box: line, on: false })),
    () => {
      words.gone = false;
    },
  ) as [El, El];
  const cuts = [1, 2].map((n): El => ({ name: `button Cut ${n}`, box: line, menu: true })) as [El, El];
  const { agent, stage, click, piece } = page(...titles, ...cuts, words);
  const [nina, lia] = [agent(), agent()];
  click(nina, titles[0]);
  click(lia, titles[1]);
  expect(stage.held(nina, piece(titles[1]))?.el).toBe(titles[0]);
  expect(stage.held(lia, piece(titles[0]))).toBeUndefined();
  // The page never says that a cut is on. A click on it only shows its menu.
  for (const cut of cuts) click(nina, cut);
  expect(stage.held(nina, piece(cuts[0]))?.el).toBe(cuts[1]);
  expect(stage.held(lia, piece(cuts[0]))).toBeUndefined();
});

test("what leaves nothing selected, or covers the page, waits for whoever is at a place", () => {
  const { beach, waves, title } = editor();
  const [bar, layer]: El[] = [{ name: "bar" }, { name: "layer" }];
  const fade: El = { name: "menuitem Fade", box: layer, acts: true, gone: true };
  const [cut, close, other]: El[] = ["button Cut 1", "button Close", "button Cut 2"].map((name) => ({
    name,
    box: bar,
  }));
  if (!cut || !close || !other) throw new Error("no page");
  const clear = () => {
    beach.on = false;
    fade.gone = true;
  };
  [fade.click, close.click] = [clear, clear];
  cut.click = () => {
    fade.gone = false;
  };
  const all = page(beach, waves, title, fade, cut, close, other);
  const [dev, otto] = [all.agent(), all.agent()];
  all.click(dev, beach);
  expect([all.waits(otto, close), all.waits(otto, cut)]).toEqual([false, false]);
  all.click(otto, close);
  all.pass(1_000);
  all.click(dev, beach, 5_000);
  all.click(otto, cut);
  all.stage.opens(otto, { el: layer as El, one: fade, from: cut, by: cut.name, covers: all.piece(cut).family }, true);
  // Nobody goes on until its menu closes, so it waits for nobody in there.
  expect([all.waits(otto, close), all.waits(otto, fade)]).toEqual([true, false]);
  fade.gone = (layer as El).gone = true;
  expect(all.waits(otto, other)).toBe(true);
});

test("the tab a panel begins with is had back with the thing it is about, and never by another tab", () => {
  const [line, panel]: El[] = [{ name: "line" }, { name: "panel" }];
  const [clip, title]: El[] = ["clip beach.mp4", "title Hello"].map((n) => ({ name: `button Select ${n}`, box: line }));
  if (!clip || !title) throw new Error("no page");
  // The page has one element for the first tab, whatever is selected.
  const [first, second]: El[] = [
    { name: "tab Video", box: panel, place: true, part: true, gone: true },
    { name: "tab Text", box: panel, place: true, part: true, gone: true },
  ];
  const field: El = { name: "text Saturation", box: panel, gone: true };
  const select = (one: El) => {
    [clip.on, title.on] = [one === clip, one === title];
    Object.assign(first as El, { gone: false, on: one === clip, name: one === clip ? "tab Video" : "tab Transform" });
    Object.assign(second as El, { gone: one === clip, on: one === title });
    field.gone = one !== clip;
  };
  clip.click = () => select(clip);
  title.click = () => select(title);
  const { agent, stage, click, lost } = page(clip, title, first as El, second as El, field);
  const [bia, nina] = [agent(), agent()];
  click(bia, clip);
  click(nina, title);
  // To select something else she needs none of it back.
  expect(lost(bia, clip)).toBeUndefined();
  expect(lost(bia, field)).toBe(clip.name);
  expect(stage.held(bia)?.el).toBe(clip);
});

test("a field a colleague wrote in is guarded only when something it changes with was chosen since", () => {
  const { agent, stage, click, pass, piece, beach, waves, title, project } = editor();
  const [bia, theo] = [agent(), agent()];
  const turned = (el: El) => stage.turned(bia, piece(el), 500);
  click(theo, beach);
  pass(1_000);
  expect([turned(title), turned(project)]).toEqual([false, false]);
  click(theo, waves);
  // Which clip is selected says whose title that is, and nothing of the project's name.
  expect([turned(title), turned(project)]).toEqual([true, false]);
  expect(stage.turned(theo, piece(title), 500)).toBe(false);
});

test("what a field holds is about what its writer had chosen, not about what others opened meanwhile", () => {
  // What a click on a cut changes nobody can tell: it shows nothing.
  const [cut, other] = tabs(["Corte 1", "Corte 2"].map((n) => ({ name: `button ${n}`, on: false }))) as [El, El];
  const cursor: El = { name: "text Cursor", holds: "0" };
  const { agent, stage, click, pass, piece } = page(cut, other, cursor);
  const [mel, nina, otto] = [agent(), agent(), agent()];
  const turned = (wrote?: { by: Actor<El>; at: number }) => stage.turned(mel, piece(cursor), 50, wrote);
  pass(100);
  click(otto, cut);
  expect(turned()).toBe(true);
  // Before the click or after it, what stands there is what she put there.
  expect([turned({ by: nina, at: 60 }), turned({ by: nina, at: 200 })]).toEqual([false, false]);
  // What he wrote before he chose that is about something else. After it, it may be about that.
  expect([turned({ by: otto, at: 60 }), turned({ by: otto, at: 200 })]).toEqual([false, true]);
});

test("a field that changes with what somebody selected is that one's, whoever wrote in it", () => {
  const { agent, stage, click, pass, piece, waves, title } = editor();
  const [mel, nina, otto] = [agent(), agent(), agent()];
  pass(100);
  click(otto, waves);
  expect(stage.turned(mel, piece(title), 50, { by: nina, at: 200 })).toBe(true);
});

test("a click that only takes away what was selected chose nothing that a field could be about", () => {
  const [clip, other, name] = [
    { name: "button Select clip beach.mp4", on: false },
    { name: "button Select clip waves.mp4", on: false },
    { name: "text Projeto", holds: "Maré" },
  ] as [El, El, El];
  const remove: El = {
    name: "button Delete",
    click: () => {
      clip.on = false;
      clip.gone = true;
    },
  };
  const { agent, stage, click, pass, piece } = page(...tabs([clip, other]), remove, name);
  const [bia, theo] = [agent(), agent()];
  click(theo, clip);
  pass(100);
  click(theo, remove);
  expect(stage.turned(bia, piece(name), 50)).toBe(false);
  // Of what selects another, nobody knows yet what changes with it.
  click(theo, other);
  expect(stage.turned(bia, piece(name), 50)).toBe(true);
});

test("a box that a click outside closes is waited for from then on, and one that stays never is", () => {
  const box: El = { name: "box" };
  const tom: El = { name: "button Tom", box };
  const step: El = { name: "checkbox Step" };
  const from: El = { name: "button Add" };
  const { agent, stage, waits, pass } = page(box, tom, step, from);
  const [lia, otto] = [agent(), agent()];
  const opens = (by: string) => {
    box.gone = tom.gone = false;
    stage.opens(lia, { el: box, one: tom, from, by }, false);
    pass(200);
    stage.goesOn(lia, 0, 2_000);
  };
  opens("button Add track");
  expect(waits(otto, step)).toBe(false);
  stage.clicked(otto, step, 200);
  box.gone = tom.gone = true;
  expect(waits(otto, step)).toBe(false);
  opens("button Add track");
  expect([waits(otto, step), waits(otto, tom)]).toEqual([true, false]);
  opens("button Notes");
  stage.clicked(otto, step, 600);
  pass(200);
  expect(waits(otto, step)).toBe(false);
  // The one who opened it closed it: that says nothing of a click outside it.
  stage.clicked(otto, step, 800);
  stage.clicked(lia, tom, 810);
  box.gone = tom.gone = true;
  waits(otto, step);
  opens("button Notes");
  expect(waits(otto, step)).toBe(false);
  // Nor does a page that only drew it again.
  stage.clicked(otto, step, 1_000);
  box.gone = true;
  pass(200);
  waits(otto, step);
  opens("button Notes");
  expect(waits(otto, step)).toBe(false);
});

test("the page has answered a click once it changed and stayed still, and a silent one soon", () => {
  const { stage, agent, piece, beach } = editor();
  const bia = agent();
  const none = { on: new Set<El>(), controls: new Map() };
  stage.clicks(bia, piece(beach), none, 0, 7);
  expect([10, 89, 90].map((at) => stage.settling(at, 7))).toEqual([true, true, false]);
  stage.clicks(bia, piece(beach), none, 0, 7);
  expect([stage.settling(10, 8), stage.settling(35, 9), stage.settling(50, 9)]).toEqual([true, true, true]);
  expect(stage.settling(66, 9)).toBe(false);
  stage.clicks(bia, piece(beach), none, 0, 7);
  expect(Array.from({ length: 41 }, (_, i) => stage.settling(i * 10, i)).lastIndexOf(true)).toBe(39);
});
