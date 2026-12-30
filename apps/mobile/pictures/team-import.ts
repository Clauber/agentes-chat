import * as Clipboard from "expo-clipboard";
import type { FakeState } from "../../web/test/fake-api";

const imported = (name: string, role: string, department: string | null, access: unknown) => ({
  key: name.toLowerCase(),
  handle: name.toLowerCase(),
  name,
  role,
  instructions: `${role}.`,
  department,
  access,
});

const toPaste = (agents: unknown[], leftOut: unknown[] = []) =>
  void Clipboard.setStringAsync(
    JSON.stringify({
      format: "agenteschat.bundle",
      version: 1,
      source: { app: "grok-bot", name: "Acme's team", ref: "grok-bot" },
      agents,
      leftOut,
    }),
  );

/**
 * Another app's reply on the clipboard, for the import's own Paste: `says`, with who could use each agent there; else
 * with nothing about it.
 */
export function replyToPaste(says: boolean) {
  const agents = [
    imported("Tess", "Answers customers by email", "Support", "everyone"),
    imported("Otis", "Closes the month's accounts", "Finance", [
      "joao@example.com",
      "nina.albuquerque@example.com",
      "theo@example.com",
    ]),
    imported("Mira", "Writes the weekly news", null, "private"),
  ];
  if (!says) return toPaste(agents.map(({ access: _, ...a }) => a));
  toPaste(agents, [
    { kind: "owner", label: "Nina (Tess)", agent: "tess" },
    { kind: "role", label: "Finance (Otis)", agent: "otis" },
  ]);
}

/** Tess and Otis came before, and more people use Tess here than `widerToPaste` says. */
export function importedBefore(state: FakeState) {
  state.importedAgents = {
    tess: { mode: "everyone", people: [], missing: [] },
    otis: { mode: "people", people: ["João"], missing: [] },
  };
}

export const widerToPaste = () =>
  toPaste([
    imported("Tess", "Answers customers by email", null, "private"),
    imported("Otis", "Closes the month's accounts", null, "everyone"),
    imported("Mira", "Writes the weekly news", null, "private"),
  ]);
