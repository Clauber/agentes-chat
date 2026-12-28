import { expect, test } from "bun:test";
import { badStep, spelledOut } from "../src/browser-device";
import { isScript, readScript, saidTo, saidToAll, scriptOf, spotIn } from "../src/browser-script";

const steps = (text: string) => readScript(text).steps;

test("each line is one action on the control it names", () => {
  expect(
    steps(`click Add text
set Título = Verão na praia
press Enter
click Mute @ Bass
double Scene 2
set e12 = 80
press ArrowDown @ Layers
wait Saved
read Side panel
scroll 600
say Lower here, Theo @ Notes @ Bass
say Done
open https://example.com/a?b=1
screenshot`),
  ).toEqual([
    { action: "click", on: "Add text" },
    { action: "set", on: "Título", text: "Verão na praia" },
    { action: "press", key: "Enter" },
    { action: "click", on: "Mute", in: "Bass" },
    { action: "double_click", on: "Scene 2" },
    { action: "set", ref: "e12", text: "80" },
    { action: "press", key: "ArrowDown", on: "Layers" },
    { action: "wait", text: "Saved" },
    { action: "read", on: "Side panel" },
    { action: "scroll", pixels: 600 },
    { action: "say", text: "Lower here, Theo", on: "Notes", in: "Bass" },
    { action: "say", text: "Done" },
    { action: "open", url: "https://example.com/a?b=1" },
    { action: "screenshot" },
  ]);
});

test("a name that starts like a verb, or a line with no verb, is a control to click", () => {
  expect(steps("Select clip beach.mp4\nClose panel\nOpen project\ntab Audio\nKick, step 3").map((s) => s.on)).toEqual([
    "Select clip beach.mp4",
    "Close panel",
    "Open project",
    "tab Audio",
    "Kick, step 3",
  ]);
  expect(steps("select Category = Home\nclose")).toEqual([
    { action: "set", on: "Category", text: "Home" },
    { action: "close" },
  ]);
});

test("words of the page are marked from the first to the last, and only quotes tell them from a control", () => {
  expect(
    steps(`select text "Sam, the last" to "ends to end."
select the text from “Good morning” to “all”
select text "ten minutes"
select Text color to white
select text tool`),
  ).toEqual([
    { action: "mark", on: "Sam, the last", to: "ends to end." },
    { action: "mark", on: "Good morning", to: "all" },
    { action: "mark", on: "ten minutes", to: "ten minutes" },
    { action: "set", on: "Text color", text: "white" },
    { action: "click", on: "select text tool" },
  ]);
});

test("more goes at the end of a text, and only the words that are quoted are changed in it", () => {
  const code = `$bells: s("{sleigh}*4") // soft
  .gain(.5)

$bass: note("c2 = g2")`;
  expect(
    steps(`add Notes = Buy milk
append editor @ Song = """
${code}
"""
replace ".gain(.5)" = .gain(.35)
replace “Good morning” @ Notes with Good evening
replace "$bass: note" to "g2" @ editor = """$bass: note("c2")
  .lpf(900)"""
replace \`s("a = b")\` = \`s("c d")\`
replace "all of it" =
replace "${"A".repeat(200)}." = B
replace "s(\\"hh\\").gain(" to "color(\\"red\\")" = "s(\\"cp\\"),"
replace "the "old" way" to "a "new" one" @ Notes = Both`),
  ).toEqual([
    { action: "add", on: "Notes", text: "Buy milk" },
    { action: "add", on: "editor", in: "Song", text: code },
    { action: "replace", on: ".gain(.5)", text: ".gain(.35)" },
    { action: "replace", on: "Good morning", in: "Notes", text: "Good evening" },
    { action: "replace", on: "$bass: note", to: "g2", in: "editor", text: '$bass: note("c2")\n  .lpf(900)' },
    { action: "replace", on: 's("a = b")', text: 's("c d")' },
    { action: "replace", on: "all of it", text: "" },
    { action: "replace", on: "A".repeat(120), to: `${"A".repeat(119)}.`, text: "B" },
    { action: "replace", on: 's("hh").gain(', to: 'color("red")', text: 's("cp"),' },
    { action: "replace", on: 'the "old" way', to: 'a "new" one', in: "Notes", text: "Both" },
  ]);
  expect(readScript('replace "Good morning"').bad?.why).toContain('replace "OLD WORDS" = new words');
  // In quotes, over lines of its own, with quotes of its own in it.
  expect(
    steps(`replace "$up: s("bd")" @ editor = "$up: s("bd hh")
  .gain(.5)"
set Notes = "One

two"
replace "up(\\"a\\",
  2)" = "up(3,
  4)"
replace "x(\`<a>\`)" to "y" = x(\`<~
  [a b]>\`).z
set Screen = "15.6
click Save`),
  ).toEqual([
    { action: "replace", on: '$up: s("bd")', in: "editor", text: '$up: s("bd hh")\n  .gain(.5)' },
    { action: "set", on: "Notes", text: "One\n\ntwo" },
    { action: "replace", on: 'up("a",\n  2)', text: "up(3,\n  4)" },
    { action: "replace", on: "x(`<a>`)", to: "y", text: "x(`<~\n  [a b]>`).z" },
    { action: "set", on: "Screen", text: '"15.6' },
    { action: "click", on: "Save" },
  ]);
  // Words are added at the end by themselves, with no key pressed first. Another key would act at the caret.
  expect(steps("click editor\npress Control+End\nadd editor = more")).toEqual([
    { action: "click", on: "editor" },
    { action: "add", on: "editor", text: "more" },
  ]);
  expect(readScript("click editor\npress End\npress Enter").bad?.line).toBe("press End");
  // Buttons are called so too.
  const names = ["Add item to cart", "Add to list: Friday", "Replace media"];
  expect(steps(names.join("\n"))).toEqual(names.map((on) => ({ action: "click", on })));
});

test("a text is typed as it was written, and a quote or a backtick in it takes no line after it", () => {
  const code = String.raw`print("a\n")
  path = "C:\new\table"`;
  expect(
    steps(`set Code = """
${code}
  """
set Path = """C:\\new\\table"""
set Note = """He said "hi"."""
set Reply = """He said "hi""""
set Title = """"Opening hours""""
set Empty = """"""
set Lines = One\\nTwo
set Quoted = "print('a\\n')
print('b')"
replace """a "b""" @ Code = """c\\d"""
set Width = 15.6" and the \` key
click Save
set Height = "12
click Publish`),
  ).toEqual([
    { action: "set", on: "Code", text: code },
    { action: "set", on: "Path", text: String.raw`C:\new\table` },
    { action: "set", on: "Note", text: 'He said "hi".' },
    { action: "set", on: "Reply", text: 'He said "hi"' },
    { action: "set", on: "Title", text: '"Opening hours"' },
    { action: "set", on: "Empty", text: "" },
    { action: "set", on: "Lines", text: "One\nTwo" },
    { action: "set", on: "Quoted", text: "print('a\\n')\nprint('b')" },
    { action: "replace", on: 'a "b', in: "Code", text: String.raw`c\d` },
    { action: "set", on: "Width", text: '15.6" and the ` key' },
    { action: "click", on: "Save" },
    { action: "set", on: "Height", text: '"12' },
    { action: "click", on: "Publish" },
  ]);
  expect(steps(`set Notes: """\na = b\n"""\nset Cell = print("""hi""")`)).toEqual([
    { action: "set", on: "Notes", text: "a = b" },
    { action: "set", on: "Cell", text: 'print("""hi""")' },
  ]);
  // Where a line holds no text to be typed, the marks are as good as quotes.
  expect(
    steps('click """Save""" @ """Opening\nhours"""\nsay """Done""" @ Notes\n# Between """ marks\nwait """Saved"""'),
  ).toEqual([
    { action: "click", on: "Save", in: "Opening hours" },
    { action: "say", text: "Done", on: "Notes" },
    { action: "wait", text: "Saved" },
  ]);
});

test('a text with """ of its own is never typed in part, nor its lines done: its agent hears how to write it', () => {
  const comments = [
    '    """Doubles it."""',
    '    """Doubles it.\n\n    Twice.\n    """',
    '    """\n    Doubles it.\n    """',
  ];
  for (const comment of comments) {
    const code = `def f(x):\n${comment}\n    return x * 2`;
    for (const start of ["set Cell = ", "add Cell = ", 'replace "old words" = ']) {
      const whole = `click Edit\n${start}"""\n${code}\n"""\nclick Run\n`;
      const { steps: done, bad } = readScript(whole);
      expect(done).toEqual([{ action: "click", on: "Edit" }]);
      expect(bad?.why).toContain("Write ''' in their place");
      for (let at = 0; at < whole.length; at++)
        expect(readScript(whole.slice(0, at), true).steps.length).toBeLessThan(2);
    }
  }
  // Marks set in by a step's side end a text all the same.
  expect(steps('set A = """\n  one\n  """\n  click Save')).toEqual([
    { action: "set", on: "A", text: "  one" },
    { action: "click", on: "Save" },
  ]);
});

test("a thing is dragged from one place to another, each a name, an edge or a point", () => {
  expect(
    steps(`drag Card 12 @ To do to Done
drag from right edge of Intro @ Titles to left edge of Beach
drag Welcome to the shop to 518,630
click 231,630`),
  ).toEqual([
    { action: "drag", on: "Card 12", in: "To do", to: "Done" },
    { action: "drag", on: "right edge of Intro", in: "Titles", to: "left edge of Beach" },
    { action: "drag", on: "Welcome to the shop", to: "518,630" },
    { action: "click", on: "231,630" },
  ]);
  expect(readScript("drag Card 12 right by 40").bad?.why).toContain("drag FROM to TO");
  expect(["right edge of Intro @ Titles", "top edge of e12", "(231, 630)", "Done"].map(spotIn)).toEqual([
    { on: "Intro", in: "Titles", side: "right" },
    { ref: "e12", side: "top" },
    { on: "(231, 630)", at: [231, 630] },
    { on: "Done" },
  ]);
  // Numbers a page writes are names.
  for (const name of ["1,000", "12,5 kg", "3 of 4"]) expect(spotIn(name)).toEqual({ on: name });
});

test("nothing written in a script keeps the server from its other work", () => {
  const from = performance.now();
  readScript(`replace "a" @ ${" ".repeat(3_000)}x`);
  isScript('replace "\n'.repeat(1_000));
  expect(performance.now() - from).toBeLessThan(1_000);
});

test("the page itself, in whatever words, is read whole", () => {
  expect(steps("read\nread page\nread the whole page\nread tela\nread Page settings")).toEqual([
    ...Array.from({ length: 4 }, () => ({ action: "read" as const })),
    { action: "read", on: "Page settings" },
  ]);
});

test("a text of several lines, the piece of the work, a risk and the tab the lines are on", () => {
  const script = readScript(`# Captions, 0:04 to 0:12
tab a1b2c3d4
set Description = """Two lines
of text"""
risk payment The order is ready to be paid
click Pay now
click Done`);
  expect(script).toEqual({
    part: "Captions, 0:04 to 0:12",
    steps: [
      { action: "set", on: "Description", text: "Two lines\nof text", tab: "a1b2c3d4" },
      { action: "click", on: "Pay now", tab: "a1b2c3d4", risk: "payment", why: "The order is ready to be paid" },
      { action: "click", on: "Done", tab: "a1b2c3d4" },
    ],
  });
});

test("a risk is of the action it is written for, whatever comes between them, and is never lost", () => {
  const asked = (between: string) =>
    readScript(`click Members\nrisk access Ana will read it all\n${between}\nclick Send invite\nclick Done`);
  for (const between of ["say Inviting Ana", "wait Members", "wait 2s", "read Members", "scroll 600", "focus", "# Now"])
    expect(asked(between).steps.filter((step) => step.risk)).toEqual([
      { action: "click", on: "Send invite", risk: "access", why: "Ana will read it all" },
    ]);
  expect(asked('select text "Ana" to "Costa"').steps.at(-2)?.risk).toBe("access");
  // One written as the tool's older form has it too, but for its own.
  const pay = '{"action":"click","on":"Pay"}';
  expect(steps(`risk payment You asked\n${pay}`)).toEqual([
    { action: "click", on: "Pay", risk: "payment", why: "You asked" },
  ]);
  expect(steps('risk payment You asked\n{"action":"click","on":"Pay","risk":"access"}')).toEqual([
    { action: "click", on: "Pay", risk: "access" },
  ]);
  // With no action after it, its agent hears so: the one it meant may have been done with nobody asked.
  const alone = readScript("click Pay\nrisk payment The order is ready\nwait Paid");
  expect(alone.steps.map(({ action }) => action)).toEqual(["click", "wait"]);
  expect(alone.bad).toEqual({
    line: "risk payment The order is ready",
    why: "Write the action it is for after it, in the same call.",
  });
  expect(readScript("risk payment The order is ready\nwait Paid\n", true).bad).toBeUndefined();
});

test("a line nobody can run ends the script there, with what was before it", () => {
  const { steps: before, bad } = readScript("click Save\npress F13\nclick Done");
  expect(before).toEqual([{ action: "click", on: "Save" }]);
  expect(bad?.line).toBe("press F13");
  expect(readScript("click Save\nrisk fun\nclick Done").bad?.line).toBe("risk fun");
});

test("a call in the older form reads as the script it stands for", () => {
  const steps = [
    { action: "fill", on: "Nome = curto", text: "Vaso\nazul" },
    { action: "toggle", on: "Kick, step {1,3}" },
    { action: "click", on: "Pagar", risk: "payment", tab: "other" },
  ];
  const script = scriptOf({ part: "O título", tab: "shop", deviceId: "b1", why: "Você pediu", steps });
  expect(readScript(script)).toEqual({
    part: "O título",
    browser: "b1",
    steps: [
      { action: "fill", on: "Nome = curto", text: "Vaso\nazul", tab: "shop" },
      { action: "click", on: "Kick, step {1,3}", tab: "shop" },
      { action: "click", on: "Pagar", risk: "payment", tab: "other", why: "Você pediu" },
    ],
  });
  expect(readScript(scriptOf({ action: "read", tab: "shop" })).steps).toEqual([{ action: "read", tab: "shop" }]);
  expect(readScript(scriptOf({ action: "devices" }))).toEqual({ steps: [], devices: true });
});

test("what is still being written stands for the beginning of what the whole does, never for something else", () => {
  const whole = `# Bass line, all four bars
click Notes @ Bass
set Volume = 80
press Enter
drag Fill to right edge of Pattern B
click {C2,G2}, step {1-31/2}
set Notes = """one
two"""
set Lyrics = "three
four"
set Code = """
print("a\\n") # \` and "
"""
risk destruction It empties the old take
say Emptying it
click Delete take
wait 2s
say The chorus starts in pattern B
`;
  const all = readScript(whole);
  expect(all.steps.length).toBe(11);
  expect(badStep(spelledOut(all.steps))).toBe(-1);
  for (let at = 0; at < whole.length; at++) {
    const now = readScript(whole.slice(0, at), true);
    expect(now.bad).toBeUndefined();
    expect(now.steps).toEqual(all.steps.slice(0, now.steps.length));
    expect(spelledOut(now.steps)).toEqual(spelledOut(all.steps).slice(0, spelledOut(now.steps).length));
  }
});

test("bars are played at the tempo written before them, and a tempo alone is for what is being played", () => {
  const whole = `# The melody
tempo 200
play 1: E5 E5 E5:2 | E5 E5 E5:2
play: E5 G5 C5:1.5 D5:.5 | E5:4
play all: R2:2 V2:2
say My turn @ C5
tempo 90 3/4
play C5:3 | -
tempo 120
stop playing
`;
  const all = readScript(whole);
  expect(all.steps).toEqual([
    { action: "play", text: "1: E5 E5 E5:2 | E5 E5 E5:2", tempo: 200 },
    { action: "play", text: ": E5 G5 C5:1.5 D5:.5 | E5:4", tempo: 200 },
    { action: "play", text: "all: R2:2 V2:2", tempo: 200 },
    { action: "say", text: "My turn", on: "C5" },
    { action: "play", text: "C5:3 | -", tempo: 90, beats: 3 },
    { action: "play", stop: true },
    { action: "play", tempo: 120 },
  ]);
  expect(badStep(spelledOut(all.steps))).toBe(-1);
  for (let at = 0; at < whole.length; at++) {
    const now = readScript(whole.slice(0, at), true);
    expect(now.steps).toEqual(all.steps.slice(0, now.steps.length));
  }
  expect(readScript("play 1: C4 H4").bad?.why).toContain("H4");
  // Buttons are called so too.
  expect(steps("Play\nplay Play video\nStop\nstop Stop recording\nTempo\nplay Season 1 | Episode 2")).toEqual(
    ["Play", "play Play video", "Stop", "stop Stop recording", "Tempo", "play Season 1 | Episode 2"].map((on) => ({
      action: "click",
      on,
    })),
  );
});

test("a range of cells is read with the marks of a list, and without them", () => {
  const cells = (line: string) => spelledOut(readScript(line).steps).map(({ on }) => on);
  expect(cells("set 8-10,17 @ Roll = on")).toEqual(["8,17", "9,17", "10,17"]);
  expect(cells("click 3-4,5-6 @ Roll")).toEqual(cells("click {3,4},{5,6} @ Roll"));
  expect(cells("click 8-10,17")).toEqual(["8-10,17"]);
});

test("a message that is lines for the browser and nothing else is told from an answer", () => {
  const script = `# The bass, on rows 4 to 6
click Marimba
set {1-3,7},{4,5} @ Roll = on
wait team`;
  for (const message of [
    script,
    `\`\`\`\n${script}\n\`\`\``,
    "click Play\nwait Saved",
    "set Tempo = 120",
    'add Notes = """\nBuy milk\nCall the shop\n"""\nclick Save',
    "tempo 200\nplay 1: C4 E4 | G4:2\nstop playing",
    "# O baixo\nplay all: R2:2 V2:2",
    "tempo 90 3/4\nplay: C4:3 | E4:3",
  ])
    expect(isScript(message)).toBe(true);
  for (const message of [
    "",
    "The bass is in, on rows 4 to 6.",
    "Click File\nClick Export",
    "1. Click File\n2. Choose Export",
    `This is what I did:\n\n${script}`,
    `${script}\n\nThe bass is in.`,
    "# The bass",
    "click Play",
  ])
    expect(isScript(message)).toBe(false);
});

test("words are for whom they begin with: a colleague, several, or everybody", () => {
  expect(saidTo("Bia Costa", "Bia: o corte está pronto")).toBe(true);
  expect(saidTo("Nina", "Bia e Nina, podem entrar")).toBe(true);
  expect(saidTo("Nina", "a cor da Nina ficou ótima")).toBe(false);
  for (const words of ["Todos: corte pronto", "Pessoal, pode entrar", "Team: the cut is in", "Time: corte pronto"])
    expect(saidToAll(words)).toBe(true);
  for (const words of ["Bia: corte pronto", "Time: 2:01", "All set with the bass", "corte pronto para todos"])
    expect(saidToAll(words)).toBe(false);
});
