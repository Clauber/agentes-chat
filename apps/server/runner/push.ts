import { createHash } from "node:crypto";
import { type FileHandle, open, readFile, stat } from "node:fs/promises";
import path from "node:path";
import type { MachineReplies, PartAddress } from "@agenteschat/adapters/machine-protocol";
import { RunnerError } from "./errors";
import { closedToRead, hiddenIn, type Resolved, resolveInWorkspace } from "./paths";
import { zipFolder } from "./zip";

export const UPLOAD_TIMEOUT_MS = 5 * 60 * 1000;
/** A folder is zipped in memory: this is the most its .zip may have, whatever the Drive takes. */
export const FOLDER_ZIP_BYTES = 256 * 1024 * 1024;
/** Tries of one request of an upload in parts, each after a longer wait; the finish may be joining the parts still. */
const PART_TRIES = 5;
const FINISH_TRIES = 12;

const TYPES: Record<string, string> = {
  zip: "application/zip",
  pdf: "application/pdf",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  txt: "text/plain",
  md: "text/markdown",
  csv: "text/csv",
  json: "application/json",
  html: "text/html",
  xml: "application/xml",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  mp4: "video/mp4",
  webm: "video/webm",
  gz: "application/gzip",
  tar: "application/x-tar",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
};

/** The upload's content type, from the file name's extension. */
export function contentTypeFor(name: string): string {
  const ext = path.extname(name).slice(1).toLowerCase();
  return TYPES[ext] ?? "application/octet-stream";
}

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

/**
 * Where an upload goes: the path of the URL the server gave, on the server
 * this runner is paired with (`--server`). The server builds the URL from its
 * public address, which its own computer may not reach (a tailnet name served
 * from a container), and the machine token goes to no other host. Null when
 * the URL isn't http(s).
 */
export function uploadUrl(server: string, url: unknown): string | null {
  if (typeof url !== "string") return null;
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  return `${new URL(server).origin}${u.pathname}${u.search}`;
}

export interface PushOptions {
  workspaceReal: string;
  token: string;
  /** The server this computer is paired with: the upload goes there, to the path `url` names. */
  server?: string;
  path: string;
  url: string;
  uploadId: string;
  maxBytes: number;
  /** `PUSH_PARTS_PROTOCOL`: a file larger than this goes in parts. */
  partSize?: number;
  /** Between tries of a part, in ms (tests). */
  wait?: (ms: number) => Promise<unknown>;
  fetch?: FetchLike;
  signal?: AbortSignal;
  /** How the request path is resolved (protocol 10: absolute inside an allowed folder); default: in the workspace. */
  resolve?: (p: string) => Promise<Resolved>;
}

/** What an error body of ours says, for people; `otherwise`, in place of a body that isn't ours (a proxy's page). */
export async function serverMessage(res: Response, otherwise?: string): Promise<string> {
  const text = await res.text().catch(() => "");
  try {
    const body = JSON.parse(text) as { error?: { message?: unknown } | string; message?: unknown };
    if (typeof body.error === "object" && typeof body.error?.message === "string") return body.error.message;
    if (typeof body.error === "string") return body.error;
    if (typeof body.message === "string") return body.message;
  } catch {
    // not JSON
  }
  return otherwise ?? (text.slice(0, 500) || `HTTP ${res.status}`);
}

/** What the upload's step is, on the request's own headers: the supervisor turns it into the address (system mode). */
export const PUSH_STEP_HEADER = "x-agentes-upload-step";
/** `start`, a part's number, `finish`: each one's method and path under the upload's URL. */
export function pushStep(step: string): { method: "POST" | "PUT"; path: string } | null {
  if (step === "start") return { method: "POST", path: "/parts" };
  if (step === "finish") return { method: "POST", path: "/finish" };
  return /^[1-9]\d{0,5}$/.test(step) ? { method: "PUT", path: `/parts/${step}` } : null;
}

/** Worth another try: no answer, or a server or proxy that may be back in a moment. */
const mayPass = (status: number) => status === 408 || status === 429 || status >= 500;

/** On a part's request to our server: its bytes may go straight to the server's bucket (`withDirectParts`). */
export const PUSH_DIRECT_HEADER = "x-agentes-upload-direct";
/** A bucket that doesn't answer a first word in this time isn't reachable from here. */
const BUCKET_HELLO_MS = 5000;
/** One part's time to the bucket; past it there is still time for the server to take it. */
const BUCKET_PART_MS = 2 * 60 * 1000;
/** Whether this computer reaches the bucket, or not, is believed this long. */
const BUCKET_KNOWN_MS = 60 * 60 * 1000;

/**
 * `http`, with each part marked `PUSH_DIRECT_HEADER` sent by this computer straight to the server's bucket (ADR 0328):
 * the server signs the request for that part's bytes alone. Whatever goes wrong there, the part goes to the server as
 * any other; where the bucket can't be reached, or refuses, so do the next ones for an hour. The machine token never
 * goes to the bucket. In system mode this is root's: the request takes the host's own route, and no agent sees the
 * address.
 */
export function withDirectParts(http: FetchLike, now: () => number = Date.now): FetchLike {
  let reachedUntil = 0;
  let avoidUntil = 0;

  async function toBucket(url: string, init: RequestInit, headers: Record<string, string>): Promise<boolean> {
    const within = (ms: number) => AbortSignal.any([AbortSignal.timeout(ms), ...(init.signal ? [init.signal] : [])]);
    const asked = await http(`${url}/address`, {
      method: "POST",
      headers: { authorization: headers.authorization ?? "", "content-type": "application/json" },
      body: JSON.stringify({ sha256: headers["x-agentes-sha256"] }),
      signal: init.signal,
    });
    if (!asked.ok) return false;
    const { address } = (await asked.json()) as { address: PartAddress | null };
    if (!address?.url.startsWith("https://")) return false;
    try {
      if (now() >= reachedUntil) {
        const hello = await http(new URL(address.url).origin, {
          method: "HEAD",
          redirect: "manual",
          signal: within(BUCKET_HELLO_MS),
        });
        await hello.body?.cancel();
        reachedUntil = now() + BUCKET_KNOWN_MS;
      }
      const res = await http(address.url, {
        method: "PUT",
        headers: address.headers,
        body: init.body,
        redirect: "manual",
        signal: within(BUCKET_PART_MS),
      });
      await res.body?.cancel();
      // A bucket names each part it keeps. A 200 with no name is something in between (a filter's page): nothing was kept.
      if (res.ok && res.headers.has("etag")) return true;
      // 404: this upload is over, which the server says better. The bucket itself is fine.
      if (res.status === 404 || mayPass(res.status)) return false;
    } catch {
      if (init.signal?.aborted) return false;
    }
    reachedUntil = 0;
    avoidUntil = now() + BUCKET_KNOWN_MS;
    return false;
  }

  return async (url, init) => {
    const { [PUSH_DIRECT_HEADER]: direct, ...headers } = init.headers as Record<string, string>;
    if (direct && now() >= avoidUntil && (await toBucket(url, init, headers).catch(() => false))) {
      return new Response(null, { status: 204 });
    }
    return http(url, { ...init, headers });
  };
}

/** What a runner that has no supervisor sends its files with. */
const ownFetch = withDirectParts((url, init) => fetch(url, init));

/** A file's bytes as its parts ask for them: it is never whole in memory here. */
const readFrom = (handle: FileHandle) => async (at: number, length: number) => {
  const bytes = new Uint8Array(length);
  for (let got = 0; got < length; ) {
    const { bytesRead } = await handle.read(bytes, got, length - got, at + got);
    if (bytesRead === 0) throw new RunnerError("upload_failed", "The file changed while it was sent. Try again.");
    got += bytesRead;
  }
  return bytes;
};

/** Sent in parts (ADR 0328), each read as its turn comes and tried again alone. */
async function pushParts(
  opts: PushOptions,
  url: string,
  file: { name: string; size: number; read: (at: number, length: number) => Promise<Uint8Array> },
): Promise<MachineReplies["push"]> {
  const contentType = contentTypeFor(file.name);
  const doFetch: FetchLike = opts.fetch ?? ownFetch;
  const wait = opts.wait ?? ((ms: number) => new Promise((done) => setTimeout(done, ms)));
  const canceled = () => new RunnerError("internal", "Canceled");

  async function send(step: string, body: Uint8Array, headers: Record<string, string>) {
    const at = pushStep(step);
    if (!at) throw new RunnerError("internal", "Unknown upload step");
    for (let tries = 1; ; tries++) {
      let res: Response | null = null;
      try {
        res = await doFetch(`${url}${at.path}`, {
          method: at.method,
          body: body as unknown as RequestInit["body"],
          headers: {
            authorization: `Bearer ${opts.token}`,
            "x-agentes-upload-id": opts.uploadId,
            [PUSH_STEP_HEADER]: step,
            ...headers,
          },
          signal: AbortSignal.any([AbortSignal.timeout(UPLOAD_TIMEOUT_MS), ...(opts.signal ? [opts.signal] : [])]),
        });
      } catch {
        if (opts.signal?.aborted) throw canceled();
      }
      if (res?.ok) return res;
      // Another request of this upload's is still joining the parts (its answer was lost).
      const finishing = step === "finish" && res?.status === 409;
      if (tries >= (finishing ? FINISH_TRIES : PART_TRIES) || (res && !mayPass(res.status) && !finishing)) {
        const why = res ? await serverMessage(res, `The server refused it (${res.status}). Try again.`) : null;
        throw new RunnerError("upload_failed", why ?? "The upload stopped. Try again.");
      }
      await res?.body?.cancel().catch(() => {});
      await wait(Math.min(15_000, 1000 * 2 ** (tries - 1)));
      if (opts.signal?.aborted) throw canceled();
    }
  }

  const start = { name: file.name, size: file.size, contentType };
  const started = await send("start", new TextEncoder().encode(JSON.stringify(start)), {
    "content-type": "application/json",
  });
  // `direct`: the server's bucket takes parts from here; a server from before it was there says nothing.
  const { partSize, parts, direct } = (await started.json()) as { partSize: number; parts: number; direct?: boolean };
  const whole = createHash("sha256");
  for (let n = 1; n <= parts; n++) {
    const at = (n - 1) * partSize;
    const bytes = await file.read(at, Math.min(partSize, file.size - at));
    whole.update(bytes);
    const res = await send(String(n), bytes, {
      "content-type": "application/octet-stream",
      "x-agentes-sha256": createHash("sha256").update(bytes).digest("hex"),
      ...(direct === true ? { [PUSH_DIRECT_HEADER]: "1" } : {}),
    });
    await res.body?.cancel().catch(() => {});
  }
  const sha256 = whole.digest("hex");
  const done = await send("finish", new TextEncoder().encode(JSON.stringify({ sha256 })), {
    "content-type": "application/json",
  });
  await done.body?.cancel().catch(() => {});
  return { name: file.name, size: file.size, sha256, contentType };
}

/**
 * Sends a file (or a folder, zipped in memory) to our upload URL, a large file in parts (`withDirectParts`).
 * The bytes never pass through the WebSocket or the model.
 */
export async function pushPath(opts: PushOptions): Promise<MachineReplies["push"]> {
  const url = opts.server ? uploadUrl(opts.server, opts.url) : opts.url;
  if (!url || !/^https?:\/\//i.test(url)) throw new RunnerError("bad_request", "The upload URL must be http(s)");
  const maxBytes = Math.max(0, Math.floor(opts.maxBytes));
  const target = opts.resolve ? await opts.resolve(opts.path) : await resolveInWorkspace(opts.workspaceReal, opts.path);
  if (!target.exists) throw new RunnerError("not_found", `${opts.path} doesn't exist`);
  const st = await stat(target.abs);
  let bytes: Uint8Array;
  let name: string;
  if (st.isDirectory()) {
    const folder = target.rel === "" ? path.basename(opts.workspaceReal) : (target.rel.split("/").pop() as string);
    name = `${folder || "workspace"}.zip`;
    const root = target.root ?? opts.workspaceReal;
    bytes = await zipFolder(target.abs, {
      prefix: folder || "workspace",
      maxBytes: Math.min(maxBytes, FOLDER_ZIP_BYTES),
      workspaceReal: root,
      skip: (abs: string) => closedToRead(path.relative(root, abs)) || (!!target.inHome && hiddenIn(root, abs)),
    });
  } else if (st.isFile()) {
    if (st.size > maxBytes) throw new RunnerError("too_large", `The file has ${st.size} bytes (max ${maxBytes})`);
    name = path.basename(target.rel);
    if (opts.partSize && st.size > opts.partSize) {
      const handle = await open(target.abs, "r");
      try {
        return await pushParts(opts, url, { name, size: st.size, read: readFrom(handle) });
      } finally {
        await handle.close();
      }
    }
    bytes = await readFile(target.abs);
    if (bytes.byteLength > maxBytes) throw new RunnerError("too_large", `The file is larger than ${maxBytes} bytes`);
  } else {
    throw new RunnerError("bad_request", `${opts.path} is not a file or folder`);
  }
  if (opts.partSize && bytes.byteLength > opts.partSize) {
    const read = async (at: number, length: number) => bytes.subarray(at, at + length);
    return pushParts(opts, url, { name, size: bytes.byteLength, read });
  }
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const contentType = contentTypeFor(name);
  const signals = [AbortSignal.timeout(UPLOAD_TIMEOUT_MS)];
  if (opts.signal) signals.push(opts.signal);
  const doFetch: FetchLike = opts.fetch ?? ((url, init) => fetch(url, init));
  let res: Response;
  try {
    res = await doFetch(url, {
      method: "PUT",
      body: bytes as unknown as RequestInit["body"],
      headers: {
        authorization: `Bearer ${opts.token}`,
        "content-type": contentType,
        "x-agentes-file-name": encodeURIComponent(name),
        "x-agentes-sha256": sha256,
        "x-agentes-upload-id": opts.uploadId,
      },
      signal: AbortSignal.any(signals),
    });
  } catch (err) {
    if (opts.signal?.aborted) throw new RunnerError("internal", "Canceled");
    // Not the fetch's own words: they can name the host, and they reach the agent.
    const timedOut = err instanceof Error && err.name === "TimeoutError";
    throw new RunnerError(
      "upload_failed",
      timedOut ? "The upload took too long. Try again." : "The upload stopped. Try again.",
    );
  }
  if (!res.ok) {
    throw new RunnerError(
      "upload_failed",
      await serverMessage(res, `The server refused it (${res.status}). Try again.`),
    );
  }
  await res.body?.cancel().catch(() => {});
  return { name, size: bytes.byteLength, sha256, contentType };
}
