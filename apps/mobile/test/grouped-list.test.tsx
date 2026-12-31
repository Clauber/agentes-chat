import { expect, test } from "bun:test";
import { styleOf } from "./native";
import { on, show } from "./render";

const { View } = await import("react-native");
const { GroupedList, GroupedRow } = await import("../src/ui");

/** Where a row's words start from its list's side, and where the line over it does (none over the first). */
const starts = (label: string) => {
  const words = on().getByText(label).parentElement as Element;
  const row = words.closest("[role=button]") as Element;
  const { paddingHorizontal, gap } = styleOf(row);
  const line = row.previousElementSibling;
  return {
    words: paddingHorizontal + styleOf(words.previousElementSibling as Element).width + gap,
    line: line ? styleOf(line).marginLeft : null,
  };
};

test("a list's words start at one place, and its lines there too, whoever draws each row", async () => {
  const Agent = ({ name }: { name: string }) => <GroupedRow leading={<View />} label={name} />;
  await show(
    <GroupedList>
      <GroupedRow icon="members" label="All" />
      <Agent name="Ada" />
      <GroupedRow icon="plus" label="Pick agents" />
    </GroupedList>,
  );
  const { words } = starts("Ada");
  expect(starts("All")).toEqual({ words, line: null });
  expect(starts("Ada").line).toBe(words);
  expect(starts("Pick agents")).toEqual({ words, line: words });
});
