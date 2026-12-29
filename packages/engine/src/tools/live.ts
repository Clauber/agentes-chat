import type { LiveInput } from "./types";

/** A call's input as it comes: each `write` is all there is of it so far. Once it isn't open, nothing changes it. */
export function liveInput(input: Record<string, unknown>) {
  let now = { input, open: true, lost: false };
  let wake: (() => void)[] = [];
  const become = (next: typeof now) => {
    if (!now.open) return;
    now = next;
    const woken = wake;
    wake = [];
    for (const go of woken) go();
  };
  return {
    get input() {
      return now.input;
    },
    get open() {
      return now.open;
    },
    get lost() {
      return now.lost;
    },
    changed: () => new Promise<void>((resolve) => wake.push(resolve)),
    write: (input: Record<string, unknown>, open: boolean) => become({ input, open, lost: false }),
    /** No more of it comes, and it isn't whole. */
    lose: (input = now.input) => become({ input, open: false, lost: true }),
  } satisfies LiveInput & { write: unknown; lose: unknown };
}
