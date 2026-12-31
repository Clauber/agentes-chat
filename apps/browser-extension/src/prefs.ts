import { useEffect, useState } from "react";

/** What the person turned off in the panel's settings. Both are on until then, and stay in this browser. */
export type Pref = "knows" | "bar";

export function usePref(key: Pref) {
  const [on, setOn] = useState<boolean>();
  useEffect(() => {
    void chrome.storage.local.get<Partial<Record<Pref, boolean>>>(key).then((kept) => setOn(kept[key] !== false));
    const changed = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area === "local" && changes[key]) setOn(changes[key].newValue !== false);
    };
    chrome.storage.onChanged.addListener(changed);
    return () => chrome.storage.onChanged.removeListener(changed);
  }, [key]);
  return [on, (next: boolean) => void chrome.storage.local.set({ [key]: next })] as const;
}
