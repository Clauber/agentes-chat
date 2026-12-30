import type { SecureStoreOptions } from "expo-secure-store";

type Secure = Pick<typeof import("expo-secure-store"), "getItem" | "setItem" | "getItemAsync" | "setItemAsync">;

/**
 * Where the Expo plugin keeps a sign-in on this phone (`auth.ts`, ADR 0035 §3): SecureStore, each entry written as
 * `kept` says. What can't be read fails while the app is away, for whoever asked to ask again: the system wakes the app
 * with the screen locked too, and that is nobody's sign-out. With the app in front nothing is left to unlock: it reads
 * as none, and the person signs in again.
 */
export function createSessionStore(secure: Secure, kept: SecureStoreOptions, inFront: () => boolean) {
  return {
    getItem: (key: string) => secure.getItem(key),
    setItem: (key: string, value: string) => secure.setItem(key, value, kept),
    getItemAsync: (key: string) =>
      secure.getItemAsync(key).catch((error: unknown) => {
        if (!inFront()) throw error;
        // The app may have come to the front since: once more before the answer is none.
        return secure.getItemAsync(key).catch(() => null);
      }),
    setItemAsync: (key: string, value: string) => secure.setItemAsync(key, value, kept),
  };
}
