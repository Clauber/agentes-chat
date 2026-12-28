import type { LiveRoom } from "@agenteschat/client";
import * as Font from "expo-font";
import { useEffect, useMemo, useState } from "react";
import type { TextStyle } from "react-native";
import type * as Y from "yjs";
import { useServer } from "@/lib/server";
import { readCached, writeCached } from "@/lib/storage";
import { faceName, type NativeFace } from "./faces";

/**
 * Fonts of live files on the phone (ADR 0220 §8): React Native picks a face by its name, not by weight, so each
 * catalog face (a family at a weight and slant) is registered under a name of its own (`lf-inter-700`), loaded from the
 * server's static files when a file first uses it and from the phone's own copy after that. For a face the server
 * doesn't have, or one still on its way after a moment, the text shows in the system's font at the weight it asks.
 */

type Files = Record<string, string>;

const loaded = new Set<string>();
const loading = new Map<string, Promise<void>>();
const listeners = new Set<() => void>();

const weightStyle = (w: number): TextStyle["fontWeight"] =>
  String(Math.min(900, Math.max(100, Math.round(w / 100) * 100))) as TextStyle["fontWeight"];

// ── Where a family's files are ────────────────────────────────────────────────────────────────────────────────────

/** What each server said of its families, asked once a launch and kept: an address holds for good once it was given. */
const KEPT = "file-fonts";
const answers = new Map<string, Promise<Files | null>>();

const keptFiles = (): Record<string, Files> => {
  try {
    return JSON.parse(readCached(KEPT) ?? "{}") as Record<string, Files>;
  } catch {
    return {};
  }
};

async function askFiles(server: string, id: string): Promise<Files | null> {
  const answer = await fetch(`${server}/api/fonts/${id}/static.json`);
  if (!answer.ok) return null;
  const { files } = (await answer.json()) as { files?: Files };
  if (files) writeCached(KEPT, JSON.stringify({ ...keptFiles(), [`${server} ${id}`]: files }));
  return files ?? null;
}

/** A family's files by weight and slant, those of the last time at once. Null: none here. */
function staticFiles(server: string, id: string): Promise<Files | null> {
  const family = `${server} ${id}`;
  let answer = answers.get(family);
  if (!answer) {
    const asked = askFiles(server, id).catch(() => {
      // Nothing was heard: whoever needs it next asks again.
      answers.delete(family);
      return null;
    });
    const kept = keptFiles()[family];
    answer = kept ? Promise.resolve(kept) : asked;
    answers.set(family, answer);
  }
  return answer;
}

// ── Its faces ─────────────────────────────────────────────────────────────────────────────────────────────────────

const isHere = (face: NativeFace): boolean => {
  const named = faceName(face);
  return !named || loaded.has(named.name);
};

function load(server: string, face: NativeFace): Promise<void> {
  const named = faceName(face);
  if (!named || loaded.has(named.name)) return Promise.resolve();
  const { id, key, name } = named;
  let job = loading.get(name);
  if (!job) {
    job = (async () => {
      const files = await staticFiles(server, id);
      // The weight asked, else the regular face's weight in the same slant, else any face the family has.
      const path = files?.[key] ?? files?.[key.replace(/\d+/, "400")] ?? Object.values(files ?? {})[0];
      if (!path) return;
      await Font.loadAsync({ [name]: { uri: `${server}${path}` } });
      loaded.add(name);
      for (const fn of listeners) fn();
    })()
      .catch(() => {})
      .finally(() => loading.delete(name));
    loading.set(name, job);
  }
  return job;
}

/** How a face is set: its own registered name once loaded, else the system's font at its weight. */
export function faceStyle(face: NativeFace): TextStyle {
  const named = faceName(face);
  if (named && loaded.has(named.name)) return { fontFamily: named.name, fontWeight: "normal", fontStyle: "normal" };
  return { fontWeight: weightStyle(face.weight), ...(face.italic ? { fontStyle: "italic" } : {}) };
}

/** Loads the faces a piece of text draws with, and draws it again as each one arrives. */
export function useNativeFaces(faces: readonly NativeFace[]): void {
  const server = useServer();
  const [, bump] = useState(0);
  const key = faces.map((f) => `${f.ref}:${f.weight}:${f.italic}`).join("|");
  // biome-ignore lint/correctness/useExhaustiveDependencies: `key` is `faces` as a value
  useEffect(() => {
    if (!server) return;
    const missing = faces.filter((f) => !isHere(f));
    if (!missing.length) return;
    let alive = true;
    const fn = () => {
      if (alive) bump((n) => n + 1);
    };
    listeners.add(fn);
    for (const f of missing) void load(server, f);
    return () => {
      alive = false;
      listeners.delete(fn);
    };
  }, [key, server]);
}

/** How long a file waits for its faces before it shows with the system's in their place (ms). */
const WAITS_MS = 600;

/**
 * A file's room once its words can show in the faces they keep: drawn before that, they would change under one's eyes
 * as each face came. `facesIn`: those its words are in.
 */
export function useLettered(room: LiveRoom | null, facesIn: (doc: Y.Doc) => readonly NativeFace[]): LiveRoom | null {
  const server = useServer();
  const faces = useMemo(() => room && facesIn(room.doc), [room, facesIn]);
  const [waited, setWaited] = useState(false);
  const here = waited || (faces?.every(isHere) ?? false);
  useEffect(() => {
    if (here || !faces) return;
    const shows = () => setWaited(true);
    const late = setTimeout(shows, WAITS_MS);
    void Promise.all(server ? faces.map((face) => load(server, face)) : []).then(shows);
    return () => clearTimeout(late);
  }, [here, faces, server]);
  return here ? room : null;
}
