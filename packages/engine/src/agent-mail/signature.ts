import { createHash } from "node:crypto";
import { type AgentMailFile, signaturePictureName, writtenUrls } from "@agenteschat/adapters";
import { and, type Database, type Executor, eq, isNotNull, schema } from "@agenteschat/db";
import { serverText } from "@agenteschat/i18n";
import type { AppLocale } from "@agenteschat/i18n/locale";
import { currentOrgLogo } from "../avatars";
import { inertText, plainLines } from "../email/inert";
import { NotFoundError, ValidationError } from "../errors";
import { oneLine } from "../mail/text";
import { escapeHtml } from "../office/docx-html";
import { agentMailFor, signatureServer } from "./addresses";
import { OUTGOING } from "./limits";
import { signaturePicture, signatureSaysNames } from "./signature-picture";

/**
 * What stands under an agent's emails (ADR 0333): a picture with the first one of a conversation, and words with every
 * one, the last of them the line that says it is an AI.
 */

export type AgentSignature = schema.AgentSignature;
export type AgentMailPicture = schema.AgentMailPicture;

const { agentMailItems } = schema;

/** What every agent signs with until somebody chooses. */
const MADE: AgentSignature = { kind: "made", background: "color", logo: true, line: null };
/** The lines a signature of words alone has, its name and the last one aside. */
const TEXT_LINES = 2;

/** Whether a workspace's agents sign with more than their name (`AGENT_MAIL_SIGNATURE_ORGS`). */
export function signaturesOn(orgId: string): boolean {
  const server = agentMailFor(orgId) && signatureServer();
  return Boolean(server && (!server.orgs || server.orgs.includes(orgId)));
}

/** As the workspace's settings hold it; null: it has no row of them. */
export interface WorkspaceSignature {
  signature: AgentSignature | null;
  own: boolean | null;
}

export const workspaceDefault = (workspace: WorkspaceSignature | null): AgentSignature => workspace?.signature ?? MADE;

/** `used`: what an agent's emails have. `locked`: the workspace keeps one for every agent. */
export function signatureSettings(own: AgentSignature | null, workspace: WorkspaceSignature | null) {
  const locked = workspace?.own === false;
  return { own, used: (!locked && own) || workspaceDefault(workspace), locked };
}

/** The person's own words in it, a line each. */
export const ownLines = (signature: AgentSignature | null): string[] =>
  ((signature?.kind === "text" ? signature.text : signature?.line) ?? "").split("\n").filter(Boolean);

/** A signature as it is kept: its words as they show, with nothing hidden in them and no empty line. */
export function cleanSignature(signature: AgentSignature): AgentSignature {
  const max = signature.kind === "text" ? TEXT_LINES : 1;
  const written = signature.kind === "text" ? signature.text : signature.line;
  const lines = plainLines(written ?? "")
    .split("\n")
    .flatMap((line) => line.trim() || []);
  if (lines.length > max) throw new ValidationError(`A signature has ${max} of your own lines at most`);
  const words = lines.join("\n") || null;
  return signature.kind === "text" ? { ...signature, text: words } : { ...signature, line: words };
}

// ── The pictures ─────────────────────────────────────────────────────────────

/** One as it is drawn. */
interface Picture {
  bytes: Uint8Array;
  contentType: string;
}

const PICTURE_FILE = /^[0-9a-f]{64}\.(?:png|jpg)$/;
const pictureKey = (orgId: string, file: string) => `orgs/${orgId}/mail-signatures/${file}`;

/**
 * Keeps a picture of the workspace's, drawn or uploaded, and gives its file.
 * ponytail: kept until the workspace is deleted, whatever still uses it: one a look or an upload, some 20 to 200 KB.
 */
export async function keepPicture(orgId: string, { bytes, contentType }: Picture): Promise<string> {
  const hash = createHash("sha256").update(bytes).digest("hex");
  const file = `${hash}.${contentType === "image/jpeg" ? "jpg" : "png"}`;
  await signatureServer()?.blobs.put(pictureKey(orgId, file), bytes, { contentType });
  return file;
}

/** A picture of this workspace's: another's has no such file here. */
export async function keptPicture(orgId: string, file: string) {
  const kept = PICTURE_FILE.test(file) ? await signatureServer()?.blobs.get(pictureKey(orgId, file)) : null;
  if (!kept) throw new NotFoundError("Picture not found", "agent_mail.signature_picture_gone");
  return kept;
}

/** The uploaded picture a signature names, checked to be the workspace's. */
export async function requirePictureOf(orgId: string, signature: AgentSignature): Promise<void> {
  if (signature.kind === "picture") await keptPicture(orgId, signature.picture);
  if (signature.kind === "made" && typeof signature.background === "object")
    await keptPicture(orgId, signature.background.photo);
}

/** Whose emails a signature stands under. */
export interface Signer {
  orgId: string;
  agent: string;
  workspace: string;
  /** The agent's `appearance` as it is stored. */
  look: unknown;
  /** The workspace's, "#rrggbb"; null: the default. */
  accent: string | null;
  /** The language of the line that says it is an AI (`workspaceLocale`). */
  locale: AppLocale;
}

/** The line that says an AI wrote it, and for whom, which nobody changes. */
export const aiLine = ({ workspace, locale }: Pick<Signer, "workspace" | "locale">) =>
  serverText(locale, "agentEmail.signature.ai", { workspace: oneLine(workspace) });

const gone = (error: unknown) => {
  if (error instanceof NotFoundError) return null;
  throw error;
};

/** A signature's picture, and whether the agent's name is in it; null: it has none, or none can be drawn here. */
async function drawn(
  db: Database,
  { orgId, look, accent, agent: name, workspace }: Signer,
  signature: AgentSignature,
): Promise<(Picture & { named: boolean }) | null> {
  if (signature.kind === "text") return null;
  if (signature.kind === "picture") {
    const kept = await keptPicture(orgId, signature.picture).catch(gone);
    return kept && { bytes: kept.body, contentType: kept.contentType, named: false };
  }
  const { background } = signature;
  const blobs = signatureServer()?.blobs;
  const [photo, logo] = await Promise.all([
    typeof background === "object" ? keptPicture(orgId, background.photo).catch(gone) : null,
    signature.logo && blobs ? currentOrgLogo({ db, blobs }, orgId) : null,
  ]);
  const picture = await signaturePicture({
    look,
    name,
    workspace,
    accent,
    background,
    photo: photo?.body ?? null,
    logo: logo?.body ?? null,
  });
  return picture && { ...picture, named: signatureSaysNames(name, workspace) };
}

/** A signature as it leaves under an agent's first email of a conversation, its picture still to be kept. */
export async function shownSignature(db: Database, signer: Signer, signature: AgentSignature) {
  const picture = await drawn(db, signer, signature);
  const ai = aiLine(signer);
  return {
    picture,
    lines: ownLines(signature),
    ai: picture && !picture.named ? `${oneLine(signer.agent)}, ${ai}` : ai,
  };
}

/** Whether an email of the agent's in this conversation carried a picture, so its next one has the words alone. */
export async function carriedPicture(db: Executor, threadId: string): Promise<boolean> {
  const [item] = await db
    .select({ id: agentMailItems.id })
    .from(agentMailItems)
    .where(and(eq(agentMailItems.threadId, threadId), OUTGOING, isNotNull(agentMailItems.signature)))
    .limit(1);
  return Boolean(item);
}

/** The picture an email of `signer`'s carries, kept as it leaves, and its bytes in all; null: words alone. */
export async function pictureFor(db: Database, signer: Signer, signature: AgentSignature) {
  const { picture: drawing, lines, ai } = await shownSignature(db, signer, signature);
  if (!drawing) return null;
  const alt = `${oneLine(signer.agent)}, ${oneLine(signer.workspace)}`;
  const picture: AgentMailPicture = { picture: await keepPicture(signer.orgId, drawing), alt, lines, ai };
  return { picture, size: drawing.bytes.byteLength };
}

/** A signature as it left or would leave, for a person. `picture`: its address; null: words alone. */
export interface SignatureShown {
  picture: string | null;
  lines: string[];
  ai: string;
}

export const signatureShown = ({ lines, ai }: AgentMailPicture, address: string): SignatureShown => ({
  picture: address,
  lines,
  ai,
});

/** An email's picture as a file of it, shown by its HTML. */
export async function pictureFile(orgId: string, { picture }: AgentMailPicture): Promise<AgentMailFile> {
  const { body, contentType } = await keptPicture(orgId, picture);
  return {
    filename: signaturePictureName(picture) + picture.slice(64),
    contentType,
    data: body,
    contentId: idOf(picture),
  };
}

const idOf = (picture: string) => `${signaturePictureName(picture)}@agentes`;

// ── The email as HTML ────────────────────────────────────────────────────────

/** Names are typed by people and read by strangers: none of them is a link. */
const NAMES_MAX = 300;
const inert = (text: string) => escapeHtml(inertText(text, NAMES_MAX));

/** Escaped, with each web address a link that says where it goes. */
function linked(text: string): string {
  let html = "";
  let at = 0;
  for (const written of writtenUrls(text)) {
    const from = text.indexOf(written, at);
    // One closing bracket that the address itself opened.
    const closes = text[from + written.length] === ")" && written.split("(").length > written.split(")").length;
    const url = closes ? `${written})` : written;
    if (!URL.canParse(url)) continue;
    html += `${escapeHtml(text.slice(at, from))}<a href="${escapeHtml(url)}">${escapeHtml(url)}</a>`;
    at = from + url.length;
  }
  return html + escapeHtml(text.slice(at));
}

const paragraph = (html: string, style: string) => `<p dir="auto" style="margin:0 0 ${style}">${html}</p>`;

/**
 * An email with a picture as HTML: the words of `text`, then the picture in the place of its last paragraph, which is
 * the signature in words (`signed`).
 */
export function emailHtml(text: string, { picture, alt, lines, ai }: AgentMailPicture): string {
  const words = text.slice(0, Math.max(0, text.lastIndexOf("\n\n")));
  const body = words
    .split(/\n{2,}/)
    .filter((part) => part.trim())
    .map((part) =>
      paragraph(
        part
          .split("\n")
          .map((line) => linked(line).replace(/^ +/, (spaces) => "&nbsp;".repeat(spaces.length)))
          .join("<br>"),
        "16px",
      ),
    );
  return [
    '<!DOCTYPE html><html><body><div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5">',
    ...body,
    `<img src="cid:${idOf(picture)}" width="400" alt="${inert(alt)}" style="display:block;max-width:100%;height:auto;border:0;border-radius:14px;margin:0 0 8px">`,
    // Its own lines were refused with an address or a number in them, and hours are not for `inertText` to hide.
    ...lines.map((line) => paragraph(escapeHtml(line), "0")),
    // Reads as well on white as on the black a mail program may put behind it.
    paragraph(inert(ai), "0;color:#6f7684"),
    "</div></body></html>",
  ].join("");
}
