import { useState } from "react";
import { storage, storedStrings } from "@/lib/storage";

/** Whether `id` is in the list kept under `key` in this browser (what the person folded, or opened), and what keeps it. */
export function useKeptId(key: string, id: string): [boolean, (on: boolean) => void] {
  const [kept, setKept] = useState(() => storedStrings(key).includes(id));
  const keep = (on: boolean) => {
    const rest = storedStrings(key).filter((k) => k !== id);
    storage.set(key, JSON.stringify(on ? [...rest, id] : rest));
    setKept(on);
  };
  return [kept, keep];
}
