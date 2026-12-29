import type { Memory } from "@agenteschat/client";
import { ADA_ID, type FakeState } from "../../web/test/fake-api";

/** More of what Ada knows, some of it archived, and a rule only whoever gave it takes back (`/memory?agent=<Ada>`). */
export function whatAdaKnows(state: FakeState) {
  const seed = state.memories.find((m) => m.agentId === ADA_ID);
  if (!seed) return;
  const know = (id: string, kind: Memory["kind"], text: string, more: Partial<Memory> = {}): Memory => ({
    ...seed,
    id,
    kind,
    text,
    summary: null,
    supersedes: null,
    archived: false,
    disputed: false,
    ...more,
  });
  state.memories.push(
    know("mem-rule-mine", "rule", "Answer customers in the language they wrote in.", { removable: true }),
    know("mem-rule-theirs", "rule", "Never deploy on a Friday.", { removable: false }),
    know(
      "mem-invoices",
      "fact",
      "Invoices go out on the fifth business day, and the bank needs two days to clear them.",
    ),
    know("mem-old-office", "fact", "The office is on the third floor.", { archived: true }),
    know(
      "mem-old-report",
      "preference",
      "The weekly report goes to the whole team, with last week's numbers first, then what is late and who is on it, then what the next week holds.",
      { archived: true },
    ),
  );
}
