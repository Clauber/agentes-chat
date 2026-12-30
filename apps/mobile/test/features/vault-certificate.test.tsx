import { expect, test } from "bun:test";
import type { ApiClient, VaultItem, VaultItemInput, VaultItemPatch } from "@agenteschat/client";
import { CERTIFICATE_MAX_BYTES } from "@agenteschat/client/lib/vault";
import { disk } from "../disk";
import { controls, field, phone, press, pressable, seedState, show, tell, type, words } from "../render";

const { VaultNewScreen } = await import("../../src/features/vault/VaultNewScreen");
const { VaultItemScreen } = await import("../../src/features/vault/VaultItemScreen");

const NOW = "2026-01-05T12:00:00.000Z";
const saved: VaultItem = {
  id: "vi-cert",
  kind: "certificate",
  scope: "team",
  ownerUserId: null,
  title: "Company certificate",
  description: "",
  website: null,
  match: "exact",
  username: null,
  keyName: "ACME_SIGNING",
  keyHint: "acme-signing.pfx",
  hasSecret: true,
  contact: null,
  connectionId: null,
  sourceName: null,
  accessFromConnection: false,
  access: { everyone: true, roleIds: [], userIds: [], allAgents: true, agentIds: [] },
  missing: false,
  createdByUserId: null,
  createdByAgentId: null,
  lastUsedAt: null,
  createdAt: NOW,
  updatedAt: NOW,
  can: { edit: true, delete: true },
};

const created: VaultItemInput[] = [];
const changed: VaultItemPatch[] = [];
const server = (api: ApiClient) => {
  api.vault = {
    overview: async () => ({ items: [saved], connections: [], sources: [], canManageTeam: true }),
    item: async () => ({ ...saved, uses: [] }),
    create: async (_org: string, input: VaultItemInput) => {
      created.push(input);
      return saved;
    },
    update: async (_org: string, _id: string, patch: VaultItemPatch) => {
      changed.push(patch);
      return saved;
    },
  } as unknown as NonNullable<ApiClient["vault"]>;
};

/** The file the system's picker gives back. */
const picked = (name: string, text = "abc") => {
  const uri = `file:///cache/${name}`;
  const bytes = new TextEncoder().encode(text);
  disk.set(uri, bytes);
  phone.picks = [{ uri, name, size: bytes.byteLength }];
  return uri;
};

test("a new certificate: its file names the variable, and it is saved for every agent with its password", async () => {
  await show(<VaultNewScreen scope="team" />, { server });
  await press(/^Certificate/);
  const copy = picked("Acme signing.pfx");
  await press(/^Certificate file/);
  expect(disk.has(copy)).toBe(false);
  expect(field("Variable").value).toBe("ACME_SIGNING");
  await type("Certificate password", "made-up");
  await press("Save");
  expect(created).toEqual([
    {
      kind: "certificate",
      scope: "team",
      title: "ACME_SIGNING",
      keyName: "ACME_SIGNING",
      certificate: { fileName: "Acme signing.pfx", file: "YWJj", password: "made-up" },
      access: { everyone: true, roleIds: [], userIds: [], allAgents: true, agentIds: [] },
    },
  ]);
});

test("a server too old to take a certificate is offered none", async () => {
  await show(<VaultNewScreen scope="team" />, {
    server,
    state: seedState({ authConfig: { askedMeansApproved: undefined } }),
  });
  expect(pressable(/^Login/)).not.toBeNull();
  expect(pressable(/^Certificate/)).toBeNull();
});

test("a file that can't be a certificate says why, and a typed variable stays when the file changes", async () => {
  await show(<VaultNewScreen scope="personal" />, { server });
  await press(/^Certificate/);
  const copy = picked("notes.txt");
  await press(/^Certificate file/);
  expect(disk.has(copy)).toBe(false);
  expect(words()).toContain("Choose a .pfx, .p12 or .pem file.");
  picked("big.pem", "a".repeat(CERTIFICATE_MAX_BYTES + 1));
  await press(/^Certificate file/);
  expect(words()).toContain("This file is too large (32 KB at most).");
  picked("empty.pem", "");
  await press(/^Certificate file/);
  expect(words()).toContain("Couldn't read this file.");
  picked("first.pem");
  await press(/^Certificate file/);
  expect(words()).not.toContain("Couldn't read this file.");
  await type("Variable", "SIGNING");
  picked("second.pem");
  await press(/^Certificate file/);
  expect(field("Variable").value).toBe("SIGNING");
});

test("a saved certificate shows its kind, file and variable, and takes a new file", async () => {
  await show(<VaultItemScreen id={saved.id} />, { server });
  expect(words()).toContain("Certificate");
  expect(words()).toContain("acme-signing.pfx");
  expect(field("Variable").value).toBe("ACME_SIGNING");
  expect(controls().join()).not.toContain("Certificate password");
  picked("renewed.p12");
  await press(/^Certificate file/);
  expect(words()).toContain("renewed.p12");
  await press("Save");
  expect(changed).toEqual([{ certificate: { fileName: "renewed.p12", file: "YWJj" } }]);
});

test("one picker at a time, and on an iPhone no copy beyond the one it makes itself", async () => {
  await show(<VaultNewScreen scope="team" />, { server });
  await press(/^Certificate/);
  picked("acme.pem");
  const file = pressable(/^Certificate file/) as HTMLElement;
  await tell(() => {
    file.click();
    file.click();
  });
  expect(phone.pickerAsked).toEqual([{ copyToCacheDirectory: false, multiple: false }]);
  await press(/^Certificate file/);
  expect(phone.pickerAsked).toHaveLength(2);
});
