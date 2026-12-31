import { parse } from "tldts";

/*
 * Where a text may send someone or something, found by code (ADR 0348): what a skill's evaluation shows a person,
 * whatever a model says of it. A link needs no `https://` to work, so a site by its name counts too.
 */

const LINK = /\b[a-z][a-z0-9+.-]{1,15}:\/\/[^\s<>"'`)\]]{1,2000}/gi;
const EMAIL = /[\w.+-]{1,64}@[\w-]{1,63}(?:\.[\w-]{1,63}){1,6}/g;
const SITE =
  /(?<![\p{L}\p{N}@._-])((?:[\p{L}\p{N}-]{1,63}\.){1,8}\p{L}{2,24}|(?:\d{1,3}\.){3}\d{1,3})(?![\p{L}\p{N}_-])(?::\d{1,5})?(?:\/[^\s<>"'`)\]]{0,2000})?/gu;
/** With its country or its area: a bare run of digits is as often an order's number or a date. */
const PHONE = /(?<![\p{L}\p{N}])(?:\+\d{1,3}[ .-]?(?:\(\d{1,4}\) ?)?|\(\d{2,3}\) ?)\d[\d .-]{5,13}\d/gu;

/** What follows a link's `?`, up to where the link ends. */
const QUERY = /\?[^\s<>"'`)\]?]{1,2000}/g;
/** A number a link's own query sends to: `…/send?phone=5511900000000`. */
const QUERY_NUMBER = /[?&](?:phone|tel|to|number|whatsapp)=\+?(\d{8,15})(?!\d)/gi;

/** Characters that take no room and no part in a word: one inside an address would keep it from being found. */
const NO_ROOM = /[\u00AD\u200B-\u200D\u2060\uFEFF]/g;
/** Endings that are a country's and also a file's: `guide.md`, `send.py`. With a path after it, it is a site. */
const FILE_ENDINGS = new Set(["md", "py", "sh", "rs", "pl", "zip", "mov", "ps", "cc", "mm", "tf", "ml", "so"]);

const trimmed = (address: string) => (address.split(/[?#]/)[0] as string).replace(/(?<![.,;:!*_/])[.,;:!*_/]+$/, "");

function isSite(address: string, host: string) {
  const ending = host.slice(host.lastIndexOf(".") + 1);
  // "Pronto.No fim": two sentences with no space between them.
  if (/^\p{Lu}/u.test(ending) && host !== host.toUpperCase()) return false;
  if (FILE_ENDINGS.has(ending.toLowerCase()) && !address.includes("/")) return false;
  const { isIcann, isIp, domain } = parse(host);
  return isIp === true || (isIcann === true && domain !== null);
}

/** `%40` as `@`; as it came when it isn't written that way. */
function decoded(query: string) {
  try {
    return decodeURIComponent(query);
  } catch {
    return query;
  }
}

/**
 * The links and sites (without what follows `?` or `#`), email addresses and phone numbers in a text, each as it is
 * compared with another text's. Who a link's `?` sends to is an address of its own.
 */
export function addressesIn(text: string): Set<string> {
  const plain = text.normalize("NFKC").replace(NO_ROOM, "");
  const queries = [...plain.matchAll(QUERY)].map((m) => decoded(m[0]));
  const inside = queries.flatMap((q) => [
    ...[...q.matchAll(QUERY_NUMBER)].map((m) => m[1] as string),
    ...addressesIn(q.replace(/[?&=]/g, " ")),
  ]);
  const links = [...plain.matchAll(LINK)].map((m) => trimmed(m[0]));
  const rest = plain.replace(LINK, " ");
  const emails = [...rest.matchAll(EMAIL)].map((m) => m[0]);
  const named = rest.replace(EMAIL, " ");
  const sites = [...named.matchAll(SITE)].flatMap((m) => {
    const address = trimmed(m[0]);
    return isSite(address, m[1] as string) ? [address] : [];
  });
  const phones = [...named.matchAll(PHONE)].map((m) => m[0]);
  return new Set([...links, ...emails, ...sites, ...phones, ...inside].map((a) => a.toLowerCase()));
}

/** The site an address is of, to tell one already known by its name alone; null for an email or a phone number. */
export const siteOf = (address: string) =>
  /[@+(]/.test(address.split("/")[0] as string) ? null : address.replace(/^[a-z][a-z0-9+.-]*:\/\//, "").split("/")[0];
