/**
 * Who was picked among the system share sheet's suggestions (ADR 0213), as the share extension's link says it:
 * `…?nonce=…&to=<workspace>/<person or agent>#media`. Pure, so it is read the same way on every platform and in tests.
 */
export interface PickedSuggestion {
  orgId: string;
  /** The person's or the agent's. */
  id: string;
}

/** A suggestion's conversation id: the workspace and who, so a pick made for another workspace is told apart. */
export const suggestionId = (orgId: string, id: string) => `${orgId}/${id}`;

/** A suggestion's conversation id read back; null for anything else. */
export function pickedOf(conversation: string | null | undefined): PickedSuggestion | null {
  const [orgId, id, extra] = (conversation ?? "").split("/");
  if (!orgId || !id || extra !== undefined) return null;
  return { orgId, id };
}

/** Who was picked in the share sheet, from the share extension's link; null: the share came without a pick. */
export function pickedOfShareLink(url: string | null | undefined): PickedSuggestion | null {
  const value = /[?&]to=([^&#]+)/.exec(url ?? "")?.[1];
  if (!value) return null;
  try {
    return pickedOf(decodeURIComponent(value));
  } catch {
    return null;
  }
}
