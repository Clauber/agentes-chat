import type { AgentSignature } from "@agenteschat/client";
import { bodySvg, eyeShapes, gradientOf } from "@agenteschat/ui/agent/engine";

const text = (value: string) => value.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

/**
 * The picture the server draws under an agent's emails, near enough for a test and a story: the sky or the photo, the
 * agent, its name and the workspace's on their badge, and the logo's tile.
 */
export function signaturePicture(
  { background, logo }: Extract<AgentSignature, { kind: "made" }>,
  signer: { name: string; workspace: string; color: string; logo: boolean },
  photo: string,
): string {
  const [light, deep] = gradientOf(signer.color);
  const sky = {
    color: [light, deep],
    light: ["#ffffff", light],
    day: ["#2468dc", "#cfe6ff"],
    night: ["#050a1c", "#2660bd"],
  };
  const [from, to] = typeof background === "object" ? ["", ""] : sky[background];
  const eyes = eyeShapes("round").map(
    (e) => `<rect x="${e.x * 76}" y="${e.y * 76}" width="${e.w * 76}" height="${e.h * 76}" rx="${e.w * 38}"/>`,
  );
  const cut = (words: string, most: number) => (words.length > most ? `${words.slice(0, most - 1)}…` : words);
  const [name, workspace] = [cut(signer.name, 15), cut(signer.workspace, 26)];
  const wide = Math.max(name.length * 12, workspace.length * 7) + 32;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="800" height="200" viewBox="0 0 400 100" font-family="sans-serif"><defs><linearGradient id="s" x2="0" y2="1"><stop stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient><clipPath id="c"><rect width="400" height="100" rx="14"/></clipPath><clipPath id="b"><rect width="76" height="76" rx="22"/></clipPath></defs><g clip-path="url(#c)">${
    from
      ? '<rect width="400" height="100" fill="url(#s)"/>'
      : `<image href="${text(photo)}" width="400" height="100" preserveAspectRatio="xMidYMid slice"/>`
  }<g transform="translate(20 20)"><g clip-path="url(#b)"><svg width="76" height="76">${bodySvg(signer.color, 16)}</svg></g><g fill="#fff">${eyes.join("")}</g></g><rect x="116" y="18" width="${wide}" height="64" fill="#fff"/><text x="132" y="50" font-size="22" font-weight="700" fill="#14181f">${text(name)}</text><text x="132" y="70" font-size="14" fill="#4a5160">${text(workspace)}</text>${
    logo && signer.logo
      ? `<rect x="352" y="16" width="32" height="32" rx="8" fill="#14181f"/><text x="368" y="38" font-size="16" font-weight="700" text-anchor="middle" fill="#fff">${text(signer.workspace.slice(0, 1))}</text>`
      : ""
  }</g></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

/** A photo and a wide picture someone uploaded, with nothing of anybody's in them. */
export const SAMPLE_PHOTO = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600"><defs><linearGradient id="g" x2="0" y2="1"><stop stop-color="#5d7fa6"/><stop offset=".55" stop-color="#c98d72"/><stop offset="1" stop-color="#4b3a45"/></linearGradient></defs><rect width="800" height="600" fill="url(#g)"/><circle cx="620" cy="180" r="70" fill="#ffd9a8"/></svg>')}`;
