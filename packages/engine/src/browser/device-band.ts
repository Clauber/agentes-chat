import { keyboardIn } from "@agenteschat/adapters/browser-music";
import { placeOf } from "./page-ref";

/** What one can play under a tune: which octave it is for, and how it goes on in the chord of each bar. */
interface Part {
  name: string;
  octave: number;
  as: (octave: number) => string;
}
const HAND: Part = {
  name: "the left hand, a low note and then the rest of the chord",
  octave: 2,
  as: (n) => `R${n} X${n + 1}:.5 -:.5 V${n} X${n + 1}:.5`,
};
const UNDER: Part[] = [
  { name: "the bass, the chord's root and fifth", octave: 2, as: (n) => `R${n}:2 V${n}:2` },
  {
    name: "the rhythm, the whole chord on the beats the bass leaves",
    octave: 4,
    as: (n) => `- X${n}:.5 -:1.5 X${n}:.5`,
  },
  { name: "a second voice, long notes of the chord", octave: 3, as: (n) => `T${n}:2 V${n}:2` },
  { name: "the bells, a few notes with silence among them", octave: 7, as: (n) => `-:2 V${n}:.5 T${n}:.5 R${n} | -` },
];

/**
 * What agents asked to play on a page's keyboard go by when nobody says who plays what (ADR 0341 §7). They write at the
 * same time, and none can hear another before the first note. So one has the tune, whole, and every other a pattern in
 * an octave of its own, which the page plays by the chords it hears in that tune.
 */
export function playLine(page: string, agentId: string, meta: Record<string, unknown> | null | undefined): string {
  const keyboard = keyboardIn(page);
  if (!keyboard) return "";
  const [first, last] = [Math.ceil(keyboard.low / 12) - 1, Math.floor((keyboard.high + 1) / 12) - 2];
  /** This octave, or the nearest one the keyboard has whole. */
  const near = (octave: number) => Math.max(first, Math.min(octave, last));
  const [place, of] = placeOf(agentId, meta);
  const tune = `the tune, around C${near(5)}: note for note as people sing it, its chorus if it has one or else all of it, once through, from bar 1 on with no introduction, in C major or A minor and at the tempo it is sung at (a lively one near 200, a lullaby near 80). One that begins before the beat has silence first: play 1: -:2 G4:.75 G4:.25 | A4 G4 C5. With no song named, make one up that can be sung, 16 bars long. Where they give you the chords, each goes before the notes of its bar: [Am] C5:2 A4:2`;
  const under = ({ name, octave, as }: Part) =>
    `${name}, in the style of the song or the one they ask for. One line does it, one to four bars of as many beats as the song's have, and in R, T, V, S and X alone, for the chords are the tune's: play all: ${as(near(octave))}`;
  const part = of === 2 ? HAND : UNDER[(place - 1) % UNDER.length];
  const yours =
    of === 1
      ? `play it with both hands. One has ${tune}. The other has ${under(HAND)}.`
      : !place || !part
        ? `you are ${of}, and yours is ${tune}. The others go along with it, by the chords the page hears in what you write.`
        : `you are ${of}, and yours is ${under(part)}. A colleague writes the tune, and the tempo with it: leave both out, and any part that isn't yours.`;
  return `# When you play it\nWhat your instructions or the request give you to play goes before this, whole. With nothing there, ${yours}`;
}
