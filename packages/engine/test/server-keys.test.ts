import { afterEach, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { and, eq, schema } from "@agenteschat/db";
import {
  deleteAgent,
  duplicateAgent,
  getVaultItem,
  listVault,
  makeServerKey,
  moveVaultItem,
  releaseVaultKeys,
  updateVaultItem,
} from "../src";
import { makeSshKeyPair, serverKeyLine } from "../src/vault/ssh-key";
import { everythingStored, routineRun, runAskedBy, storedValue, type VaultFixture, vaultSetup } from "./vault-fixtures";

/** An agent's own key for a person's server (ADR 0144, addendum on server keys): whose it is, and what becomes of it. */

let v: VaultFixture;
const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  const current = v;
  v = undefined as unknown as VaultFixture;
  await current?.f.close();
});

const folder = () => {
  const dir = mkdtempSync(join(tmpdir(), "agentes-server-key-test-"));
  dirs.push(dir);
  return dir;
};
const keygen = (...args: string[]) => {
  const done = Bun.spawnSync(["ssh-keygen", ...args]);
  return { ok: done.exitCode === 0, out: done.stdout.toString().trim() };
};
const files = { certificates: true } as const;
/** The private key file inside what the Vault holds. */
const keyFile = (value: string | null) =>
  Buffer.from((JSON.parse(value ?? "{}") as { file: string }).file, "base64").toString();

test.skipIf(!Bun.which("ssh-keygen"))(
  "OpenSSH reads both halves, and the pasted line keeps the keys already there",
  () => {
    const pair = makeSshKeyPair("ada-agentes");
    const home = folder();
    const file = join(home, "key.pem");
    writeFileSync(file, pair.privateKey, { mode: 0o600 });
    // From the private half alone: its public half, with no passphrase.
    expect(keygen("-y", "-P", "", "-f", file).out).toBe(pair.publicKey);
    const before = makeSshKeyPair("bruno@laptop").publicKey;
    // A key file with no line break at its end, and new files open to the group.
    mkdirSync(join(home, ".ssh"), { mode: 0o700 });
    const authorized = join(home, ".ssh", "authorized_keys");
    writeFileSync(authorized, before, { mode: 0o600 });
    const paste = (dir: string) =>
      Bun.spawnSync(["sh", "-c", `umask 002; ${serverKeyLine(pair.publicKey)}`], { env: { ...process.env, HOME: dir } })
        .exitCode;
    expect(paste(home)).toBe(0);
    expect(readFileSync(authorized, "utf8")).toBe(`${before}\n${pair.publicKey}\n`);
    const prints = keygen("-l", "-f", authorized).out.split("\n");
    expect(prints).toHaveLength(2);
    expect(prints[1]).toBe(keygen("-l", "-f", file).out);
    expect(prints[1]).toContain("ada-agentes (ED25519)");
    // On a server with no keys yet: files nobody else may write to, or SSH refuses them.
    const fresh = folder();
    chmodSync(fresh, 0o755);
    expect(paste(fresh)).toBe(0);
    expect(statSync(join(fresh, ".ssh")).mode & 0o777).toBe(0o700);
    expect(statSync(join(fresh, ".ssh", "authorized_keys")).mode & 0o777).toBe(0o600);
  },
);

test("only the person who asked has the agent use it, and the routines they create", async () => {
  v = await vaultSetup();
  const run = await runAskedBy(v, v.dev.id, v.bruno.id);
  const made = await makeServerKey(v.deps, run);
  expect(made).toMatchObject({ created: true, keyName: "SERVER_KEY_DEV" });
  expect(made.line).toContain("dev-agentes'");
  const use = (at: Awaited<typeof run>) => releaseVaultKeys(v.deps, at, [made.keyName], files);
  const [released] = await use(run);
  expect(released).toMatchObject({ name: "SERVER_KEY_DEV", file: "pem", itemId: made.id });
  expect(keyFile(released?.value ?? null)).toStartWith("-----BEGIN OPENSSH PRIVATE KEY-----\n");
  expect(await use(await routineRun(v, v.dev.id, v.bruno.id))).toHaveLength(1);
  // Somebody else asking the same agent, their routine, and Bruno asking another agent: none of them.
  await expect(use(await runAskedBy(v, v.dev.id, v.ana.id))).rejects.toThrow("personal key");
  await expect(use(await routineRun(v, v.dev.id, v.ana.id))).rejects.toThrow();
  await expect(use(await runAskedBy(v, v.infra.id, v.bruno.id))).rejects.toThrow("not shared with you");
  // Not an admin's to see either.
  expect((await listVault(v.deps, v.carla.id, v.f.org.id)).items).toEqual([]);
  // A command takes it as a file; nothing that puts a key in a variable finds it.
  await expect(releaseVaultKeys(v.deps, run, [made.keyName])).rejects.toThrow("No key named");
});

test("asked again it is the same key, each person has their own, and nobody makes one without a person", async () => {
  v = await vaultSetup();
  const run = await runAskedBy(v, v.dev.id, v.bruno.id);
  const [first, second] = await Promise.all([makeServerKey(v.deps, run), makeServerKey(v.deps, run)]);
  expect(second.id).toBe(first.id);
  const anas = await makeServerKey(v.deps, await runAskedBy(v, v.dev.id, v.ana.id));
  expect(anas).toMatchObject({ created: true, keyName: "SERVER_KEY_DEV" });
  expect(anas.line).not.toBe(first.line);
  await expect(makeServerKey(v.deps, await routineRun(v, v.dev.id, null))).rejects.toThrow("Nobody is behind");
});

test("an agent whose handle would make a name no command takes gets another", async () => {
  v = await vaultSetup();
  await v.f.db.update(schema.agents).set({ handle: "web-proxy" }).where(eq(schema.agents.id, v.dev.id));
  const run = await runAskedBy(v, v.dev.id, v.bruno.id);
  const made = await makeServerKey(v.deps, run);
  expect(made.keyName).toMatch(/^SERVER_KEY_WEB_PROXY_[0-9A-F]{6}$/);
  expect(await releaseVaultKeys(v.deps, run, [made.keyName], files)).toHaveLength(1);
});

test("people see the line to paste, share it as any key, and the private half is nowhere to read", async () => {
  v = await vaultSetup();
  const made = await makeServerKey(v.deps, await runAskedBy(v, v.dev.id, v.carla.id));
  const secret = keyFile(await storedValue(v, made.id));
  const halves = secret.split("\n").filter((line) => line && !line.startsWith("-----"));
  const item = await getVaultItem(v.deps, v.carla.id, v.f.org.id, made.id);
  expect(item).toMatchObject({
    kind: "server_key",
    scope: "personal",
    title: "Chave de servidor do Dev",
    serverLine: { paste: made.line, ending: "dev-agentes" },
    access: { allAgents: false, agentIds: [v.dev.id] },
    uses: [{ action: "create", agentId: v.dev.id, onBehalfOfUserId: v.carla.id }],
  });
  const shown = JSON.stringify([made, item, await everythingStored(v)]);
  for (const line of halves) expect(shown).not.toContain(line);
  // Moved to the team by someone who manages it, it is still the same key.
  const moved = await moveVaultItem(v.deps, v.carla.id, v.f.org.id, made.id, "team");
  expect(moved.serverLine).toEqual(item.serverLine);
  const [released] = await releaseVaultKeys(v.deps, await runAskedBy(v, v.dev.id, v.dora.id), [made.keyName], files);
  expect(keyFile(released?.value ?? null)).toBe(secret);
  const value = { secret: "typed-by-hand" };
  await expect(updateVaultItem(v.deps, v.carla.id, v.f.org.id, made.id, value)).rejects.toThrow("has no secret");
});

test("a copy of the agent has no key, and deleting the agent deletes its keys and tells their owners", async () => {
  v = await vaultSetup();
  const { db } = v.f;
  const made = await makeServerKey(v.deps, await runAskedBy(v, v.dev.id, v.bruno.id));
  const infras = await makeServerKey(v.deps, await runAskedBy(v, v.infra.id, v.bruno.id));
  const { agent: copy } = await duplicateAgent({ db }, v.ana.id, v.f.org.id, v.dev.id, { name: "Dev two" });
  await expect(
    releaseVaultKeys(v.deps, await runAskedBy(v, copy.id, v.bruno.id), [made.keyName], files),
  ).rejects.toThrow("not shared with you");

  await db.update(schema.users).set({ locale: "en" }).where(eq(schema.users.id, v.bruno.id));
  await deleteAgent({ db, pubsub: v.f.pubsub, hub: v.f.machineHub }, v.ana.id, v.f.org.id, v.dev.id);
  expect((await listVault(v.deps, v.bruno.id, v.f.org.id)).items.map((i) => i.id)).toEqual([infras.id]);
  const told = await db
    .select()
    .from(schema.notifications)
    .where(and(eq(schema.notifications.orgId, v.f.org.id), eq(schema.notifications.kind, "server_key_gone")));
  expect(told.map((n) => n.userId)).toEqual([v.bruno.id]);
  expect(told[0]?.latest).toEqual({
    text: "Dev was deleted, and its server key with it. Also remove the line ending in “dev-agentes” from your servers.",
  });
});
