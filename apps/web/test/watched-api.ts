import type { ApiClient, WorkspaceBoot } from "@agenteschat/client";
import { createFakeApi, seedState } from "./fake-api";

/**
 * The fake API, with the first-screen read, and every read noted as it is asked: by name (`asked`), and with what it
 * was asked for (`calls`). Those named in `held` answer once let go.
 */
export function watchedApi(held: readonly string[] = [], state = seedState()) {
  const asked: string[] = [];
  const calls: { name: string; args: unknown[] }[] = [];
  const holds: Record<string, { open: () => void; wait: Promise<void> }> = {};
  for (const name of held) {
    let open = () => {};
    holds[name] = { wait: new Promise<void>((r) => (open = r)), open: () => open() };
  }
  const fake = createFakeApi(state);
  const ok = (body: unknown) => ({ status: 200, body });
  const listed = async (name: string, list: Promise<unknown> | undefined) => ok({ [name]: await list });
  const boot = async (orgId: string): Promise<WorkspaceBoot> => ({ parts: await parts(orgId) });
  const parts = async (orgId: string): Promise<WorkspaceBoot["parts"]> => ({
    channels: await listed("channels", fake.chat.channels(orgId)),
    dms: await listed("dms", fake.dms.list(orgId)),
    agents: await listed("agents", fake.agents.list(orgId)),
    formerAgents: await listed("agents", fake.agents.former(orgId)),
    members: await listed("members", fake.orgs.members(orgId)),
    roles: ok(await fake.roles.list(orgId)),
    agentStatus: await listed("agents", fake.agents.statuses(orgId)),
    working: await listed("runs", fake.working?.list(orgId)),
    approvals: await listed("approvals", fake.approvals.list(orgId)),
    notificationCount: ok(await fake.notifications.count(orgId)),
    unreadThreads: ok({ count: 0, waiting: 0 }),
    machineOutages: ok(await fake.machines.outages(orgId)),
    sidebarView: await listed("view", fake.orgs.sidebarView(orgId)),
  });
  const areas = { ...fake, orgs: { ...fake.orgs, boot } } as unknown as Record<string, Record<string, unknown>>;
  const api = new Proxy(areas, {
    get(target, area: string) {
      const part = target[area];
      if (!part || typeof part !== "object") return part;
      return new Proxy(part, {
        get(from, name: string) {
          const read = from[name];
          if (typeof read !== "function") return read;
          return (...args: unknown[]) => {
            const call = `${area}.${name}`;
            asked.push(call);
            calls.push({ name: call, args });
            const hold = holds[call];
            return hold ? hold.wait.then(() => read.apply(from, args)) : read.apply(from, args);
          };
        },
      });
    },
  }) as unknown as ApiClient;
  return { api, asked, calls, state, answer: (name: string) => holds[name]?.open() };
}
