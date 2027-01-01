import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { watchContext } from "@/features/watch/link";
import { useSessionCookie } from "@/lib/auth";
import { placeKey, usePlace, usePlaceAccounts, useServer } from "@/lib/server";
import { carLink } from "./native";

/**
 * Leaves the car (ADR 0356) the session this phone is signed in with, and whose it is, whenever the server, the account
 * or the language changes: mounted once, in the signed-in app.
 */
export function useCarLink() {
  const place = usePlace();
  const server = useServer();
  const user = usePlaceAccounts()[place]?.id;
  const cookie = useSessionCookie(place);
  const { i18n } = useTranslation();
  useEffect(() => {
    const session = watchContext(server, cookie ?? "", i18n.language);
    if (session && user) carLink?.share({ ...session, user });
  }, [server, user, cookie, i18n.language]);
}

/** Signed out of `place`: the car, if that is where it was, lists nobody. */
export function clearCarLink(place: string) {
  if (place === placeKey()) carLink?.clear();
}
