import type { TFunction } from "i18next";
import { pickDay } from "../calendar/DayPick";
import { dayOfYmd } from "../calendar/logic";
import { pickOne } from "../shared/PickerSheet";
import { DUE_CHOICES, dueDateOf } from "./logic";

/** The row after the days one gives most: any other, on a month's grid. */
const OTHER = "other";

/**
 * A task's due date, asked: the days one gives most, or any other from today on. Answers the day (`YYYY-MM-DD`), null
 * for none, and undefined when nothing was picked. `ask`: as `pickDay` has it.
 */
export async function pickDue(
  t: TFunction,
  due: string | null,
  ask: typeof pickOne = pickOne,
): Promise<string | null | undefined> {
  const title = t("issues.due");
  const days = DUE_CHOICES.map((choice) => ({ choice, ymd: dueDateOf(choice) }));
  const picked = await ask({
    title,
    value: days.find((day) => day.ymd === due)?.choice ?? OTHER,
    // The last one asks again.
    acts: true,
    options: [
      ...days.map(({ choice }) => ({ key: choice, label: t(`mobile.issues.form.dueChoice.${choice}`) })),
      { key: OTHER, label: t("common.chooseDate"), section: "" },
    ],
  });
  if (picked === null) return undefined;
  if (picked !== OTHER) return days.find((day) => day.choice === picked)?.ymd ?? null;
  const today = new Date();
  const was = dayOfYmd(due);
  return (await pickDay({ title, value: was && was > today ? was : today, min: today }, ask)) ?? undefined;
}
