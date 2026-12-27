import { generateKeyPairSync, randomBytes } from "node:crypto";

const sshString = (value: Buffer | string) => {
  const bytes = Buffer.from(value);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(bytes.length);
  return Buffer.concat([length, bytes]);
};

/**
 * A new ed25519 pair as OpenSSH reads it: the line of an `authorized_keys` file, and a private key file with no
 * passphrase (OpenSSH's own format, PROTOCOL.key: OpenSSH doesn't read an ed25519 key in PKCS#8).
 */
export function makeSshKeyPair(comment: string): { publicKey: string; privateKey: string } {
  const { d, x } = generateKeyPairSync("ed25519").privateKey.export({ format: "jwk" });
  if (!d || !x) throw new Error("ed25519 key without its parts");
  const seed = Buffer.from(d, "base64url");
  const point = Buffer.from(x, "base64url");
  const publicBlob = Buffer.concat([sshString("ssh-ed25519"), sshString(point)]);
  const check = randomBytes(4);
  const secret = Buffer.concat([check, check, publicBlob, sshString(Buffer.concat([seed, point])), sshString(comment)]);
  // Padded to 8 bytes with 1, 2, 3…, which OpenSSH checks.
  const padding = Buffer.from(Array.from({ length: (8 - (secret.length % 8)) % 8 }, (_, i) => i + 1));
  const file = Buffer.concat([
    Buffer.from("openssh-key-v1\0"),
    sshString("none"),
    sshString("none"),
    sshString(""),
    Buffer.from([0, 0, 0, 1]),
    sshString(publicBlob),
    sshString(Buffer.concat([secret, padding])),
  ]);
  const lines = file.toString("base64").match(/.{1,70}/g) ?? [];
  return {
    publicKey: `ssh-ed25519 ${publicBlob.toString("base64")} ${comment}`,
    privateKey: ["-----BEGIN OPENSSH PRIVATE KEY-----", ...lines, "-----END OPENSSH PRIVATE KEY-----", ""].join("\n"),
  };
}

/**
 * The one line a person pastes on a server (Linux or Mac), as the user the agent works as. It starts with a line break,
 * so a key file that doesn't end in one keeps its last key, and `umask` keeps what it makes private: SSH refuses a key
 * file others may write to.
 */
export const serverKeyLine = (publicKey: string) =>
  `(umask 077; mkdir -p ~/.ssh; printf '\\n%s\\n' '${publicKey}' >> ~/.ssh/authorized_keys)`;

/** How the pasted line ends (`ada-agentes`): what a person looks for to take it off a server. */
export const serverKeyEnding = (publicKey: string) => publicKey.split(" ").at(-1) ?? "";
