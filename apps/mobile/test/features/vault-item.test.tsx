import { expect, test } from "bun:test";
import type { ApiClient, VaultItem } from "@agenteschat/client";
import { ADA_ID } from "../../../web/test/fake-api";
import { controls, press, show, type, words } from "../render";

const { OptionPickScreen } = await import("../../src/features/dashboards/OptionPickScreen");
const { VaultAccessScreen } = await import("../../src/features/vault/VaultAccessScreen");
const { VaultItemScreen } = await import("../../src/features/vault/VaultItemScreen");
const { VaultScreen } = await import("../../src/features/vault/VaultScreen");

const { DeleteAgentScreen } = await import("../../src/features/agents/DeleteAgentScreen");

const NOW = new Date().toISOString();
const team: VaultItem = {
  id: "vi-team",
  kind: "key",
  scope: "team",
  ownerUserId: null,
  title: "Payments",
  description: "",
  website: null,
  match: "exact",
  username: null,
  keyName: "ACME_API_KEY",
  keyHint: null,
  hasSecret: true,
  contact: null,
  connectionId: null,
  sourceName: null,
  accessFromConnection: false,
  access: { everyone: false, roleIds: [], userIds: [], allAgents: true, agentIds: [] },
  missing: false,
  createdByUserId: null,
  createdByAgentId: null,
  lastUsedAt: null,
  createdAt: NOW,
  updatedAt: NOW,
  can: { edit: true, delete: true },
};

const vault = (items: VaultItem[]) => ({
  server: (api: ApiClient) => {
    api.vault = {
      overview: async () => ({ items, connections: [], sources: [], canManageTeam: true }),
      item: async () => ({ ...team, uses: [] }),
    } as unknown as NonNullable<ApiClient["vault"]>;
  },
});

test("a team's key with a personal one of the same name says whose agents use", async () => {
  const line = "There is more than one ACME_API_KEY.";
  await show(<VaultItemScreen id={team.id} />, vault([team]));
  expect(words()).not.toContain(line);
  await show(<VaultItemScreen id={team.id} />, vault([team, { ...team, id: "vi-mine", scope: "personal" }]));
  expect(words()).toContain(line);
});

test("Select all takes what the search leaves on screen, and only that is deleted", async () => {
  const items = ["Ads", "Bank", "Mail", "Maps", "Payments", "Payroll", "Shop"].map((title) => ({
    ...team,
    id: title,
    title,
  }));
  const gone: string[] = [];
  await show(<VaultScreen />, {
    server: (api) => {
      vault(items).server(api);
      Object.assign(api.vault ?? {}, {
        removeMany: async (_org: string, ids: string[]) => {
          gone.push(...ids);
          return { deleted: ids.length, kept: 0 };
        },
      });
    },
  });
  await press("Select");
  await type(/Search/, "pay");
  await press("Select all");
  expect(controls()).not.toContain("Select all");
  await press("Delete");
  await press(/^Delete/);
  expect(gone.sort()).toEqual(["Payments", "Payroll"]);
});

const PASTE =
  "(umask 077; mkdir -p ~/.ssh; printf '\\n%s\\n' 'ssh-ed25519 AAAAexample ada-agentes' >> ~/.ssh/authorized_keys)";
const serverKey: VaultItem = {
  ...team,
  id: "vi-server-key",
  kind: "server_key",
  title: "Chave de servidor da Ada",
  keyName: "SERVER_KEY_ADA",
  serverLine: { paste: PASTE, ending: "ada-agentes" },
  createdByAgentId: ADA_ID,
};

test("a server key's page shows the line to paste, whole, with Copy", async () => {
  const { server } = vault([serverKey]);
  await show(<VaultItemScreen id={serverKey.id} />, {
    server: (api) => {
      server(api);
      Object.assign(api.vault ?? {}, { item: async () => ({ ...serverKey, uses: [] }) });
    },
  });
  expect(words()).toContain(PASTE);
  expect(words()).toContain("Copy");
  expect(words()).toContain("Paste this line on each server Ada should work on.");
  expect(words()).toContain("Server key");
});

test("deleting an agent says which line it leaves on the person's servers", async () => {
  await show(<DeleteAgentScreen id={ADA_ID} />, vault([serverKey]));
  expect(words()).toContain("Also remove the line ending in “ada-agentes” from your servers.");
});

test("a role in an item's access says how many people hold it", async () => {
  const both = (
    <>
      <VaultAccessScreen itemId={team.id} />
      <OptionPickScreen />
    </>
  );
  await show(both, vault([team]));
  await press("Roles");
  expect(words()).toMatch(/\d+ members?/);
});
