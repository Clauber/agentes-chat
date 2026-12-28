import { useSyncExternalStore } from "react";
import { placeKey } from "@/lib/server";

/** What an agent is writing for somebody and then what they wrote, until it is saved or let go. */
export type Writing<T = unknown> =
  | { at: "writing" }
  /** `due`: shown as soon as its page is looked at (one came there to see it). */
  | { at: "written"; result: T; due?: true };

const all = new Map<string, Writing>();
const listeners = new Set<() => void>();
const idOf = (key: string) => `${placeKey()}|${key}`;

function put(id: string, writing: Writing | null) {
  if (writing) all.set(id, writing);
  else all.delete(id);
  for (const l of listeners) l();
}

/**
 * What agents write for the person on this phone, by a key of the page that asked, outside of it: one goes on with
 * something else while they write, and what took them half a minute is there on the way back. Only in memory: the words
 * it was asked with stay with the unsent ones (`drafts`), and the app closed, one asks again.
 */
export const writings = {
  get: <T>(key: string) => all.get(idOf(key)) as Writing<T> | undefined,
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  /** True once `result` came and is kept. False when it was let go meanwhile, its refusal too. A refusal throws. */
  async begin<T>(key: string, result: Promise<T>): Promise<boolean> {
    const id = idOf(key);
    const writing: Writing = { at: "writing" };
    put(id, writing);
    try {
      const came = await result;
      if (all.get(id) !== writing) return false;
      put(id, { at: "written", result: came });
      return true;
    } catch (error) {
      if (all.get(id) !== writing) return false;
      put(id, null);
      throw error;
    }
  },
  /** Something in what was written changed: who it is for, or it was written again. */
  change<T>(key: string, change: (result: T) => T) {
    const writing = writings.get<T>(key);
    if (writing?.at === "written") put(idOf(key), { ...writing, result: change(writing.result) });
  },
  /** To be shown, or it was. */
  due(key: string, due: boolean) {
    const writing = writings.get(key);
    if (writing?.at !== "written") return;
    const { due: _, ...rest } = writing;
    put(idOf(key), due ? { ...rest, due } : rest);
  },
  drop: (key: string) => put(idOf(key), null),
};

export const useWriting = <T>(key: string) => useSyncExternalStore(writings.subscribe, () => writings.get<T>(key));
