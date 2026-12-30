import type { ApiClient } from "@agenteschat/client";
import { ADA_ID, ATLAS_ID, ENG_ID, type FakeState, fakeMachinesOf, ORG_ID } from "../../web/test/fake-api";
import { notification } from "../../web/test/fakes/notifications";
import { emailToReadFirst } from "../../web/test/fakes/read-first-sample";
import { AI, adasPicture } from "./signatures";
import { FIRST_FILE_ID, firstFile } from "./worlds";

/** Ada's email with files, waiting on me in #eng and in the inbox (`/approval/ap-merge`), with the picture it leaves with. */
export function emailWithFiles(state: FakeState) {
  const email = emailToReadFirst(state);
  email.readFirst = false;
  if (email.email) {
    email.email.body += `\n${AI}`;
    email.email.signature = { picture: adasPicture(), lines: [], ai: AI };
    email.email.files = [
      { id: FIRST_FILE_ID, version: 1, name: "October invoice.pdf", size: 84_000 },
      {
        id: null,
        version: null,
        name: "Supply agreement between Acme and Northwind, second revision with annexes, signed.docx",
        size: 310_000,
      },
      { id: null, version: null, name: "order.zip", size: 9_400_000 },
    ];
  }
  state.notifications = [
    notification({
      id: "n-email",
      kind: "approval",
      waiting: true,
      actors: [{ type: "agent", id: ADA_ID }],
      source: { approvalId: email.id, channelId: ENG_ID },
    }),
    ...(state.notifications ?? []),
  ];
}

/** The first sample file's public link was ended by whoever runs the server (`/file-share?id=file-first`). */
export function endedLink(api: ApiClient) {
  const { inspectLink } = api.artifacts;
  // Known now: the pictures sent later are newer files.
  const first = firstFile(api);
  api.artifacts.inspectLink = async (orgId, target) => {
    const found = await inspectLink(orgId, target);
    const ended = (await first)[FIRST_FILE_ID] === target.artifactId;
    return ended ? { ...found, ended: { reason: "Terms 5: pretends to be another company", cloud: true } } : found;
  };
}

/** Two agents that use GitHub, each at a level of their own (`/connectors/who?id=conn-gh`). */
export function mixedLevels(api: ApiClient) {
  const none = { all: false, connectors: {}, scopes: [], tools: { allow: [], deny: [] } };
  void api.access.set(ORG_ID, ADA_ID, { ...none, connectors: { "conn-gh": true } });
  void api.access.set(ORG_ID, ATLAS_ID, { ...none, scopes: [{ connectionId: "conn-gh", scope: "github:repo.read" }] });
}

/** João's computer, which I may see but not manage (`/settings/devices/pc-joao`). */
export const someonesComputer = (api: ApiClient) =>
  void fakeMachinesOf.get(api)?.pair({
    id: "pc-joao",
    name: "João's MacBook",
    os: "darwin",
    canManage: false,
    pairedBy: { id: "u-joao", name: "João" },
  });

/** An archived channel of each kind (`/archived-channels`), and one's own page to delete it (`/channel-delete?id=c-old`). */
export function archivedChannels(state: FakeState) {
  const archivedAt = "2026-10-01T12:00:00.000Z";
  state.archivedChannels = [
    { id: "c-old", name: "spring-launch", topic: "", visibility: "private", archivedAt },
    { id: "c-fair", name: "trade-fair-northern-region-logistics", topic: "", visibility: "public", archivedAt },
  ];
}

/** GitHub through the agentes.chat app alone, so a list of repositories says why some are missing (`/agent-merge/<Ada>`). */
export function onlyTheApp(state: FakeState) {
  state.connections = state.connections.map((c) => ({ ...c, authType: "github_app", accountLabel: null }));
}
