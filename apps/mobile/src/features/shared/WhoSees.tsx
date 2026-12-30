import { can } from "@agenteschat/client/lib/permissions";
import {
  type AudienceChoice,
  type AudienceKind,
  audienceKind,
  audienceOfKind,
  pickedOf,
  whoSeesLabel,
} from "@agenteschat/client/lib/who-sees";
import { modeKey } from "@agenteschat/client/lib/workspace-mode";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { View } from "react-native";
import { useOrg } from "@/providers/org";
import { Button, GroupedFooter, GroupedList, GroupedRow, Locked, SheetFoot, SheetTitle, useSheetWay } from "@/ui";
import { useFailed } from "../routines/hooks";
import { usePersonalView } from "../settings/hooks";
import { useUnsavedGuard } from "../settings/parts";
import { useHoldWhileBusy } from "./hold-screen";
import { useDirectory, useMeId } from "./hooks";
import { pickSeveral } from "./PickerSheet";
import { successHaptic } from "./parts";
import { personOptions } from "./pick-options";

/** Who sees something, as it comes: everyone here, or a list of people. */
type Sees = { mode: "everyone" | "people"; userIds?: readonly string[] };

/** The setting in a few words, from the directory's names. */
export function useWhoSeesLabel() {
  const { t } = useTranslation();
  const { org } = useOrg();
  const dir = useDirectory();
  const meId = useMeId();
  return (a: Sees) => whoSeesLabel(t, a, meId ?? "", (id) => dir.memberById.get(id)?.name, org);
}

/**
 * What the three options hold while someone chooses, told at each touch (`told`). `listed`: others stay on a list (a
 * page's roles), so it is a list even of me alone.
 */
export function useWhoSeesDraft(value: Sees, listed = false, told?: (choice: AudienceChoice) => void) {
  const meId = useMeId() ?? "";
  const alone = listed ? "people" : "me";
  const [now, setNow] = useState<{ kind: AudienceKind; picked: string[] }>(() => {
    const kind = audienceKind(value, meId);
    return { kind: kind === "me" ? alone : kind, picked: [...pickedOf(value, meId)] };
  });
  const set = (kind: AudienceKind, picked: string[]) => {
    setNow({ kind, picked });
    told?.(audienceOfKind(kind, picked, meId));
  };
  return {
    ...now,
    choice: audienceOfKind(now.kind, now.picked, meId),
    pick: (kind: AudienceKind) => set(kind, now.picked),
    /** The people it is for. With nobody else in it, it is for me: a list never names nobody. */
    pickPeople: (ids: string[]) => (ids.some((id) => id !== meId) ? set("people", ids) : set(alone, [meId])),
  };
}

/**
 * "Quem vê" (ADR 0151), the web's three options as rows. The people of the third are picked on the sheet's next page,
 * each touch counting at once, and stand under its name.
 */
export function WhoSeesRows({ draft }: { draft: ReturnType<typeof useWhoSeesDraft> }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const dir = useDirectory();
  const meId = useMeId() ?? "";
  const says = useWhoSeesLabel();
  // Anyone but an administrator stays on a list they make, so they aren't among the ones to pick.
  const stays = !can(org, "administrator");
  const { kind, picked } = draft;
  const some = picked.some((id) => id !== meId);
  const choosePeople = () => {
    if (some && kind !== "people") draft.pick("people");
    void pickSeveral({
      title: t("whoSees.people"),
      options: personOptions(
        [...dir.memberById.values()].filter((m) => !stays || m.userId !== meId),
        (m) => m.email,
      ),
      values: picked.filter((id) => !stays || id !== meId),
      apply: (ids) => draft.pickPeople(stays ? [meId, ...ids] : ids),
    });
  };
  return (
    <GroupedList>
      <GroupedRow
        icon="globe"
        label={t(modeKey(org, "whoSees.everyone"))}
        checked={kind === "everyone"}
        onPress={() => draft.pick("everyone")}
      />
      <GroupedRow icon="lock" label={t("whoSees.me")} checked={kind === "me"} onPress={() => draft.pick("me")} />
      <GroupedRow
        icon="person"
        label={t("whoSees.people")}
        {...(kind === "people" && some ? { sub: says(draft.choice), subLines: 0 } : {})}
        checked={kind === "people"}
        onPress={choosePeople}
      />
    </GroupedList>
  );
}

/** Who sees it whatever is picked: administrators, unless nobody else is here (ADR 0159). `more`: what else is true. */
function SeesNote({ more }: { more?: string | undefined }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const { solo } = usePersonalView();
  const said = [more, solo ? undefined : t(modeKey(org, "whoSees.admins"))].filter((words) => words !== undefined);
  const [a, b] = said;
  return a ? <GroupedFooter>{b ? t("common.joinSentences", { a, b }) : a}</GroupedFooter> : null;
}

/** Who will see what is being made, in a tray: a touch counts at once, there is nothing to save yet. */
export function WhoWillSeeTray({
  title,
  value,
  apply,
}: {
  title: string;
  value: AudienceChoice;
  apply: (choice: AudienceChoice) => void;
}) {
  const draft = useWhoSeesDraft(value, false, apply);
  return (
    <>
      <SheetTitle title={title} />
      <View>
        <WhoSeesRows draft={draft} />
        <SeesNote />
      </View>
    </>
  );
}

/** Who sees what is there already, in a tray: kept by its button, as one change. */
export function WhoSeesTray({
  title,
  value,
  listed = false,
  note,
  more,
  saving,
  save,
}: {
  title: string;
  value: Sees;
  /** Others than people stay on its list (`useWhoSeesDraft`). */
  listed?: boolean;
  /** What else is true of it with this choice, said before the administrators' line. */
  note?: string | ((kind: AudienceKind) => string | undefined);
  /** What the three choices don't hold, after them. */
  more?: ReactNode;
  saving: boolean;
  save: (choice: AudienceChoice, kind: AudienceKind) => Promise<unknown>;
}) {
  const { t } = useTranslation();
  const failed = useFailed();
  const { close } = useSheetWay();
  const draft = useWhoSeesDraft(value, listed);
  const now = JSON.stringify([draft.kind, draft.choice]);
  const [opened] = useState(now);
  const changed = now !== opened;
  const leave = useUnsavedGuard(changed);
  const saved = useHoldWhileBusy(saving);
  const keep = () =>
    void save(draft.choice, draft.kind).then(() => {
      successHaptic();
      leave();
      saved(close);
    }, failed);
  return (
    <>
      <SheetTitle title={title} />
      <Locked when={saving}>
        <WhoSeesRows draft={draft} />
        <SeesNote more={typeof note === "function" ? note(draft.kind) : note} />
        {more}
      </Locked>
      <SheetFoot>
        <Button
          variant="primary"
          wide
          label={t("common.save")}
          loading={saving}
          disabled={!saving && !changed}
          onPress={keep}
        />
      </SheetFoot>
    </>
  );
}
