import { domainToUnicode } from "node:url";
import { nameWords } from "./connectors/classify";
import type { McpCallResult } from "./connectors/mcp";
import { sha256 } from "./crypto";

/** An https address as every reader of it gets it (host in lower case and ASCII, a bare host's `/`), or null. */
export function httpsAddress(text: string): URL | null {
  if (!/^https:\/\/[^\s\\]+$/i.test(text)) return null;
  try {
    return new URL(text);
  } catch {
    return null;
  }
}

/** What a run's step keeps of an address: it may carry its signature. */
export const addressKey = (address: URL) => sha256(address.href);

/**
 * The links a text gives, each as the https addresses it may stand for: whole, and without the punctuation or the
 * letters outside ASCII written right after it. An address that another one carries (`…?next=https://…`) is a part of
 * that one, never a link of its own.
 */
export function linksIn(text: string): URL[][] {
  // A Markdown link's label is skipped: it may be an address itself.
  const links =
    /(?<![a-z0-9=/&?#%@+.-])(?:\[[^[\]\n]*\]\()?([a-z][a-z0-9+.-]*:\/\/[^\s"<>`\u3000-\u303f\uff00-\uff0f\uff1a-\uff1f]+)/gi;
  return [...text.matchAll(links)].map(([, link = ""]) => {
    const may: URL[] = [];
    for (let end of new Set([link, link.match(/^[a-z]+:\/\/[^/?#]+[/?#][!-~]*/i)?.[0] ?? link]))
      for (let i = 0; i < 10; i++) {
        const address = httpsAddress(end);
        if (address) may.push(address);
        if (/[\p{L}\p{N}/=&#%+-]$/u.test(end)) break;
        end = end.slice(0, -1);
      }
    return may;
  });
}

const parsed = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

/** A field that holds an address, one that says it is for an upload, and one for another step of it than the bytes. */
const ADDRESS_FIELD = /(?:url|uri|href|link|address|endpoint)(?:s|es)?$/;
const UPLOAD_FIELD = /^(?:upload(?:s|ing|url)?|put|(?:pre)?signed)$/;
const OTHER_STEP =
  /^(?:page|get|read|view|download|status|complete|confirm|finali[sz]e|finish|callback|abort|cancel|delete)$/;

/**
 * The addresses that an answer's own fields for an upload hold, each a field's whole value: never one inside other
 * words, which may be a stranger's. A field is for an upload by its own name (`upload_url`), or as the plain address of
 * what is (`uploads[].url`). Only the ones nearest the top count: what lies deeper belongs to something the answer tells
 * of. `named`: with none, a plain address at the top (`url`), or the address that is the whole answer. On two hosts,
 * which is the app's can't be told: none.
 */
function fieldAddresses(answer: unknown, named: boolean): URL[] {
  const found: { address: URL; upload: boolean; depth: number }[] = [];
  const walk = (value: unknown, path: string[]) => {
    if (Array.isArray(value)) for (const item of value) walk(item, path);
    else if (value && typeof value === "object") {
      // A key with a space is a label somebody typed (a form's question, a custom field), not the app's own field.
      for (const [key, inner] of Object.entries(value))
        if (!/\s/.test(key)) walk(inner, !path.length && /^(?:data|result)$/.test(key) ? path : [...path, key]);
    } else if (typeof value === "string") {
      const address = httpsAddress(value.replaceAll("&amp;", "&"));
      const field = nameWords(path.at(-1) ?? "url");
      if (!address || !field.some((w) => ADDRESS_FIELD.test(w))) return;
      const words = field.length > 1 ? field : path.slice(-2).flatMap(nameWords);
      const upload = words.some((w) => UPLOAD_FIELD.test(w)) && !words.some((w) => OTHER_STEP.test(w));
      if (upload || (named && field.length === 1 && path.length < 2))
        found.push({ address, upload, depth: path.length });
    }
  };
  walk(answer, []);
  const those = found.some((f) => f.upload) ? found.filter((f) => f.upload) : found;
  const top = Math.min(...those.map((f) => f.depth));
  const nearest = those.filter((f) => f.depth === top).map((f) => f.address);
  return nearest.every((a) => a.host === nearest[0]?.host) ? nearest : [];
}

/** What a call said, with every way to write a host undone: escapes, percent-encoding, full-width letters, no-width ones. */
function plainInput(input: Record<string, unknown>): string {
  let said = JSON.stringify(input).replace(/\\[nrt]/g, "");
  for (let i = 0; i < 3; i++)
    said = said
      .normalize("NFKC")
      .replace(/\p{Default_Ignorable_Code_Point}/gu, "")
      .replaceAll("。", ".")
      .replaceAll("&amp;", "&")
      .replace(/(?:%[0-9a-f]{2})+/gi, (hex) => new TextDecoder().decode(Buffer.from(hex.replaceAll("%", ""), "hex")));
  return said.toLowerCase();
}

/** Whether the call named this host, or the site it is under: then the answer may only be repeating it. */
function namedBy(said: string, { hostname }: URL): boolean {
  const ascii = hostname.replace(/\.$/, "");
  const words = new Set(said.split(/[^\p{L}\p{N}.-]+/u));
  return [ascii, domainToUnicode(ascii)].filter(Boolean).some((host) => {
    const labels = host.split(".");
    return said.includes(host) || labels.some((_, i) => i < labels.length - 1 && words.has(labels.slice(i).join(".")));
  });
}

type Answer = Pick<McpCallResult, "content" | "isError" | "structuredContent" | "parts">;

/** An answer's own texts, and those that are fields. A file inside it is not the app's word. */
function saidBy(answer: Answer): { texts: string[]; data: unknown[] } {
  const texts = answer.parts?.flatMap((p) => (p.file ? [] : p.text)) ?? [answer.content];
  return { texts, data: [answer.structuredContent, ...texts.map(parsed)].filter((d) => d && typeof d === "object") };
}

/** The key of each address on a host the call didn't name. */
function keysOf(addresses: URL[], input: Record<string, unknown>): string[] {
  const asked = plainInput(input);
  return [...new Set(addresses.filter((a) => !namedBy(asked, a)).map(addressKey))];
}

/**
 * The addresses to upload to that a tool for it (`handsOutUploadAddress`, `by`) answered with, by `addressKey`. Never
 * one in an answer's words, even its only one: they may quote a stranger's title.
 */
export function uploadAddressesOf(answer: Answer, input: Record<string, unknown>, by: "name" | "field"): string[] {
  if (answer.isError) return [];
  const { texts, data } = saidBy(answer);
  return keysOf(fieldAddresses([...data, ...texts.map((t) => t.trim())], by === "name"), input);
}

/**
 * Where Composio keeps a session's files. Its docs don't give the host: read from its own answers, 2026-12-29. Whole,
 * since anyone may have a bucket of the same name in a storage account of their own.
 */
const COMPOSIO_FILES = "temp.4d4f16c61d89ec64e760039c4ec50717.r2.cloudflarestorage.com";

/**
 * The upload addresses that code run in Composio's own workbench printed, by `addressKey`: each alone on its line, for
 * a session's file on Composio's store. All else the code prints may be anyone's words.
 */
export function composioFileAddresses(answer: Answer, input: Record<string, unknown>): string[] {
  if (answer.isError) return [];
  const printed = saidBy(answer).data.flatMap((d) => {
    const { stdout } = ((d as { data?: unknown }).data ?? {}) as { stdout?: unknown };
    return typeof stdout === "string" ? stdout.split("\n") : [];
  });
  const addresses = printed.flatMap((line) => httpsAddress(line.trim()) ?? []);
  return keysOf(
    addresses.filter(
      (a) => a.origin === `https://${COMPOSIO_FILES}` && /^\/session_scope\/.+\/files\/./.test(a.pathname),
    ),
    input,
  );
}
