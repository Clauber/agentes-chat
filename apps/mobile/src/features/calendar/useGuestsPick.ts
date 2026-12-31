import type { Actor } from "@agenteschat/client";
import { useTranslation } from "react-i18next";
import { useDirectory, useMeId } from "../shared/hooks";
import { pickSeveral } from "../shared/PickerSheet";
import { actorKey, actorOf, actorOption, inGroup, sameActor } from "../shared/pick-options";

/**
 * Who is in an event, picked where it is pressed: people, then agents, a touch counting at once. Whoever made it is
 * always in it (`by`, the person themselves in a new one), even while someone else edits it: they aren't among them.
 */
export function useGuestsPick(by: Actor | null = null) {
  const { t } = useTranslation();
  const dir = useDirectory();
  const meId = useMeId();
  const organizer: Actor | null = by ?? (meId ? { type: "person", id: meId } : null);
  const others = <T extends { name: string }>(type: Actor["type"], all: T[], idOf: (one: T) => string) =>
    all
      .filter((one) => !organizer || !sameActor(organizer, { type, id: idOf(one) }))
      .sort((a, b) => a.name.localeCompare(b.name));
  return (value: readonly Actor[], apply: (people: Actor[]) => void) =>
    pickSeveral({
      title: t("calendar.form.participants"),
      options: [
        ...inGroup(
          t("calendar.filter.person"),
          others("person", [...dir.memberById.values()], (m) => m.userId).map((m) =>
            actorOption({ type: "person", id: m.userId }, m.name, m.handle ? `@${m.handle}` : null),
          ),
        ),
        ...inGroup(
          t("calendar.filter.agent"),
          others("agent", [...dir.agents], (a) => a.id).map((a) =>
            actorOption({ type: "agent", id: a.id }, a.name, a.role),
          ),
        ),
      ],
      values: value.map(actorKey),
      apply: (keys) => apply(keys.map(actorOf)),
    });
}
