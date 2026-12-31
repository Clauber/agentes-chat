import { cutText } from "./format";
import type { Judge, JudgeAnswer, JudgeQuestion } from "./judge";

/**
 * A turn that acts before it thinks (`BrainTurn.thinking`) checks its work in the open: its last message may hold
 * paragraphs to itself ("all of mine is in, nothing left to add"), most often ahead of its answer, at times in another
 * language than the person's. Those go with the work's own steps (ADR 0341 §7), never in the chat.
 */

/**
 * How sure the judge is before a paragraph stays out of the reply. Of 165 paragraphs ahead of a last one, nearly all
 * from real runs, the notes read 0.82 to 1 and the words for the person under 0.4, but for two that the rest repeated.
 */
const SURE = 0.8;
/** Notes are a few and come early: the paragraphs asked about. */
const ASKED = 4;
/** The reply waits on it: past this it goes out whole. */
const WAIT_MS = 800;

const question = (paragraph: string): JudgeQuestion => ({
  type: "choice",
  instructions: {
    asked:
      "An agent was asked `request` and closed its work with `reply`, posted to the person as it is. It may open with notes to itself. What is this paragraph of it?",
    paragraph: cutText(paragraph.replace(/\s+/g, " ").trim(), 600),
  },
  criteria: {
    note: "A note to itself while it checks its work: whether what it made is in or fits the others', what is still under way, that nothing is left to add or change. What the person needs of it is said in the paragraphs after it",
    said: "Words for the person: what it made or found, a list or a question, what is missing, couldn't be done or wasn't checked, what they should know or do",
  },
});

/** A closing message as its reply to the person and the notes left out of it, "" when none or nobody can tell. */
export async function closingNotes(
  judge: Judge | undefined,
  { text, request, ...run }: { orgId: string; agentId: string; runId: string; request: string; text: string },
): Promise<{ reply: string; notes: string }> {
  const paragraphs = text.split(/\n\s*\n/);
  // Code has blank lines of its own. The last paragraph is the reply, whatever it reads like.
  const first = text.includes("```") ? [] : paragraphs.slice(0, -1).slice(0, ASKED);
  if (!judge || !first.length) return { reply: text, notes: "" };
  const answers = await judge
    .ask({
      ...run,
      kind: "closing_notes",
      calibrated: true,
      timeoutMs: WAIT_MS,
      state: { request: cutText(request, 2000), reply: cutText(text, 3000) },
      questions: Object.fromEntries(first.map((paragraph, i) => [`p${i}`, question(paragraph)])),
    })
    .catch((): Record<string, JudgeAnswer> => ({}));
  const note = (i: number) => (answers[`p${i}`]?.probabilities?.note ?? 0) >= SURE;
  const part = (notes: boolean) => paragraphs.filter((_, i) => note(i) === notes).join("\n\n");
  return { reply: part(false), notes: part(true) };
}
