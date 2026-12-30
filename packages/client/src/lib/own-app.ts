import { useEffect, useState } from "react";
import { useOwnOAuthClient } from "../api/queries";

/** Where a Meta app is made. */
export const META_APPS = "https://developers.facebook.com/apps";

/** The step that asks for the app's ID, whose main button saves the app and goes on to the sign-in. */
export const OWN_APP_LAST = 3;

/**
 * The workspace's own OAuth app for a server that lets in only apps it approved (who manages connectors sets it), a
 * step at a time: 1 make it there, 2 give it this server's return address, 3 paste its ID. What is typed, and which
 * step is open. Saved, every sign-in to that server from the workspace uses it. `meta`: Meta Ads, whose own steps we
 * know.
 */
export function useOwnApp(orgId: string, serverUrl: string, enabled: boolean, name: string, meta: boolean) {
  const { current, save, remove } = useOwnOAuthClient(orgId, serverUrl, enabled);
  const saved = current.data?.client ?? null;
  const [clientId, setClientId] = useState("");
  const [secret, setSecret] = useState("");
  const [scopes, setScopes] = useState("");
  const [tried, setTried] = useState(false);
  const [done, setDone] = useState(0);
  /** A step already done, opened again. */
  const [again, setAgain] = useState<number | null>(null);
  // Another server's app, or this one's as it was saved or removed: what was typed for the last one goes.
  const from = `${serverUrl} ${saved?.clientId ?? ""}`;
  // biome-ignore lint/correctness/useExhaustiveDependencies: once per server and saved app, not per read of it
  useEffect(() => {
    setClientId(saved?.clientId ?? "");
    setScopes(saved?.scopes ?? "");
    setSecret("");
    setTried(false);
    setDone(saved ? OWN_APP_LAST - 1 : 0);
    setAgain(null);
  }, [from]);
  const now = done + 1;
  const open = again ?? now;
  return {
    name,
    meta,
    saved,
    current,
    remove,
    saving: save.isPending,
    clientId,
    setClientId,
    secret,
    setSecret,
    scopes,
    setScopes,
    /** Pressed with nothing typed. */
    missing: tried && clientId.trim() === "",
    /** The secret kept is this app's: left empty, it stays. */
    secretKept: Boolean(saved?.hasSecret && saved.clientId === clientId.trim()),
    open,
    last: open === OWN_APP_LAST,
    stepState: (n: number) => (n < now ? ("done" as const) : n === now ? ("now" as const) : ("later" as const)),
    openStep: (n: number) => {
      // Going ahead says the ones before are done.
      if (n > now) setDone(n - 1);
      setAgain(n < now ? n : null);
    },
    finishStep: (n: number) => {
      setDone(Math.max(done, n));
      setAgain(null);
    },
    submit: (onSaved: () => void, onError: (error: unknown) => void) => {
      setTried(true);
      if (clientId.trim() === "") return;
      save.mutate(
        { clientId: clientId.trim(), ...(secret.trim() ? { clientSecret: secret.trim() } : {}), scopes: scopes.trim() },
        { onSuccess: onSaved, onError },
      );
    },
  };
}

export type OwnApp = ReturnType<typeof useOwnApp>;
